import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { adjustETFPrices } from "./corporate-adjustment.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { closeFifth, observedMarketHistoryRange } from "./market-history-ranges.ts";
import { readClosingChart } from "./morning-tape-source.ts";
import type { ChartEvidence } from "./regular-chart-source.ts";
import { CHART_PREFIX } from "./regular-chart-labels.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import type { RegularComparison } from "./regular-comparison.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund, type SessionRange, type SessionRanges } from "./regular-session-range.ts";
import { TLT_MOMENTUM, tltMomentumSignal } from "./tlt-momentum.ts";
import type { Signal } from "./types.ts";

type Control = NonNullable<Awaited<ReturnType<typeof readClosingChart>>>;
type Prices = Pick<Control["full"], "open" | "high" | "low" | "close">;
const rounded = (x: number) => Number(x.toFixed(1)) || 0;
const change = (end: number, start: number) => rounded(100 * (end / start - 1));
const width = (p: Prices) => rounded(100 * (p.high - p.low) / p.open);
const digest = (p: object) => createHash("sha256").update(JSON.stringify(p)).digest("hex");
const method = "regular-26-intervals-v1";

// Descriptive context only. No price is exported, entered in an execution
// ledger or substituted for the auction/correction records used by settlement.
export function compareRegularSession(c: ChartEvidence, control: Control, cutoff: string) {
  const { signal, raw, cash, firstHour, verifiedAt } = c;
  const day = priorRegularDay(cutoff);
  const { full, firstHour: first, fund } = control;
  const last = raw.at(-1)!;
  if (signal.id !== CHART_PREFIX + fund || control.session !== day || raw.length !== 21 ||
    last.session !== day || signal.metrics[0].date !== day || !rangeInstant(verifiedAt) ||
    verifiedAt < signal.source.retrievedAt || verifiedAt > cutoff || !rangeInstant(control.retrievedAt) ||
    control.retrievedAt <= exchangeSession(day)!.closeAt || control.retrievedAt > cutoff ||
    !/^[a-f0-9]{64}$/.test(control.sha256) || last.open !== firstHour.open || first.open !== full.open)
    throw Error("Wrong completed chart, fund or session");
  for (const [a, b] of [[last, full], [firstHour, first]] as const) {
    if (a.close !== b.close || a.high !== b.high || a.low !== b.low)
      throw Error("The low, high or closing trade differs");
    if (Math.abs(b.open / a.open - 1) * 10_000 > 3 ||
      Math.sign(a.close - a.open) !== Math.sign(b.close - b.open))
      throw Error("The opening trade changes the comparison");
  }
  // Bind the two displayed open-dependent measures to both feeds.
  // Report any mismatch on the unused first-hour return separately.
  if (change(last.close, last.open) !== change(full.close, full.open) || width(firstHour) !== width(first))
    throw Error("The displayed regular move or opening range differs");
  const days = exchangeSessions(raw[0].session, day);
  if (days.length !== 21 || raw.some((r, i) => days[i] !== r.session) ||
    width(first) !== signal.metrics[0].value) throw Error("The independent chart is inconsistent");
  const payouts = cash.filter(a => a.session > days[0] && a.session <= day);
  const prices = adjustETFPrices(raw.map(b => ({
    ...exchangeSession(b.session)!, open: b.open, close: b.close
  })), payouts, []);
  const variance = prices.slice(1).reduce((sum, r, i) => sum + Math.log(r.close / prices[i].close) ** 2, 0) / 20;
  const values = [change(last.close, last.open),
  ...[1, 5, 20].map(n => change(last.close, prices[20 - n].close)), rounded(100 * Math.sqrt(variance))];
  if (values[3] !== signal.metrics[2].value || values[4] !== signal.metrics[3].value)
    throw Error("Cash-adjusted trend or volatility differs");
  return {
    firstHourMoveAgrees: change(firstHour.close, firstHour.open) === change(first.close, first.open),
    values, openDifferenceBps: Math.abs(full.open / last.open - 1) * 10_000,
    closeFifth: closeFifth(full.high, full.low, full.close),
    cashDates: payouts.map(p => p.session)
  };
}

export function tltMomentumFromProof(c: ChartEvidence, control: Control, range: SessionRange, cutoff: string) {
  if (control.fund !== "TLT" || range.session !== control.session || range.fund !== control.fund ||
    range.source === "firstrate" || !rangeInstant(range.verifiedAt) || range.verifiedAt > cutoff)
    throw Error("The TLT range must be independently checked");
  const { values, closeFifth: fifth } = compareRegularSession(c, control, cutoff);
  if (fifth !== range.closeFifth) throw Error("Different TLT closing-range position");
  const checkedAt = [c.verifiedAt, control.retrievedAt, range.verifiedAt].sort().at(-1)!;
  const sha256 = digest({
    method, session: control.session, chart: c.signal.source.sha256,
    check: control.sha256, delivered: control.retrievedAt, range: range.receiptSha256, checkedAt, values
  });
  return tltMomentumSignal(c.signal, values, checkedAt, sha256, cutoff);
}

export async function readTltMomentum(root: string, charts: ChartEvidence[], ranges: SessionRanges | undefined, cutoff: string) {
  const proof = charts.find(c => c.signal.id === CHART_PREFIX + "TLT");
  const range = ranges?.rows.find(r => r.fund === "TLT" && r.session === priorRegularDay(cutoff));
  if (!proof || !range) return null;
  const control = await readClosingChart(root, "TLT", cutoff);
  if (!control) return null;
  const original = await observedMarketHistoryRange(root, "TLT", control.session, cutoff);
  const { source, ...row } = range;
  if (source === "firstrate" || !isDeepStrictEqual(original, row)) throw Error("The original TLT range differs");
  return tltMomentumFromProof(proof, control, range, cutoff);
}

export async function verifyTltMomentum(root: string, signals: Signal[], charts: ChartEvidence[],
  ranges: SessionRanges | undefined, cutoff: string) {
  const rows = signals.filter(s => s.id === TLT_MOMENTUM);
  if (!rows.length) return;
  const actual = await readTltMomentum(root, charts, ranges, cutoff);
  if (!actual || !isDeepStrictEqual(rows, [actual])) throw Error("TLT momentum differs from original prices");
}

export function comparisonRow(c: ChartEvidence, control: Control, cutoff: string): RegularComparison {
  const { values, firstHourMoveAgrees } = compareRegularSession(c, control, cutoff);
  const [openToClose, oneSession, fiveSessions] = values;
  const { fund, session } = control;
  const latestInputAt = [c.verifiedAt, control.retrievedAt].sort().at(-1)!;
  const sha256 = digest({
    method, fund, session, control: control.sha256,
    delivered: control.retrievedAt, latestInputAt, chart: c.signal.source.sha256, firstHourMoveAgrees, values
  });
  return { fund, session, openToClose, oneSession, fiveSessions, firstHourMoveAgrees, latestInputAt, sha256 };
}

export async function readRegularComparisons(root: string, charts: ChartEvidence[], cutoff: string,
  warn: (fund: RangeFund) => void) {
  const rows: RegularComparison[] = [];
  for (const fund of RANGE_FUNDS) {
    const chart = charts.find(c => c.signal.id === CHART_PREFIX + fund);
    if (!chart) continue;
    try {
      const control = await readClosingChart(root, fund, cutoff);
      if (control) rows.push(comparisonRow(chart, control, cutoff));
    } catch { warn(fund); }
  }
  return rows;
}

export async function verifyRegularComparisons(root: string, charts: ChartEvidence[], cutoff: string,
  published?: RegularComparison[]) {
  if (!published) return;
  // Replaying selected sources must not allow unrelated missing controls to
  // discard valid observations or revive a later delivery before its cutoff.
  for (const row of published) {
    const chart = charts.find(c => c.signal.id === CHART_PREFIX + row.fund);
    const control = await readClosingChart(root, row.fund, cutoff);
    if (!chart || !control || !isDeepStrictEqual(row, comparisonRow(chart, control, cutoff)))
      throw Error("The published return differs from its original charts");
  }
}
