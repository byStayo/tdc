import { outcomeWindowSessions, SESSION_HORIZONS, type PriceEvidence } from "./evaluation.ts";
import { availableExchangeSessions, EXCHANGE_CALENDAR, exchangeSession, REVIEWED_EXCHANGE_THROUGH } from "./exchange-calendar.ts";
import { HORIZONS, INSTRUMENTS, type Horizon, type Instrument } from "./types.ts";

type Fund = Exclude<Instrument, "MARKET">;
type Counts = Record<Horizon, number>;
type Missing = { session: string; affected: number };
export type PriceGap = { instrument: Fund; due: Counts; windowReview: number; missing: Missing[] };
const funds = INSTRUMENTS.filter(f => f !== "MARKET");
const count = (c: Counts) => c.daily + c.weekly + c.monthly;

/** Count each overdue forecast once. A session is missing only if no permitted
 * source for that target has it. Two partial sources cannot settle a window.
 * Neither prices nor provider identities are retained in the summary. */
export type PendingPriceWindow = {
  issuedAt: string; instrument: Fund; horizon: Horizon; sources: readonly PriceEvidence[];
};
export function summarizePriceGaps(targets: PendingPriceWindow[], asOf: string): PriceGap[] {
  const dates = availableExchangeSessions(EXCHANGE_CALENDAR.from, REVIEWED_EXCHANGE_THROUGH);
  const byFund = new Map(funds.map(f => [f, { due: { daily:0, weekly:0, monthly:0 }, review:0, days:new Map<string, number>() }]));
  const sessions = new WeakMap<PriceEvidence, Set<string>>();
  for (const {issuedAt, instrument, horizon, sources} of targets) {
    const window = outcomeWindowSessions(issuedAt, horizon, dates);
    const exit = window.at(-1);
    if (!exit || exchangeSession(exit)!.closeAt > asOf) continue;
    const group = byFund.get(instrument)!;
    group.due[horizon]++;
    const sets = sources.filter(s => s.instrument === instrument).map(s => {
      if (!sessions.has(s)) sessions.set(s, new Set(s.sessions.map(r => r.session)));
      return sessions.get(s)!;
    });
    const missing = window.filter(day => !sets.some(rows => rows.has(day)));
    if (!missing.length) group.review++;
    for (const day of missing) group.days.set(day, (group.days.get(day) ?? 0) + 1);
  }
  return Array.from(byFund, ([instrument, {due, review, days}]) => ({
    instrument, due: {...due}, windowReview: review,
    missing: Array.from(days, ([session, affected]) => ({session, affected})).sort((a,b) => a.session.localeCompare(b.session)),
  }));
}

/** Fail closed at build time if the aggregate diverges from the independent
 * archive audit. Whitelist public fields and reject any extra data. */
export function checkedPriceGaps(input: PriceGap[] | undefined, byFund: Record<string, Counts>, asOf: string) {
  if (input === undefined) return null; // Earlier reports predate the diagnostic.
  const keys = (value: object, expected: string) => Object.keys(value).sort().join() === expected;
  if (!Array.isArray(input) || input.length !== funds.length) throw Error("Incomplete price gap report");
  const rows = input.map((r, i) => {
    if (!keys(r,"due,instrument,missing,windowReview") || r.instrument !== funds[i] ||
        !keys(r.due,"daily,monthly,weekly") || !Array.isArray(r.missing) ||
        HORIZONS.some(h => !Number.isSafeInteger(r.due[h]) || r.due[h] < 0 || r.due[h] !== byFund[r.instrument][h]) ||
        !Number.isSafeInteger(r.windowReview) || r.windowReview < 0 || r.windowReview > count(r.due))
      throw Error("Price gap counts differ from verified targets");
    const blocked = count(r.due) - r.windowReview;
    const missing = r.missing.map((m, j) => {
      const clock = exchangeSession(m.session);
      if (!keys(m, "affected,session") || !clock || clock.closeAt > asOf ||
          j > 0 && m.session <= r.missing[j-1].session || !Number.isSafeInteger(m.affected) || m.affected < 1 || m.affected > blocked)
        throw Error("Invalid missing price session");
      return { session:m.session, affected:m.affected };
    });
    const sum = missing.reduce((n, m) => n + m.affected, 0);
    if (sum < blocked || sum > HORIZONS.reduce((n, h) => n + r.due[h] * SESSION_HORIZONS[h], 0))
      throw Error("Missing session totals differ from the overdue windows");
    return { instrument:r.instrument, due:count(r.due), windowReview:r.windowReview, missing };
  });
  return { rows, records: rows.reduce((n,r) => n + r.missing.length,0),
    awaitingReview: rows.reduce((n,r) => n + r.windowReview,0) };
}
