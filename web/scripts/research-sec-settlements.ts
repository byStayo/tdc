import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify, isDeepStrictEqual } from "node:util";
import { durableJSON } from "../lib/publication-storage.ts";
import { digest } from "../lib/consensus/history.ts";
import { prelaunchPrices } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { extendedResearchSessions } from "../lib/consensus/extended-research-calendar.ts";
import { type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { collectResearchPrices, readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { SETTLEMENT_INPUTS, SETTLEMENT_SPEC, settlementInputs, pairSettlement, screenSettlement, type SettlementPeriod } from "../lib/consensus/settlement-study.ts";

const root = process.cwd();
const dir = join(root, ".consensus/private-research/sec-failures-v1");
const flags = process.argv.slice(2);
const allowed = ["--collect", "--inputs", "--latest", "--prices"];
if (flags.length > 1 || flags.some(a => !allowed.includes(a))) throw Error("Expected at most one settlement mode");
const mode = flags[0];
const spec = await readFile(join(root, "docs/SEC_SETTLEMENT_STUDY.md"));
if (createHash("sha256").update(spec).digest("hex") !== SETTLEMENT_SPEC) throw Error("Settlement screen rules changed");
const { stdout } = await promisify(execFile)("python3", ["-B", "scripts/sec_settlements.py",
  mode === "--collect" ? "collect" : mode === "--latest" ? "latest" : "offline"],
  { timeout: mode === "--collect" ? 600_000 : 90_000, maxBuffer: 2_000_000 });
const periods = JSON.parse(stdout) as SettlementPeriod[];
async function pin(file: string, value: unknown) {
  const path = join(dir, file);
  const saved = await readResearchReceipt<unknown>(path);
  if (saved !== null && !isDeepStrictEqual(saved, value)) throw Error("Private settlement evidence changed in " + file);
  if (saved === null) await durableJSON(path, value, true);
}

async function controls(online: boolean, needed: Set<string>) {
  const unusedDiscrepancies: { fund: RangeFund; session: string }[] = [];
  const cohorts = await prelaunchPrices(root);
  const rawIds: string[] = [];
  async function block(fund: RangeFund, location: string, from: string, to: string) {
    const dates = extendedResearchSessions(from, to);
    const receipts = async (splitAdjusted: boolean) => collectResearchPrices(location, fund, dates, {
      cachedOnly: location !== dir || !online, splitAdjusted, fetcher: async (url, init) => {
        await new Promise(r => setTimeout(r, 1200));
        return fetch(url, init);
      }
    });
    const raw = await receipts(false), split = await receipts(true);
    const sessions = raw.flatMap(r => r.sessions);
    const basis = split.flatMap(r => r.sessions);
    if (sessions.length !== basis.length) throw Error("Incomplete controls for " + fund);
    for (const [i, p] of sessions.entries()) {
      if (isDeepStrictEqual(p, basis[i])) continue;
      if (needed.has(p.session) || p.session !== basis[i].session)
        throw Error("Nonmatching control for " + fund + " on " + p.session);
      unusedDiscrepancies.push({ fund, session: p.session });
    }
    rawIds.push(...[...raw, ...split].map(x => x.sha256));
    return sessions.filter(p => needed.has(p.session));
  }
  const retained = (path: string) => join(root, ".consensus", path);
  for (const c of cohorts) {
    const early = c.fund === "DIA" ? await block(c.fund, retained("private-ft900"), "2021-01-04", "2021-12-31") :
      c.fund === "TLT" ? await block(c.fund, retained("private-tic-treasury-demand"), "2021-01-20", "2021-12-16") :
        c.fund === "SPY" ? [...await block(c.fund, retained("private-spy-fomc-eve"), "2021-01-15", "2021-12-14"),
        ...await block(c.fund, dir, "2021-12-15", "2021-12-16")] :
          await block(c.fund, dir, "2021-02-16", "2021-12-16");
    // The first 2022 entry also needs the final session of 2021 as its prior.
    const previous = c.fund === "DIA" ? [] : await block(c.fund, dir, "2021-12-31", "2021-12-31");
    c.prices = [...early, ...previous, ...c.prices];
  }
  return { cohorts, sourceHashes: rawIds, unusedDiscrepancies };
}

if (mode === "--latest") {
  const last = periods.at(-1)!;
  await pin("live-" + last.key + ".json", periods);
  console.log({ through: last.dates.at(-1), files: periods.map(x => x.key), dates: last.dates.length, funds: Object.keys(last.funds).length });
} else {
  const inputs = settlementInputs(periods);
  const fingerprint = digest(inputs);
  console.log({ fingerprint, sources: periods.length, cohorts: inputs.entries.length, first: inputs.entries[0]?.session, last: inputs.entries.at(-1)?.session, excluded: inputs.excluded });
  if (fingerprint !== SETTLEMENT_INPUTS) throw Error("Historical SEC inputs differ from the frozen cohort");
  if (mode === "--inputs" || mode === "--collect") await pin("inputs.json", inputs);
  else {
    if (!isDeepStrictEqual(await readResearchReceipt(join(dir, "inputs.json")), inputs)) throw Error("Pin the settlement inputs first");
    const { cohorts, sourceHashes, unusedDiscrepancies } = await controls(mode === "--prices", new Set(inputs.entries.flatMap(x => [x.prior, x.session])));
    const matched = pairSettlement(inputs, cohorts);
    const outcomes = { fingerprint, sourceHashes, unusedDiscrepancies, matched };
    if (digest(outcomes) !== "046a34e3440f8c8bb2b42d98d07dbda418f355c38d087e2fdb18964678aa3728") throw Error("Recheck the independent private controls before using a different price vintage");
    await pin("matches.json", outcomes);
    const report = { ...screenSettlement(matched), inputs: fingerprint, prices: digest(outcomes), unusedDiscrepancies };
    await pin("report.json", report);
    console.log(JSON.stringify(report));
  }
}
