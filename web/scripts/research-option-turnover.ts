import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as equal } from "node:util";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { digest, verifyPublicationTree } from "../lib/consensus/history.ts";
import { type Comparison, compareTurnoverInputs, historicalTurnover as method, turnoverCalendar, turnoverFits, turnoverRoster, turnoverRows } from "../lib/consensus/historical-turnover.ts";
import { readOptionEvidence, type OptionEvidence } from "../lib/consensus/option-profile-source.ts";
import { boundary, controlHash, prelaunchPrices } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { RANGE_FUNDS as funds, type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { joltsIntervals } from "./research-jolts-iwm.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const policy = "07b54b259d7586c80eff2629895aab6de94ea6eb10821e75830573a6a27e8678";
const latest = "0afbc98d0d8802b117f3c247b488ab6ead93d1d362f4642c13dfcf0a6397fa4b";
const packetAt = "2026-12-13T07:22:18.480Z";
const fingerprints = [
  "f015bdcdc5d9d58bb94fb5417e98f3c241e651abcdd63cc9e4867fd362c2aff9",
  "e81b00431fc1bf3ac4a33a3340958dec7e5975d3bbf8f9f1891bf202b704322e",
  "7fd7fee2579d928775b8d84c5606d7ddd2363ae4dd030f2646096960fb195f98",
  "b3fd07775e699530494e040258de47d7067083997e4d8f1099156efb685aed7e",
  "eadbdd1e7eb307d439b4e04970a21aa46156f42fa8510ff014332fc32e9b0548"
];
const fileHash = async (path: string) => createHash("sha256").update(await readFile(path)).digest("hex");
const sources = ["scripts/research-option-turnover.ts", "scripts/research-jolts-iwm.ts",
  ...["historical-turnover", "option-profile-source", "prelaunch-domestic-prices", "learning", "model", "time", "kibot",
    "research-session-calendar", "extended-research-calendar"].map(path => "lib/consensus/" + path + ".ts")];
type Delivery = { capturedAt: string; data: { ticker: string; window: string; series: OptionEvidence["rows"] } };
const clock = () => new Date().toISOString();

async function roster() {
  if (await fileHash(join(root, "docs/OPTION_TURNOVER_TEST.md")) !== policy) throw Error("Historical turnover plan changed");
  const implementation = await Promise.all(sources.map(path => fileHash(join(root, path))));
  const dir = join(root, ".consensus/private-sentisense"), names = await readdir(dir);
  const data = await readOptionEvidence(root, packetAt);
  if (data.length !== funds.length) throw Error("Missing original December option packet");
  const paired = await Promise.all(funds.map(async (fund, i) => {
    const matches = names.filter(n => new RegExp("^" + fund + "-20261118T[0-9]{6}Z[.]json$").test(n));
    if (matches.length !== 1) throw Error("Ambiguous November comparison");
    const path = join(dir, matches[0]), old = await readResearchReceipt<Delivery>(path), current = data[i];
    if (!old || await fileHash(path) !== fingerprints[i] || !old.capturedAt.startsWith("2026-11-18T") ||
      old.data?.ticker !== fund || old.data.window !== "1y" || old.data.series.length !== 252 || old.data.series.at(-1)?.date !== "2026-11-17" ||
      current.signal.instruments.join() !== fund || current.signal.source.sha256 !== latest ||
      current.signal.source.retrievedAt !== packetAt || current.rows.length !== 252)
      throw Error("Different option history or fund");
    return compareTurnoverInputs(old.data.series, current.rows);
  }));
  const rows = turnoverRoster(paired);
  const scopes = funds.flatMap<{fund: RangeFund; scope: Comparison}>(fund => fund === "TLT" ? [{ fund, scope: "fund" as const }] :
    [{ fund, scope: "fund" as const }, { fund, scope: "market" as const }]);
  return { method, policy, implementation, latest, packetAt, fingerprints, boundary, controlHash, turnoverCalendar, scopes, rows };
}

async function study(mode: string) {
  const dir = join(root, ".consensus/private-option-turnover/v1");
  const input = join(dir, "roster.json"), output = join(dir, "comparison.json");
  const record = await roster();
  if (mode === "reserve") {
    await durableDirectory(dir, 0o700);
    if (!await readResearchReceipt(input)) await durableJSON(input, { at: clock(), record }, true);
  }
  const saved = await readResearchReceipt<{ at: string; record: typeof record }>(input);
  if (!saved || !equal(record, saved.record) || new Date(saved.at).toISOString() !== saved.at || saved.at <= packetAt || saved.at > clock())
    throw Error("Missing or altered option turnover reservation");
  const reservation = digest(saved);
  if (mode === "reserve") return {
    status: "reserved", reservation, dates: record.rows.length, scopes: record.scopes.length,
    from: record.rows[0].day, through: record.rows.at(-1)!.day
  };
  const prior = await readResearchReceipt(output);
  if (mode === "replay" && !prior) throw Error("Missing original turnover result");
  const { history } = await verifyPublicationTree(root);
  if (history[0]?.issuedAt !== boundary) throw Error("First issue changed");
  const prices = await prelaunchPrices(root);
  const comparisons = record.scopes.map(({ fund, scope }) => {
    const block = prices[funds.indexOf(fund)];
    if (block?.fund !== fund) throw Error("Mismatched turnover price fund");
    const { metrics, losses } = turnoverFits(turnoverRows(fund, scope, record.rows, block.prices));
    const uncertainty = joltsIntervals(losses);
    return {
      fund, scope, ...metrics, uncertainty, priceHash: block.hash,
      passed: metrics.coefficient > 0 && uncertainty.every(u => u.mean > .01 && u.correctedLower > 0)
    };
  });
  const result = { method, policy, reservation, comparisons };
  if (!prior) await durableJSON(output, result, true);
  if (!equal(await readResearchReceipt(output), result)) throw Error("Private turnover comparison differs on replay");
  return {
    status: prior ? "reproduced" : "evaluated", digest: digest(result), distinctTargets: record.rows.length * funds.length,
    distinctTests: comparisons[0].test * funds.length, eligibleForPromotion: false,
    comparisons: comparisons.map(({ fund, scope, active, correct, control, combined, trainingBase, passed }) =>
      ({ fund, scope, active, correct, control, combined, trainingBase, passed }))
  };
}

const mode = process.argv[2];
if (process.argv.length !== 3 || !["reserve", "evaluate", "replay"].includes(mode))
  throw Error("Choose reserve, evaluate or replay");
const release = await acquirePublicationLock(root, "historical-option-turnover");
let failure;
try { console.log(JSON.stringify(await study(mode), null, 2)); }
catch (error) { failure = { error }; throw error; }
finally { await finishPublicationLock(release, failure); }
