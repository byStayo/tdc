import { mkdir, readFile, writeFile, rename, lstat, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { currentCommunity, MARKET_FEED_DAY, publicCommunity } from "./community.ts";
import { acquirePublicationLock, finishPublicationLock } from "./publication-lock.ts";
import { collectBlueskySample, privateIdentifier, type Exclusions, type BlueskySample, type JetstreamTransfer } from "./consensus/bluesky.ts";
import { BlueskyFailure, blueskyFailureReport } from "./consensus/bluesky-failure.ts";
import { cachedFinancialLexicon } from "./consensus/financial-lexicon.ts";
import { collectFundDelivery, verifiedFundDelivery, type FundDelivery, collectFundFeedDay, collectMarketFeedDay, collectMarketFeedDepth, collectMarketFeedDiagnostic, publicMarketFeedDay, collectRankedDay, publicRankedDay } from "./consensus/bluesky-market-feeds.ts";

export type PrivateBlueskyOperation = { kind: "collect"; seconds?: number; recentSeconds?: number; compressed?: boolean } | { kind: "market-feeds" } | { kind: "market-depth" } | { kind: "fund-day" } | { kind: "fund-coverage" }
  | { kind: "ranked-day" } | { kind: "publish-ranked-day" }
  | { kind: "market-day" } | { kind: "publish-market-day" } | { kind: "publish" } | { kind: "invalidate" } | { kind: "exclude"; identifier: string };
async function privatePath(path: string, folder = false) {
  const stat = await lstat(path);
  if (stat.isSymbolicLink() || (folder ? !stat.isDirectory() : !stat.isFile()) || (!folder && (stat.nlink !== 1 || stat.size > 1_000_000))) {
    throw new BlueskyFailure("private_storage_invalid");
  }
  if ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) throw new BlueskyFailure("private_permissions");
}
async function loadExclusions(directory: string): Promise<Exclusions> {
  const path = resolve(directory, "exclusions.json");
  try {
    await privatePath(path);
    const result = JSON.parse(await readFile(path, "utf8"));
    if (!result || !Array.isArray(result.actors) || !Array.isArray(result.records) || [...result.actors, ...result.records].some((v) => typeof v !== "string" || !/^[a-f0-9]{64}$/.test(v))) throw new BlueskyFailure("invalid_exclusions");
    return { actors: result.actors, records: result.records };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { actors: [], records: [] };
    if (error instanceof SyntaxError) throw new BlueskyFailure("invalid_exclusions");
    throw error;
  }
}
/** Read the current opt-outs for temporary annotation without acquiring or publishing a sample. */
export async function readBlueskyAnnotationExclusions(root: string): Promise<Exclusions> {
  const directory = resolve(root, ".consensus/bluesky-private");
  try {
    await privatePath(directory, true);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { actors: [], records: [] };
    throw error;
  }
  return loadExclusions(directory);
}

const deliveryFile = "fund-delivery.json";
const deliverySeal = (entry: FundDelivery, exclusions: Exclusions) =>
  privateIdentifier(JSON.stringify([entry, exclusions]));

/** The board receives only coverage states. Recheck the opt-outs and clock on
 * every read. An absent or unusable receipt cannot supply a stale check. */
export async function readFundDelivery(root: string, asOf: string) {
  const directory = resolve(root, ".consensus/bluesky-private");
  const path = resolve(directory, deliveryFile);
  try {
    await privatePath(directory, true);
    await privatePath(path);
    const stored = JSON.parse(await readFile(path, "utf8"));
    const current = verifiedFundDelivery(stored?.report, asOf);
    if (!current || stored.sha256 !== deliverySeal(stored.report, await loadExclusions(directory))) return null;
    return current;
  } catch { return null; }
}

async function savePrivate(directory: string, name: string, data: unknown) {
  const path = resolve(directory, name), temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  try { await rename(temporary, path); } catch (error) { await unlink(temporary).catch(() => {}); throw error; }
}
export async function runPrivateBluesky(root: string, operation: PrivateBlueskyOperation, collect: typeof collectBlueskySample = collectBlueskySample,
  collectDay: typeof collectMarketFeedDay = collectMarketFeedDay, rankedDay:typeof collectRankedDay=collectRankedDay,
  fundDelivery: typeof collectFundDelivery = collectFundDelivery) {
  const directory = resolve(root, ".consensus/bluesky-private");
  await mkdir(directory, { recursive: true, mode: 0o700 }); await privatePath(directory, true);
  const release = await acquirePublicationLock(root, "bluesky-private").catch((error: unknown) => {
    if (error instanceof Error && (error.message === "Publication lock is busy" || error.message === "Legacy publication lock owner is alive")) {
      throw new BlueskyFailure("lock_busy");
    }
    if (blueskyFailureReport(error).reason === "private_permissions") throw error;
    throw new BlueskyFailure("lock_unavailable");
  });
  let failure: { error: unknown } | undefined;
  try {
    const candidate = resolve(directory, "candidate.json");
    const daily = resolve(directory, "market-day.json");
    const ranked = resolve(directory, "ranked-day.json");
    const remove = (path: string) => unlink(path).catch((e) => { if (e.code !== "ENOENT") throw e; });
    const removeCandidate = async () => { await remove(candidate); await remove(daily); await remove(ranked); await remove(resolve(directory, deliveryFile)); };
    const exclusions = await loadExclusions(directory);

    if (operation.kind === "fund-coverage") {
      await remove(resolve(directory, deliveryFile));
      const report = await fundDelivery(exclusions);
      const fresh = verifiedFundDelivery(report, new Date().toISOString());
      if (!fresh) throw new BlueskyFailure("stream_schema");
      if (JSON.stringify(await loadExclusions(directory)) !== JSON.stringify(exclusions))
        throw new BlueskyFailure("invalid_exclusions");
      await savePrivate(directory, deliveryFile, { report, sha256: deliverySeal(report, exclusions) });
      const status = fresh.rows.some(r => !r.delivered) ? "incomplete" :
        fresh.rows.every(r => r.authors) ? "sampled" : "insufficient_sample";
      return { status, ...fresh, minimum: report.minimum, privateOnly: true, published: false };
    }
    if (operation.kind === "fund-day" || operation.kind === "market-depth") {
      const vocabulary = await cachedFinancialLexicon(resolve(root, ".editorial")).catch(() => null);
      const result = operation.kind === "fund-day" ? await collectFundFeedDay(exclusions, fetch, vocabulary) :
        await collectMarketFeedDepth(exclusions, fetch, undefined, vocabulary);
      if (JSON.stringify(await loadExclusions(directory)) !== JSON.stringify(exclusions))
        throw new BlueskyFailure("invalid_exclusions");
      return result;
    }
    if (operation.kind === "market-feeds") return await collectMarketFeedDiagnostic(exclusions);
    const proof=(sample:unknown)=>privateIdentifier(JSON.stringify([sample,exclusions]));
    if(operation.kind==="ranked-day"){
      await remove(ranked);
      const vocabulary=await cachedFinancialLexicon(resolve(root, ".editorial")).catch(() => null);
      const sample=await rankedDay(exclusions, fetch, vocabulary);
      if (JSON.stringify(await loadExclusions(directory)) !== JSON.stringify(exclusions))
        throw new BlueskyFailure("invalid_exclusions");
      if(sample.status==="sampled"){
        publicRankedDay(sample);
        await savePrivate(directory,"ranked-day.json",{sample,sha256:proof(sample)});
      }
      return {status:sample.status,method:sample.method,sampledRows:sample.sampledRows,
        pages:sample.segments.reduce((n,s)=>n+s.pages,0),cappedFeeds:sample.segments.filter(s=>s.limitReached).length,
        matchedRecords:sample.matchedRecords,copiesRemoved:sample.copiesRemoved,
        participants:sample.readings.map(({instrument,participants})=>({instrument,participants})),
        endedAt:sample.endedAt,expiresAt:sample.expiresAt,published:false,rawContentSaved:false};
    }
    if (operation.kind === "market-day") {
      await remove(daily);
      const sample = await collectDay(exclusions);
      if (sample.status === "sampled") await savePrivate(directory, "market-day.json", publicMarketFeedDay(sample));
      return { status: sample.status, method: sample.method, sampledRows: sample.sampledRows,
        matchedRecords: sample.matchedRecords, participants: sample.readings.map(({ instrument, participants }) => ({ instrument, participants })),
        endedAt: sample.endedAt, expiresAt: sample.expiresAt, published: false, rawContentSaved: false };
    }
    const publicPath = resolve(root, "lib/community-current.json");
    const writeCurrent = async (value: unknown) => {
      const temporary = `${publicPath}.${process.pid}.tmp`;
      await mkdir(resolve(root, "lib"), { recursive: true });
      await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o644 });
      try { await rename(temporary, publicPath); } catch (error) { await unlink(temporary).catch(() => {}); throw error; }
    };
    const withdraw = async () => {
      // Do not create a public artifact where none exists.
      try { await lstat(publicPath); await writeCurrent(null); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    };
    if(operation.kind==="publish-ranked-day"){
      await privatePath(ranked);
      const {sample,sha256}=JSON.parse(await readFile(ranked,"utf8"));
      if(!sample || sha256!==proof(sample))throw new BlueskyFailure("stream_schema");
      const aggregate=publicRankedDay(sample);
      await writeCurrent(aggregate);
      return {status:"aggregate-staged",sampleId:aggregate.id,deploymentRequired:true,published:false};
    }
    if (operation.kind === "publish-market-day") {
      await privatePath(daily);
      const aggregate = currentCommunity(JSON.parse(await readFile(daily, "utf8")));
      if (!aggregate || aggregate.method !== MARKET_FEED_DAY || Date.parse(aggregate.endedAt) > Date.now() - 15_000)
        throw new BlueskyFailure("stream_schema");
      await writeCurrent(aggregate);
      return { status: "aggregate-staged", sampleId: aggregate.id, deploymentRequired: true, published: false };
    }
    if (operation.kind === "publish") {
      await privatePath(candidate);
      const sample = JSON.parse(await readFile(candidate, "utf8"));
      const aggregate = publicCommunity(sample);
      await writeCurrent(aggregate);
      return { status: "aggregate-staged", sampleId: aggregate.id, deploymentRequired: true, published: false };
    }
    if (operation.kind === "invalidate") {
      await withdraw(); await removeCandidate();
      return { status: "sample-withdrawal-staged", deploymentRequired: true, published: false };
    }
    if (operation.kind === "exclude") {
      const value = operation.identifier.trim();
      const did = /^did:(?:plc:[a-z2-7]{24}|web:[A-Za-z0-9.:%_-]+)$/;
      const uri = /^at:\/\/(did:(?:plc:[a-z2-7]{24}|web:[A-Za-z0-9.:%_-]+))\/app\.bsky\.feed\.post\/[A-Za-z0-9._~:-]{1,512}$/;
      if (did.test(value)) exclusions.actors = [...new Set([...exclusions.actors, privateIdentifier(value)])];
      else if (uri.test(value)) exclusions.records = [...new Set([...exclusions.records, privateIdentifier(value)])];
      else throw new BlueskyFailure("invalid_arguments");
      // Same kernel lock as collection: an in-flight collection cannot resurrect a removed sample.
      await withdraw(); await removeCandidate();
      await savePrivate(directory, "exclusions.json", exclusions);
      return { status: "private-exclusion-saved-and-withdrawal-staged", deploymentRequired: true, published: false };
    }
    let transfer: JetstreamTransfer | undefined;
    const sample: BlueskySample = await collect({ seconds: operation.seconds, recentSeconds: operation.recentSeconds, exclusions,
      compressed: operation.compressed, onTransfer: counts => { transfer = counts; },
    });
    await savePrivate(directory, "candidate.json", sample);
    return { status: sample.status, ...(transfer ? { transfer, stopReason: sample.stopReason, durationSeconds: sample.durationSeconds } : {}), events: sample.receivedEvents, matchedRecords: sample.matchedRecords, participants: sample.readings.map(({ instrument, participants }) => ({ instrument, participants })), endedAt: sample.endedAt, published: false, rawContentSaved: false };
  } catch (error) { failure = { error }; throw error; }
  finally {
    try { await finishPublicationLock(release, failure); }
    catch {
      if (failure) throw new BlueskyFailure(blueskyFailureReport(failure.error).reason, true);
      throw new BlueskyFailure("lock_cleanup_failed");
    }
  }
}
