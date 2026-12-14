import { createHash } from "node:crypto";
import { marketInstruments, marketStances, xStanceAnalysis, MINIMUM_PARTICIPANTS, privateIdentifier, type CueCounts, type Exclusions } from "./bluesky.ts";
import { BlueskyFailure } from "./bluesky-failure.ts";
import { publicBlueskyPost, socialObject } from "./social-annotation-source.ts";
import { additionalTopics, extraDiscussion } from "./bluesky-subjects.ts";
import { communityLanguage, compareCommunityLanguage } from "./community-language.ts";
import type { Polarity } from "./financial-lexicon.ts";
import { languageAudit, languageShape } from "./language-audit.ts";
import { INSTRUMENTS } from "./types.ts";
import { currentCommunity, MARKET_FEED_DAY, RANKED_FEED_DAY, RANKED_TONE_DAY, type CommunitySample } from "../community.ts";

// Pin the reviewed generator URIs without persisting any profile identifiers.
// Discovery rank, title and recommendation changes must never silently replace a source.
const generators = {
  "stock market": [
    "4b4800c552ef61757a2a8fefb14ce9f3a92c4974275b934200cdd73786afca74",
    "00739f7fef38f42f2f7bc96d571efc4caae0655b31ff4c16c0b124cee11d7c71",
  ],
  stocks: [
    "9bc6a494994cd7e539d20c481b1eb0ce1396f0e76b12f55f626e101390427689",
    "51c1346c528f3ad9164b87a2512dd384cb300aab8a33c403b4043cd6983b21ae",
  ],
};
const etfGenerators = {
  SPY: ["d912b3989e306246b2585097bcc582a1c0b054ce8d85e1e4b9b3cc55abb3aec0"],
  QQQ: ["8942c691d33dec5cc580145a35edd2737c111dce6dc03ffcf04d5f3474f0349d"],
  IWM: ["5863d870f36c6d2fdba102ec3bd55d1f8d8296def8231d1774497b20781d45cd"],
  DIA: ["df4f17b6aa00d1bf5d71f3874a4349d399e18952f5aba7faa6eff703448a3a21"],
  TLT: ["f5f5f1607bbeb2a828c603732c72ef74be8c38f75f9e16b3421a8441f4815af6"],
};
const source = "https://public.api.bsky.app/xrpc/app.bsky.";
const typedTime = (s: unknown) => typeof s === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(s) ? Date.parse(s) : NaN;

/** First page of each fixed feed, observed at collection time. This independent
 * diagnostic neither certifies a Jetstream cursor nor generates a publishable sample. */
export async function collectMarketFeedDiagnostic(exclusions: Exclusions, fetcher: typeof fetch = fetch,
  pinned: Readonly<Record<string, readonly string[]>> = generators) {
  return { method: "bluesky-appview-market-feeds-v1", scope: "private-diagnostic",
    ...await collectFeedRows(exclusions, fetcher, pinned, 840_000) };
}

/** A separate selected AppView sample, never a fallback claim of cursor completion.
 * Only the four reviewed generators are eligible for this daily sample. */
export async function collectMarketFeedDay(exclusions: Exclusions, fetcher: typeof fetch = fetch) {
  return { method: MARKET_FEED_DAY, scope: "current-only" as const,
    ...await collectFeedRows(exclusions, fetcher, generators, 86_400_000) };
}

/** Wider coverage trial only. It cannot become a first-page daily sample or a Jetstream receipt. */
export async function collectMarketFeedDepth(exclusions: Exclusions, fetcher: typeof fetch = fetch,
  pinned: Readonly<Record<string, readonly string[]>> = generators, vocabulary: Polarity | null = null) {
  return { method: "bluesky-market-feed-depth-v1", scope: "private-diagnostic",
    ...await collectFeedRows(exclusions, fetcher, pinned, 86_400_000, true, { vocabulary, diagnostic: true }) };
}

/** A generator title is never a post label. Text must independently identify the fund. */
export async function collectFundFeedDay(exclusions: Exclusions, fetcher: typeof fetch = fetch, vocabulary: Polarity | null = null) {
  return { method: "bluesky-five-fund-feeds-v1", scope: "private-diagnostic",
    ...await collectFeedRows(exclusions, fetcher, etfGenerators, 86_400_000, true, { vocabulary, diagnostic: true }) };
}

const deliveryFunds = INSTRUMENTS.filter(fund => fund !== "MARKET");
type DeliveryFund = typeof deliveryFunds[number];
type DeliveryFeed = { fund: DeliveryFund; originals: Set<string> };
type Pins = Readonly<Record<string, readonly string[]>>;
const deliveryLabel = "bluesky-fund-delivery-v1";

/** Check each pinned generator against its own named ETF only. An empty page
 * can identify the missing connection here, never in a publishable sample. */
export async function collectFundDelivery(exclusions: Exclusions, fetcher: typeof fetch = fetch, pins: Pins = etfGenerators) {
  if (Object.keys(pins).length !== deliveryFunds.length ||
      !deliveryFunds.every(fund => Array.isArray(pins[fund]) && pins[fund].length === 1 && /^[0-9a-f]{64}$/.test(pins[fund][0])))
    throw new BlueskyFailure("invalid_arguments");
  const selected = Object.fromEntries(deliveryFunds.map(fund => [fund, pins[fund]]));
  const sources: DeliveryFeed[] = deliveryFunds.map(fund => ({ fund, originals: new Set() }));
  const result = await collectFeedRows(exclusions, fetcher, selected, 86_400_000, true, undefined, sources);
  if (!result.delivery || result.delivery.length !== deliveryFunds.length)
    throw new BlueskyFailure("stream_schema");
  // A feed may return records while supplying no usable authors. Keep those
  // conditions distinct. Never export the readings from this diagnostic.
  return {
    method: deliveryLabel, privateOnly: true, published: false, minimum: MINIMUM_PARTICIPANTS,
    endedAt: result.endedAt, verifiedAt: result.verifiedAt, expiresAt: result.expiresAt,
    rows: result.delivery,
  };
}
export type FundDelivery = Awaited<ReturnType<typeof collectFundDelivery>>;

export function verifiedFundDelivery(report: FundDelivery, asOf: string) {
  const when = (s: string) => typeof s === "string" && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString() === s;
  if (!report || Object.keys(report).sort().join(",") !== "endedAt,expiresAt,method,minimum,privateOnly,published,rows,verifiedAt" ||
      report.method !== deliveryLabel || report.privateOnly !== true || report.published !== false ||
      report.minimum !== MINIMUM_PARTICIPANTS || !when(asOf) || !when(report.endedAt) || !when(report.verifiedAt) ||
      !when(report.expiresAt) || report.verifiedAt > asOf || asOf >= report.expiresAt ||
      Date.parse(report.expiresAt) - Date.parse(report.endedAt) !== 86_400_000 ||
      Date.parse(report.verifiedAt) - Date.parse(report.endedAt) < 15_000 ||
      Date.parse(report.verifiedAt) - Date.parse(report.endedAt) > 105_000 ||
      !Array.isArray(report.rows) || report.rows.length !== deliveryFunds.length) return null;
  const rows = deliveryFunds.map((fund, i) => {
    const r = report.rows[i];
    if (!r || Object.keys(r).sort().join(",") !== "authors,clear,delivered,fund" ||
        r.fund !== fund || typeof r.delivered !== "boolean" || typeof r.authors !== "boolean" ||
        typeof r.clear !== "boolean" || (!r.delivered && r.authors) || (!r.authors && r.clear)) return null;
    return { fund, delivered: r.delivered, authors: r.authors, clear: r.clear };
  });
  if (!rows.every(row => row !== null)) return null;
  return { endedAt: report.endedAt, verifiedAt: report.verifiedAt, expiresAt: report.expiresAt, rows };
}

export function publicMarketFeedDay(sample: Awaited<ReturnType<typeof collectMarketFeedDay>>, now = Date.now()): CommunitySample {
  const verified = Date.parse(sample.verifiedAt), lag = verified - Date.parse(sample.endedAt);
  if (sample.method !== MARKET_FEED_DAY || sample.scope !== "current-only" || sample.status !== "sampled" ||
      sample.feeds !== 4 || sample.rawContentSaved !== false || sample.published !== false ||
      !Number.isInteger(sample.bytes) || sample.bytes <= 0 || sample.bytes > 50_000_000 ||
      !Number.isInteger(sample.matchedRecords) || sample.matchedRecords > sample.sampledRows ||
      sample.matchedRecords < sample.readings[0].participants ||
      !Number.isFinite(verified) || verified > now || lag < 15_000 || lag > 105_000)
    throw new BlueskyFailure("stream_schema");
  const approved = currentCommunity({ schemaVersion: 1, method: MARKET_FEED_DAY, id: sample.sourceDigest,
    startedAt: sample.startedAt, endedAt: sample.endedAt, expiresAt: sample.expiresAt, receivedEvents: sample.sampledRows,
    minimumParticipants: sample.minimumParticipants, readings: sample.readings }, now);
  if (!approved) throw new BlueskyFailure("stream_inactive");
  return approved;
}

async function collectFeedRows(exclusions: Exclusions, fetcher: typeof fetch,
  pinned: Readonly<Record<string, readonly string[]>>, lookback: 840_000 | 86_400_000, depth = false,
  language?: { vocabulary: Polarity | null; diagnostic: boolean }, sources?: DeliveryFeed[]) {
  const cutoff = Date.now() - 15_000, start = cutoff - lookback;
  const deadline = AbortSignal.timeout(90_000);
  const digest = createHash("sha256");
  let bytes = 0, events = 0;
  async function page(resource: string, args: URLSearchParams, field: string, limit: number) {
    const response = await fetcher(source + resource + "?" + args, { credentials: "omit", redirect: "error",
      cache: "no-store", headers: { accept: "application/json", "cache-control": "no-cache" },
      signal: AbortSignal.any([deadline, AbortSignal.timeout(8_000)]) });
    if (!response.ok || !response.body || response.headers.get("content-type")?.split(";")[0] !== "application/json")
      throw new BlueskyFailure("provider_rejected");
    const chunks: Uint8Array[] = [];
    const reader = response.body.getReader();
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.length;
        if (bytes > 50_000_000) throw new BlueskyFailure("byte_limit");
        chunks.push(part.value);
      }
    } catch (error) { await reader.cancel().catch(() => {}); throw error; }
    finally { reader.releaseLock(); }
    const payload = Buffer.concat(chunks);
    digest.update(payload).update("\n");
    const responseData = socialObject(JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(payload)));
    const list = responseData[field];
    const cursor = depth && field === "feed" ? responseData.cursor : undefined;
    if (cursor !== undefined && (typeof cursor !== "string" || !cursor || cursor.length > 2048 || /[\u0000-\u001f]/.test(cursor)))
      throw new BlueskyFailure("stream_schema");
    if (!Array.isArray(list) || list.length > limit) throw new BlueskyFailure("stream_schema");
    events += list.length;
    if (events > 100_000) throw new BlueskyFailure("event_limit");
    return { items: list.map(socialObject), cursor };
  }

  const feeds = new Set<string>();
  for (const [query, pins] of Object.entries(pinned)) {
    const { items: list } = await page("unspecced.getPopularFeedGenerators", new URLSearchParams({ query, limit: "30" }), "feeds", 30);
    for (const pin of pins) {
      const entries = list.filter(row => typeof row.uri === "string" && privateIdentifier(row.uri) === pin);
      const uri = entries[0]?.uri;
      if (entries.length !== 1 || typeof uri !== "string" || feeds.has(uri) ||
          !/^at:\/\/did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.:%_-]+)\/app\.bsky\.feed\.generator\/[a-zA-Z0-9._~:-]{1,512}$/.test(uri))
        throw new BlueskyFailure("stream_schema");
      if (sources) {
        const meta = entries[0], creator = socialObject(meta.creator);
        const excluded = (v: unknown) => v !== undefined && (!Array.isArray(v) || v.length > 0);
        if (creator.did !== uri.split("/")[2] || excluded(meta.labels) || excluded(creator.labels) ||
            exclusions.actors.includes(privateIdentifier(String(creator.did))) || exclusions.records.includes(pin))
          throw new BlueskyFailure("stream_schema");
      }
      feeds.add(uri);
    }
  }
  if (!feeds.size || feeds.size > (pinned === etfGenerators || sources ? 5 : 4)) throw new BlueskyFailure("invalid_arguments");
  function inspect(row: Record<string, unknown>) {
    const post = publicBlueskyPost(row);
    if (!post || post.uri.length > 180 || typeof row.cid !== "string" || !/^bafyre[a-z2-7]{53}$/.test(row.cid) ||
        post.record.reply || (post.record.embed && String(socialObject(post.record.embed).$type).includes("record")) ||
        exclusions.actors.includes(privateIdentifier(post.did)) || exclusions.records.includes(privateIdentifier(post.uri))) return;
    const created = typedTime(post.createdAt), indexed = typedTime(row.indexedAt);
    if (!(created >= start && created < cutoff && indexed >= start && indexed < cutoff && created <= indexed + 10_000)) return;
    const instruments = marketInstruments(post.text);
    const addedTopics = language?.diagnostic ? additionalTopics(post.text) : [];
    if (!instruments.length && !addedTopics.length) return;
    const direct = instruments.length===2 ? instruments[1] : null;
    return { languageCheck: language ? communityLanguage(post.text, instruments, language.vocabulary, language.diagnostic) : null,
      language: depth && direct && direct!=="MARKET" ? languageShape(post.text,direct) : null,
      uri: post.uri, actor: privateIdentifier(post.did), cid: row.cid, created, indexed, instruments, addedTopics,
      textHash: privateIdentifier(post.text), cues: marketStances(post.text),
      shadow: depth ? xStanceAnalysis(post.text) : null,
      copyHash: depth ? privateIdentifier(post.text.normalize("NFKC").toLowerCase().replace(/https?:\/\/\S+/gi," ").replace(/\s+/g," ").trim()) : "" };
  }
  type Candidate = NonNullable<ReturnType<typeof inspect>>;
  const candidates = new Map<string, Candidate>();
  const conflicts = new Set<string>();
  const pageLimit = depth && pinned !== etfGenerators && !sources ? 25 : 1;
  let rows = 0, pages = 0;
  const segments:{pages:number;rows:number;limitReached:boolean}[]=[];
  for (const feed of feeds) {
    const used = new Set<string>();
    const segment={pages:0,rows:0,limitReached:false};
    const query = new URLSearchParams({ feed, limit: "100" });
    // Ranked feeds need not be chronological. Never infer completeness from an old post.
    for (let n = 0; n < pageLimit; n++) {
      const {items,cursor} = await page("feed.getFeed", query, "feed", 100);
      if (!items.length) {
        if (!sources && n === 0 && lookback === 86_400_000) throw new BlueskyFailure("stream_inactive");
        if (cursor) throw new BlueskyFailure("stream_schema");
        break;
      }
      pages++;
      rows += items.length;
      segment.pages++;
      segment.rows+=items.length;
      for (const item of items) {
        if (item.reason || item.reply) continue;
        const candidate = inspect(socialObject(item.post));
        if (!candidate || conflicts.has(candidate.uri)) continue;
        if (sources) sources[segments.length].originals.add(candidate.uri);
        const prior = candidates.get(candidate.uri);
        if (prior && (prior.cid !== candidate.cid || prior.textHash !== candidate.textHash)) {
          candidates.delete(candidate.uri);
          conflicts.add(candidate.uri);
        } else candidates.set(candidate.uri, candidate);
      }
      if (!cursor) break;
      if (used.has(cursor)) throw new BlueskyFailure("stream_schema");
      used.add(cursor);
      query.set("cursor",cursor);
      segment.limitReached=n===pageLimit-1;
    }
    segments.push(segment);
  }
  if (!rows && !sources) throw new BlueskyFailure("stream_inactive");
  // Recheck visibility and version at AppView. Missing and changed posts are excluded.
  const keys = [...candidates.keys()], verified: Candidate[] = [];
  for (let i = 0; i < keys.length; i += 25) {
    const expected = new Set(keys.slice(i, i + 25)), query = new URLSearchParams();
    for (const uri of expected) query.append("uris", uri);
    const {items: posts} = await page("feed.getPosts", query, "posts", 25);
    for (const row of posts) {
      if (typeof row.uri !== "string" || !expected.delete(row.uri)) throw new BlueskyFailure("stream_schema");
      const candidate = inspect(row), original = candidates.get(row.uri)!;
      if (candidate && candidate.cid === original.cid && candidate.textHash === original.textHash &&
          candidate.created === original.created && candidate.indexed === original.indexed) verified.push(candidate);
    }
  }
  verified.sort((a,b) => b.created - a.created || b.indexed - a.indexed || a.uri.localeCompare(b.uri));
  function withoutCopies(rows: Candidate[]) {
    if (!depth) return rows;
    const copied = new Set<string>();
    const authors = new Map<string, string>();
    for (const row of rows) {
      const actor = authors.get(row.copyHash);
      if (actor && actor !== row.actor) copied.add(row.copyHash);
      authors.set(row.copyHash, row.actor);
    }
    return rows.filter(row => !copied.has(row.copyHash));
  }
  // Keep diagnostics out of the original sample, including copy removal.
  const baseline = language?.diagnostic ? verified.filter(r => r.instruments.length) : verified;
  const readable = withoutCopies(baseline);

  const delivery = sources?.map(({ fund, originals }, i) => {
    const actors = new Set<string>();
    let clear = 0;
    // The rechecked rows are newest-first with cross-account copies removed.
    // A post from another source cannot qualify an otherwise empty feed.
    for (const row of readable) {
      if (!originals.has(row.uri) || !row.instruments.includes(fund) || actors.has(row.actor)) continue;
      actors.add(row.actor);
      if (row.cues[fund] === "upward" || row.cues[fund] === "downward") clear++;
    }
    return { fund, delivered: segments[i].rows > 0, authors: actors.size >= MINIMUM_PARTICIPANTS,
      clear: clear >= MINIMUM_PARTICIPANTS };
  });
  const readings = INSTRUMENTS.map(instrument => {
    const actors = new Set<string>();
    const counts: CueCounts = { upward: 0, downward: 0, mixed: 0, unclassified: 0 };
    for (const row of readable) {
      if (!row.instruments.includes(instrument) || actors.has(row.actor)) continue;
      actors.add(row.actor);
      counts[row.cues[instrument] ?? "unclassified"]++;
    }
    return { instrument, participants: actors.size, distribution: actors.size >= MINIMUM_PARTICIPANTS ? counts : null };
  });
  const languages = depth ? INSTRUMENTS.filter(i=>i!=="MARKET").map(instrument=>({instrument,
    audit:languageAudit(readable.flatMap(r=>r.language && r.instruments.includes(instrument)
      ? [[r.actor,r.language] as const] : []))})) : [];
  // Compare the already frozen, more expressive syntax in memory. A Bluesky post is never an X example.
  const shadow = { upward: 0, downward: 0, mixed: 0, guardedContext: 0, noSingleSubject: 0, noAttachedDirection: 0 };
  if (depth && readings[0].distribution) {
    const seen = new Set<string>();
    for (const r of readable) {
      if (seen.has(r.actor) || !r.shadow) continue;
      seen.add(r.actor);
      const cue = r.shadow.cues.MARKET;
      if (cue && cue !== "unclassified") shadow[cue]++;
      else shadow[r.shadow.abstentionReason ?? "noAttachedDirection"]++;
    }
  }
  if (deadline.aborted) throw new BlueskyFailure("cursor_timeout");
  return { published: false, rawContentSaved: false, ...(delivery && { delivery }),
    status: readings[0].distribution ? "sampled" : "insufficient_sample", minimumParticipants: MINIMUM_PARTICIPANTS,
    startedAt: new Date(start).toISOString(), endedAt: new Date(cutoff).toISOString(), verifiedAt: new Date().toISOString(),
    expiresAt: new Date(cutoff + 86_400_000).toISOString(), feeds: feeds.size, sampledRows: rows,
    ...(language?.diagnostic && { topicCoverage: extraDiscussion(withoutCopies(verified)) }),
    ...(language && { languageComparison: INSTRUMENTS.map(instrument => ({ instrument,
      check: compareCommunityLanguage(readable, instrument, language.vocabulary !== null) })) }),
    ...(depth && {pages, segments, languages, limitPerFeed: 100 * pageLimit, marketSyntaxComparison: readings[0].distribution ? shadow : null, confirmedOriginals: baseline.length, copiesRemoved: baseline.length - readable.length}),
    matchedRecords: readable.length, readings, bytes, sourceDigest: digest.digest("hex") };
}

/** An explicit current-only collection. The two diagnostics cannot be staged.
 * Keep no text, identities, individual timestamps or syntax diagnostics. */
export async function collectRankedDay(exclusions:Exclusions,fetcher:typeof fetch=fetch, vocabulary:Polarity|null=null){
  const s=await collectFeedRows(exclusions,fetcher,generators,86_400_000,true,
    vocabulary ? { vocabulary, diagnostic: false } : undefined);
  if(!s.segments || s.confirmedOriginals===undefined || s.copiesRemoved===undefined)
    throw new BlueskyFailure("stream_schema");
  // Preserve the existing ranking, participants and explicit calls. The only
  // additional fields permitted on a new capture are anonymous mood counts.
  const readings = s.readings.map((row,i) => {
    if (!vocabulary) return row;
    const comparison = s.languageComparison?.[i];
    if (comparison?.instrument !== row.instrument ||
        (comparison.check?.participants ?? 0) !== (row.distribution ? row.participants : 0))
      throw new BlueskyFailure("stream_schema");
    return { ...row, tone: comparison.check?.discussionTone ?? null };
  });
  return {
    method:vocabulary ? RANKED_TONE_DAY : RANKED_FEED_DAY,scope:"current-only" as const,
    status:s.status,published:s.published,rawContentSaved:s.rawContentSaved,
    startedAt:s.startedAt,endedAt:s.endedAt,expiresAt:s.expiresAt,verifiedAt:s.verifiedAt,
    sourceDigest:s.sourceDigest,bytes:s.bytes,minimumParticipants:s.minimumParticipants,
    segments:s.segments,sampledRows:s.sampledRows,confirmedOriginals:s.confirmedOriginals,
    copiesRemoved:s.copiesRemoved,matchedRecords:s.matchedRecords,readings,
  };
}

export function publicRankedDay(s:Awaited<ReturnType<typeof collectRankedDay>>,now=Date.now()):CommunitySample {
  const verified=Date.parse(s.verifiedAt),lag=verified-Date.parse(s.endedAt);
  const integer=(n:number)=>Number.isSafeInteger(n) && n>=0;
  const validPages=Array.isArray(s.segments) && s.segments.length===4 &&
    s.segments.every(p=>integer(p.pages) && p.pages>=1 && p.pages<=25 && integer(p.rows) &&
      p.rows>=p.pages && p.rows<=p.pages*100 && typeof p.limitReached==="boolean" &&
      (!p.limitReached || p.pages===25)) && s.segments.reduce((n,p)=>n+p.rows,0)===s.sampledRows;
  if(!validPages || s.status!=="sampled" || s.scope!=="current-only" || (s.method!==RANKED_FEED_DAY && s.method!==RANKED_TONE_DAY) ||
      s.published!==false || s.rawContentSaved!==false || !integer(s.bytes) || !s.bytes || s.bytes>50_000_000 ||
      ![s.sampledRows,s.confirmedOriginals,s.copiesRemoved,s.matchedRecords].every(integer) ||
      s.confirmedOriginals>s.sampledRows || s.matchedRecords+s.copiesRemoved!==s.confirmedOriginals ||
      !Array.isArray(s.readings) || !s.readings.length || s.matchedRecords<s.readings[0].participants ||
      !Number.isFinite(verified) || new Date(verified).toISOString()!==s.verifiedAt ||
      verified>now || !Number.isFinite(lag) || lag<15_000 || lag>105_000)
    throw new BlueskyFailure("stream_schema");
  const result=currentCommunity({schemaVersion:1,method:s.method,id:s.sourceDigest,startedAt:s.startedAt,endedAt:s.endedAt,
    expiresAt:s.expiresAt,receivedEvents:s.sampledRows,minimumParticipants:s.minimumParticipants,readings:s.readings},now);
  if(!result)throw new BlueskyFailure("stream_inactive");
  return result;
}
