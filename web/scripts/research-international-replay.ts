/** Separate, replayable private comparison. The reservation path cannot
 * load outcome controls, and the price reader cannot make network calls. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as same } from "node:util";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { digest, verifyPublicationTree } from "../lib/consensus/history.ts";
import { compareOverseas, historyMethod, joinPreviousSession, minimumDays, overseasDates } from "../lib/consensus/international-replay.ts";
import { boundary, controlHash, prelaunchPrices } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { directory, from, internationalOriginals, through } from "./international-history.ts";

const policy = "d8ba6e6b66f0d01c9405d45b306f220bd0a9a2ebcd1af6f86645ea4e1a461878";
const signedDates = "b4f08b352f12b72521d8465f42d109c15176a56089e301b03e933a1e0694a3d8";
const originals = "9bdcd66f093ac3a172656b01850ab7e05021afd33b7552017adcaf2a027e0ef8";
const files = ["scripts/research-international-replay.ts", "scripts/international-history.ts",
  ...["international-replay", "taiwan", "taiwan-month-source", "taiwan-month-turn", "taiwan-originals", "twse-sector", "policy", "foreign-duration-source",
    "extended-research-calendar", "research-session-calendar", "exchange-calendar", "time", "learning", "model",
    "prelaunch-domestic-prices", "kibot", "research-price-capture", "fifteen-study", "regular-session-range"]
    .map(name => "lib/consensus/" + name + ".ts")];
const hashFile = async (path: string) => createHash("sha256").update(await readFile(path)).digest("hex");
type Action = "capture" | "reserve" | "evaluate" | "replay";
const clock = () => new Date().toISOString();

export async function internationalStudy(root: string, mode: Action) {
  if (await hashFile(join(root, "docs/INTERNATIONAL_REPLAY.md")) !== policy) throw Error("Historical comparison plan changed");
  const implementation = await Promise.all(files.map(async path => ({ path, sha256: await hashFile(join(root, path)) })));
  const sources = await internationalOriginals(root, mode === "capture");
  const cohort = overseasDates(sources);
  const proof = {
    originals: sources.sources.length, twse: sources.taiwan.length, bundesbank: sources.germany.length,
    coverage: cohort.coverage, roster: digest(cohort)
  };
  if (mode === "capture") return { status: "collected", ...proof };
  if (cohort.rows.length < minimumDays || proof.roster !== signedDates || digest(sources.sources) !== originals) throw Error("Historical roster changed");
  const record = {
    method: historyMethod, policy, implementation, from, through, controlHash, boundary, funds: RANGE_FUNDS,
    proof, deliveries: sources.sources, cohort
  };
  const folder = directory(root), path = join(folder, "roster.json"), output = join(folder, "comparison.json");
  const at = clock();
  if (!sources.sources.every(r => r.retrievedAt < at)) throw Error("Future source delivery");
  if (mode === "reserve") {
    await durableDirectory(folder, 0o700);
    if (!await readResearchReceipt(path)) {
      if (await readResearchReceipt(output)) throw Error("Orphaned international comparison");
      await durableJSON(path, { at, record }, true);
    }
  }
  const saved = await readResearchReceipt<{ at: string; record: typeof record }>(path);
  if (!saved || !same(saved.record, record) || !same(Object.keys(saved).sort(), ["at", "record"]) ||
    new Date(saved.at).toISOString() !== saved.at || !sources.sources.every(r => r.retrievedAt < saved.at) || saved.at > at)
    throw Error("Missing or changed international reservation");
  const reservation = digest(saved);
  if (mode === "reserve") return { status: "reserved", reservation, at: saved.at, ...proof };
  const earlier = await readResearchReceipt<{ evaluatedAt: string }>(output);
  if (!earlier && mode === "replay") throw Error("Missing saved international comparison");
  const evaluatedAt = earlier?.evaluatedAt ?? at;
  if (new Date(evaluatedAt).toISOString() !== evaluatedAt || evaluatedAt <= saved.at || evaluatedAt > at)
    throw Error("Inconsistent international comparison clock");
  const { history } = await verifyPublicationTree(root);
  if (history[0]?.issuedAt !== boundary) throw Error("Changed prelaunch boundary");
  const prices = await prelaunchPrices(root);
  if (!same(prices.map(p => p.fund), RANGE_FUNDS)) throw Error("Unexpected domestic control roster");
  const comparisons = prices.map(({ fund, prices, hash }) => {
    const samples = joinPreviousSession(fund, cohort.rows, prices);
    return { ...compareOverseas(fund, samples), control: hash };
  });
  if (!comparisons.every(c => c.clocks === comparisons[0].clocks && c.n === proof.coverage.paired))
    throw Error("Unequal comparison calendars");
  const report = { method: historyMethod, policy, reservation, evaluatedAt, proof, comparisons };
  if (!earlier) await durableJSON(output, report, true);
  if (!same(report, await readResearchReceipt(output))) throw Error("Different private historical result");
  return {
    status: earlier ? "reproduced" : "evaluated", digest: digest(report), reservation, ...proof, comparisons: comparisons.map(
      ({ fund, n, train, validation, test, us, foreign, jointCorrect, alwaysUp, brier, paired, passed }) =>
        ({ fund, n, train, validation, test, us, foreign, jointCorrect, alwaysUp, brier, paired, passed }))
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || (mode !== "capture" && mode !== "reserve" && mode !== "evaluate" && mode !== "replay"))
    throw Error("Expected capture, reserve, evaluate or replay");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const release = await acquirePublicationLock(root, "international-prelaunch");
  let failure;
  try { console.log(JSON.stringify(await internationalStudy(root, mode))); }
  catch (error) { failure = { error }; throw error; }
  finally { await finishPublicationLock(release, failure); }
}
