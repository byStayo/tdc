/** One locked test on prelaunch prices. Does not open the prospective ledger. */
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { durableJSON } from "../lib/publication-storage.ts";
import { extendedResearchSession, extendedResearchSessions } from "../lib/consensus/extended-research-calendar.ts";
import { isFullKibotSession } from "../lib/consensus/kibot.ts";
import { prelaunchPrices } from "../lib/consensus/prelaunch-domestic-prices.ts";
import { RANGE_FUNDS, type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { requireTxo as check } from "../lib/consensus/txo-turnover.ts";
import { folder, getReports, method, policy, sha, web } from "./txo-reports.ts";

const panelHash = "3f6e123ab0550590b2a6145a4bdacc29782d4b7bf8c4882ecc433d7ed6122501";
const path = fileURLToPath(import.meta.url);
type Bar = Awaited<ReturnType<typeof prelaunchPrices>>[number]["prices"][number];
type Point = Awaited<ReturnType<typeof getReports>>["rows"][number];
const controls = ["base", "coin", "prior"] as const;
const all = ["candidate", ...controls] as const;
const digest = (value: unknown) => sha(JSON.stringify(value));

export function estimateTxo(fund: RangeFund, sign: number, previous: Pick<Bar, "open" | "close">[]) {
  check(RANGE_FUNDS.includes(fund) && [-1, 0, 1].includes(sign) && previous.length === 60 &&
    previous.every(p => [p.open, p.close].every(x => x > 0 && Number.isFinite(x))), "estimator inputs");
  const last = previous.at(-1)!;
  const direction = fund === "TLT" ? -sign : sign;
  const base = (1 + previous.filter(day => day.close > day.open).length) / 62;
  const candidate = Math.max(0.01, Math.min(0.99, base + 0.05 * direction));
  return { direction, candidate, base, coin: 0.5, prior: 0.5 + 0.05 * Math.sign(last.close - last.open) };
}

const full = extendedResearchSessions("2022-01-03", "2026-11-02").filter(d => {
  const s = extendedResearchSession(d)!;
  return isFullKibotSession(s.openAt, s.closeAt);
});

function compare(fund: RangeFund, points: Point[], bars: Bar[]) {
  const byDay = new Map(bars.map(b => [b.session, b]));
  check(byDay.size === bars.length, "duplicate bars");
  const predictions = points.map(point => {
    const i = full.indexOf(point.target);
    check(i >= 60 && full[i - 1] === point.date && point.evidence < point.decision &&
      point.target <= "2026-10-30", "invalid target");
    const window = full.slice(i - 60, i + 1).map(d => {
      const bar = byDay.get(d), s = extendedResearchSession(d);
      check(bar && s && s.openAt === bar.openAt && s.closeAt === bar.closeAt &&
        [bar.open, bar.close].every(x => x > 0 && Number.isFinite(x)), "bar control");
      return bar;
    });
    const target = window.pop()!;
    check(window.at(-1)!.closeAt < point.decision && point.decision < target.openAt, "forecast clock");
    const forecast = estimateTxo(fund, point.sign, window);
    return { target: target.session, ...forecast, up: Number(target.close > target.open), tie: target.close === target.open };
  });
  return predictions;
}

type Forecasts = ReturnType<typeof compare>;
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
export function summarizeTxo(fund: RangeFund, predictions: Forecasts) {
  check(predictions.length > 0 && predictions.length <= 82 &&
    predictions.every((p, i) => (!i || p.target > predictions[i - 1].target) && [0, 1].includes(p.up) &&
      all.every(k => Number.isFinite(p[k]) && p[k] >= 0 && p[k] <= 1)), "prediction panel");
  const called = predictions.filter(p => p.direction);
  const correct = (key: typeof all[number]) => predictions.filter(p => Number(p[key] > 0.5) === p.up).length;
  const losses = (key: typeof all[number]) => predictions.map(p => (p[key] - p.up) ** 2);
  const candidate = losses("candidate");
  const against = controls.map(key => {
    const values = losses(key);
    return { key, correct: correct(key), brier: mean(values), difference: mean(values.map((m, i) => m - candidate[i])) };
  });
  return {
    fund, targets: predictions.length, ties: predictions.filter(p => p.tie).length,
    calls: called.length, direct: called.filter(p => Number(p.direction > 0) === p.up).length,
    correct: correct("candidate"), brier: mean(candidate), against, descriptive: against.every(v => v.difference > 0.01),
    predictionHash: digest(predictions)
  };
}

async function firstOrSame(name: string, content: unknown, write: boolean) {
  const file = join(folder, name + ".json"), saved = await readResearchReceipt<unknown>(file);
  if (saved === null && write) await durableJSON(file, content, true);
  else check(saved !== null && isDeepStrictEqual(saved, content), "missing or changed " + name);
}

async function main() {
  const args = process.argv.slice(2);
  check(args.length === 0 || args.length === 1 && ["--collect", "--seal"].includes(args[0]), "mode");
  const collect = args[0] === "--collect";
  const panel = await getReports(collect);
  check(panel.rows.length > 0 && panel.rows.length + panel.missed.length === 82 && digest(panel) === panelHash, "input pin");
  await firstOrSame("panel", panel, collect);
  if (collect) {
    console.log(JSON.stringify({ method, panelHash, observations: panel.rows.length, missed: panel.missed }));
    return;
  }
  const history = await prelaunchPrices(web);
  check(history.length === 5 && history.every((h, i) => h.fund === RANGE_FUNDS[i]), "all instruments");
  const predictions = history.map(h => compare(h.fund, panel.rows, h.prices));
  const results = predictions.map((p, i) => summarizeTxo(history[i].fund, p));
  const byDate = panel.rows.map(({ target }, i) => {
    const group = predictions.map(p => p[i]);
    check(group.every(p => p.target === target), "date alignment");
    return all.map(k => mean(group.map(p => (p[k] - p.up) ** 2)));
  });
  const losses = all.map((key, i) => ({ key, brier: mean(byDate.map(row => row[i])) }));
  const report = { method, policy, panelHash, prices: history.map(h => h.hash), dates: byDate.length,
    results, losses, asIssued: 0, promoted: false };
  await firstOrSame("result", report, args[0] === "--seal");
  console.log(JSON.stringify({ dates: report.dates, asIssued: 0, promoted: false,
    results: results.map(({ fund, calls, direct, correct, brier, descriptive, against }) =>
      ({ fund, calls, direct, correct, brier, descriptive, controls: against.map(c => c.correct) })), losses }));
}

if (process.argv[1] && resolve(process.argv[1]) === path) await main();
