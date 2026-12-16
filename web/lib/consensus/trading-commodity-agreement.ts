import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { exchangeSessions } from "./exchange-calendar.ts";
import { digest } from "./history.ts";
import { capturePlover, decodePlover, type PloverCapture } from "./plover-price-research.ts";
import { decodeChartReceipt, type ChartReceipt } from "./price-source-agreement.ts";
import { privatePriceSummary, REVIEW_FOLDER } from "./private-price-status.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

const now = () => new Date().toISOString();
const dates = exchangeSessions("2026-11-03", "2026-12-11");
const originalTlt = "226aab5f757463ba1b154aced3d5256ff8af0afefdb01e2d9ef29cac608f2961";
const originalComparison = "ebf2498eaac716783bca206f0ca1c467b563bd9e9da25ab68cadd3a30ca294c9";
type Pair = { session: string; open: number; close: number };
type Evidence = { chart: string; summary: string[] };
type Record = Parameters<typeof privatePriceSummary>[0] & { checks: { evidence: Evidence }[] };
type Stamp = Parameters<typeof privatePriceSummary>[1];

export function fullPrecisionComparison(sample: Pair[], chart: Pair[], summary: Pair[]) {
  if (dates.length !== 28 || [sample, chart, summary].some(bars => !Array.isArray(bars) || bars.length !== dates.length ||
    bars.some((b, i) => b.session !== dates[i] || ![b.open, b.close].every(v => Number.isFinite(v) && v > 0))))
    throw Error("Need all 28 matching and ordered exchange dates");
  const rows = sample.map((pair, i) => {
    const a = chart[i], b = summary[i];
    return {
      session: pair.session, sameOpen: pair.open === a.open && a.open === b.open, sameClose: pair.close === a.close && a.close === b.close,
      sameDirection: [a, b].every(ref => Math.sign(ref.close - ref.open) === Math.sign(pair.close - pair.open)),
      otherOpenAgrees: a.open === b.open, otherCloseAgrees: a.close === b.close
    };
  });
  return {
    dates: dates.length, opens: rows.filter(r => r.sameOpen).length, closes: rows.filter(r => r.sameClose).length,
    directions: rows.filter(r => r.sameDirection).length, differences: rows.filter(r => !r.sameOpen || !r.sameClose || !r.sameDirection)
  };
}

async function initial(root: string, symbol: RangeFund, fill: boolean) {
  const parent = resolve(root, ".consensus/private-plover");
  const prior = symbol === "TLT";
  const start = prior ? "2026-10-30" : dates[0], end = prior ? "2026-11-20" : dates[6];
  const directory = resolve(parent, "daily-reconciliation");
  const file = prior ? resolve(parent, originalTlt + ".json") : resolve(directory, `${symbol}-${start}-${end}.json`);
  const saved = await readResearchReceipt<PloverCapture>(file);
  if (prior && (!saved || digest(saved) !== originalTlt)) throw Error("Changed November TLT summary");
  if (!saved && !fill) throw Error("Missing earlier Plover prices for " + symbol);
  if (!saved) await delay(1100);
  const capture = saved ?? await capturePlover(symbol, start, end);
  const rows = decodePlover(capture, symbol, start, end, now());
  if (rows.map(r => r.date).join() !== exchangeSessions(start, end).join()) throw Error("Incomplete earlier comparison");
  if (!saved) {
    await durableDirectory(directory, 0o700);
    const stat = await lstat(directory);
    if (!stat.isDirectory() || (stat.mode & 0o077)) throw Error("Private source folder required");
    await durableJSON(file, capture, true);
  }
  return { rows, pin: digest(capture), requested: !saved };
}

async function original(root: string) {
  const folder = resolve(root, REVIEW_FOLDER);
  const report = await readResearchReceipt<Record>(resolve(folder, "daily-comparison-v1.json"));
  const stamp = await readResearchReceipt<Stamp>(resolve(folder, "last-daily-replay.json"));
  if (!report || !stamp || stamp.sha256 !== originalComparison) throw Error("Missing original source comparison");
  privatePriceSummary(report, stamp, now());
  return report;
}

export async function prepareEarlierComparisons(root: string) {
  await original(root);
  const rows = [];
  for (const symbol of RANGE_FUNDS) {
    const block = await initial(root, symbol, true);
    rows.push({ symbol, requested: block.requested, accepted: block.rows.length, digest: block.pin });
  }
  return rows;
}

export async function compareFiveDownloads(root: string, files: { fund: RangeFund; prices: Pair[] }[]) {
  const approved = await original(root);
  if (files.map(r => r.fund).join() !== RANGE_FUNDS.join()) throw Error("Expected five funds");
  const results = [];
  for (const [i, fund] of RANGE_FUNDS.entries()) {
    const saved = approved.checks[i].evidence;
    const path = resolve(root, ".consensus/private-sentisense/review-2026-12-13", "chart-" + fund);
    const meta = await readResearchReceipt<ChartReceipt>(path + ".json");
    const stat = await lstat(path + ".bin");
    if (!meta || digest(meta) !== saved.chart || !stat.isFile() || (stat.mode & 0o077) || stat.size > 2_000_000)
      throw Error("Changed private chart");
    const chart = decodeChartReceipt(fund, meta, await readFile(path + ".bin"), dates, now());
    const early = await initial(root, fund, false);
    const summary = early.rows.filter(r => r.date >= dates[0] && r.date <= dates[6]);
    for (const [j, block] of [dates.slice(7, 14), dates.slice(14)].entries()) {
      const start = block[0], end = block.at(-1)!;
      const receipt = await readResearchReceipt<PloverCapture>(resolve(root, ".consensus/private-plover/daily-reconciliation", `${fund}-${start}-${end}.json`));
      if (!receipt || digest(receipt) !== saved.summary[j]) throw Error("Changed delayed summary");
      const rows = decodePlover(receipt, fund, start, end, now());
      for (const row of rows) {
        // Retained TLT overlaps seven dates. Require identical endpoints on every
        // repeated observation instead of selecting the most favourable capture.
        const prior = early.rows.find(old => old.date === row.date);
        if (prior && (prior.open !== row.open || prior.close !== row.close)) throw Error("TLT revisions need review");
        summary.push(row);
      }
    }
    const compared = fullPrecisionComparison(files[i].prices, chart, summary.map(r => ({ ...r, session: r.date })));
    results.push({ fund, ...compared, initialSha256: early.pin });
  }
  return { dates: dates.length, original: originalComparison, results, settlements: 0, training: false };
}
