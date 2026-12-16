import { availableExchangeSessions, EXCHANGE_CALENDAR, exchangeSession, REVIEWED_EXCHANGE_THROUGH } from "./exchange-calendar.ts";
import { outcomeWindowSessions } from "./evaluation.ts";
import { isFullKibotSession } from "./kibot.ts";
import type { PerformanceReport } from "./performance-types.ts";
import { priceDependencies, checkedPriceGaps } from "./price-gaps.ts";
import { prioritizePrices } from "./price-priority.ts";
import { recordKey } from "./price-selection.ts";
import { HORIZONS, INSTRUMENTS, type HistoryEntry, type Horizon, type Instrument } from "./types.ts";

type Window = {
  symbol: Exclude<Instrument, "MARKET">; horizon: Horizon;
  from: string; through: string; editions: number;
  // null = market closed since evaluation, [] = whole-window review outstanding.
  missing: string[] | null;
};
type Counts = Record<Horizon, number>;
type Report = Pick<PerformanceReport, "generatedAt" | "pending" | "priceGaps">;

// Only for a verified inventory. Never use prices, outcome directions or issue
// calls to select work. Later closes must stay outside the last evaluation.
export function reviewPriceWindows(history: HistoryEntry[], report: Report, asOf: string, due: number) {
  if (!report.priceGaps || !report.pending) return null;
  const calendar = availableExchangeSessions(EXCHANGE_CALENDAR.from, REVIEWED_EXCHANGE_THROUGH);
  const times = new Map(history.map(row => [row.id, row.issuedAt]));
  const counts: Record<string, Counts> = Object.fromEntries(
    INSTRUMENTS.filter(x => x !== "MARKET").map(x => [x, { daily: 0, weekly: 0, monthly: 0 }]));
  const periods = new Map<string, Window>();
  let since = 0;
  for (const row of report.pending) {
    const issuedAt = times.get(row.snapshotId);
    const horizon = HORIZONS.find(h => h === row.horizon);
    const symbol = INSTRUMENTS.find(s => s === row.instrument);
    if (!issuedAt || !horizon || !symbol || symbol === "MARKET") throw Error("Unknown price window");
    const dates = outcomeWindowSessions(issuedAt, horizon, calendar);
    const through = dates.at(-1);
    if (!through) continue;
    const close = exchangeSession(through)!.closeAt;
    if (close > asOf) continue;
    const newer = close > report.generatedAt;
    if (newer) since++;
    else counts[symbol][horizon]++;
    const key = [symbol, horizon, dates[0], through].join("/");
    const period: Window = periods.get(key) ?? { symbol, horizon, from: dates[0], through, editions: 0, missing: null };
    period.editions++;
    if (!newer && !period.missing)
      period.missing = report.priceGaps.find(g => g.instrument === symbol)!.missing.filter(d => dates.includes(d.session)).map(d => d.session);
    periods.set(key, period);
  }
  const checked = checkedPriceGaps(report.priceGaps, counts, report.generatedAt)!;
  const dependencies = priceDependencies(checked, report.pending, history, report.generatedAt);
  // Varying provider eligibility makes precise attribution impossible.
  if (!dependencies && checked.records) return null;
  const windows = [...periods.values()].sort((a, b) => b.through.localeCompare(a.through) ||
    a.symbol.localeCompare(b.symbol) || a.from.localeCompare(b.from));
  const reviewed = windows.reduce((n, p) => n + (p.missing?.length === 0 ? p.editions : 0), 0);
  const dependent = (dependencies ?? []).reduce((n, g) => n + g.forecasts, 0);
  if (windows.reduce((n, p) => n + p.editions, 0) !== due || dependent + reviewed + since !== due ||
      checked.awaitingReview !== reviewed) throw Error("The price plan differs from the settlement queue");
  const shortened = new Set<string>();
  for (const row of checked.rows) for (const { session } of row.missing) {
    const day = exchangeSession(session)!;
    if (!isFullKibotSession(day.openAt, day.closeAt)) shortened.add(recordKey(row.instrument, session));
  }
  return { windows, since, reviewed, dependent, records: checked.records,
    best: prioritizePrices(dependencies ?? []),
    regular: shortened.size ? prioritizePrices(dependencies ?? [], shortened) : null };
}
export type PriceWindowReview = ReturnType<typeof reviewPriceWindows>;
