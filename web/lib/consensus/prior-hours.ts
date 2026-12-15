import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { exchangeSession } from "./exchange-calendar.ts";
import { morningWindow } from "./morning-tape.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import type { Signal } from "./types.ts";

import { HOUR_PREFIX, HOUR_SOURCE } from "./prior-hour-labels.ts";
export { HOUR_PREFIX, HOUR_SOURCE };

export type HourCounts = {
  fund: RangeFund; session: string; retrievedAt: string; sha256: string;
  before: number | null; first: number; last: number;
};

export function priorHourWindow(at: string) {
  const w = morningWindow(at);
  if (!w || at >= w.opensAt) return null;
  const session = priorRegularDay(at);
  const { openAt, closeAt } = exchangeSession(session)!;
  if (Date.parse(closeAt) - Date.parse(openAt) !== 390 * 60_000) return null;
  return { session, openAt, closeAt, expires: w.opensAt, earliest: w.earliest };
}

const owns = (s: Signal) => s.id.startsWith(HOUR_PREFIX) || s.source.url === HOUR_SOURCE;
const unit = "rising intervals";
const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

export function priorHourSignals(rows: HourCounts[], cutoff: string, issuedAt = cutoff): Signal[] {
  if (!rows.length) return [];
  const w = priorHourWindow(cutoff);
  if (!w || !rangeInstant(issuedAt) || issuedAt < cutoff || issuedAt >= w.expires ||
      new Set(rows.map(r => r.fund)).size !== rows.length)
    throw Error("Prior-hour comparison needs a single pre-open issue");
  for (const r of rows) {
    if (!RANGE_FUNDS.includes(r.fund) || r.session !== w.session || !rangeInstant(r.retrievedAt) ||
        r.retrievedAt > cutoff || Date.parse(r.retrievedAt) < Date.parse(w.closeAt) + 20 * 60_000 ||
        !/^[a-f0-9]{64}$/.test(r.sha256) ||
        ![r.first, r.last, ...(r.before === null ? [] : [r.before])].every(n =>
          Number.isSafeInteger(n) && n >= 0 && n <= 4 && !Object.is(n, -0)))
      throw Error("Invalid prior-hour counts or source");
  }
  const ordered = RANGE_FUNDS.flatMap(fund => rows.filter(row => row.fund === fund));
  const signals: Signal[] = [];
  for (const early of [true, false]) {
    const funds = ordered.filter(r => !early || r.before !== null);
    const equities = funds.filter(r => r.fund !== "TLT");
    const groups = funds.map(r => [r]);
    if (equities.length === 4) groups.push(equities);
    for (const group of groups) {
      const market = group.length > 1, instrument = market ? "MARKET" : group[0].fund;
      const total = group.length * 4;
      const sum = (key: "before" | "first" | "last") => group.reduce((n, r) => n + r[key]!, 0);
      const observedAt = early ? new Date(Date.parse(w.openAt) - 1).toISOString() : w.closeAt;
      const label = early ? "Last hour before the open" : "First and last regular hours";
      const labels = early ? ["Before the open"] : ["First regular hour", "Last regular hour"];
      const values = early ? [sum("before")] : [sum("first"), sum("last")];
      const title = (market ? "Four equity funds" : instrument) + " · " + label;
      const summary = early
        ? `${values[0]} of ${total} intervals rose from 8:30 to 9:30 a.m. ET.`
        : `${values[0]} of ${total} intervals rose in the first hour and ${values[1]} of ${total} in the last hour.`;
      signals.push({
        id: HOUR_PREFIX + (early ? "before-" : "regular-") + instrument,
        family: early ? "premarket" : "technicals", title, shortLabel: label, instruments: [instrument],
        directionalInstruments: [], scores: { daily: null, weekly: null, monthly: null }, status: "available",
        staleAfterDays: (Date.parse(w.expires) - Date.parse(observedAt) - 1) / 86_400_000,
        unit, summary: w.session + " · " + summary,
        methodology: "Count each complete 15-minute interval that closed above its own open. " +
          (market ? "Sum four intervals each for SPY, QQQ, IWM and DIA." : "Each hour requires all four intervals."),
        limitation: "A count gives no weight to move size. It describes the preceding session and has no forecast weight.",
        series: [{ date: w.session, value: values.at(-1)! }],
        metrics: values.map((value, i) => ({ label: labels[i], date: w.session, value, unit })),
        source: {
          name: "SentiSense · Five-day charts", url: HOUR_SOURCE, observedAt, releasedAt: null,
          retrievedAt: group.map(r => r.retrievedAt).sort().at(-1)!,
          sha256: market ? hash(group.map(r => [r.fund, r.sha256])) : group[0].sha256,
          frequency: "Previous full trading session",
          attribution: "The Daily Consensus calculations from SentiSense split-adjusted charts.",
          usage: "Publish interval counts only. Original bars stay private.",
        },
      });
    }
  }
  return signals;
}

export function validatePriorHours(signals: Signal[], cutoff: string, issuedAt = cutoff) {
  const selected = signals.filter(owns);
  if (!selected.length) return;
  const rows = RANGE_FUNDS.flatMap(fund => {
    const early = selected.find(s => s.id === HOUR_PREFIX + "before-" + fund);
    const regular = selected.find(s => s.id === HOUR_PREFIX + "regular-" + fund);
    if (!regular) return [];
    return [{ fund, session: regular.metrics[0]?.date, sha256: regular.source.sha256!,
      retrievedAt: regular.source.retrievedAt, before: early ? early.metrics[0]?.value : null,
      first: regular.metrics[0]?.value, last: regular.metrics[1]?.value }];
  });
  if (!isDeepStrictEqual(selected, priorHourSignals(rows, cutoff, issuedAt)))
    throw Error("Incorrect prior-hour signal, aggregate or source");
}

export function replacePriorHours(signals: Signal[], rows: HourCounts[], cutoff: string) {
  const next = priorHourSignals(rows, cutoff);
  if (!next.length && !signals.some(owns)) return signals;
  return [...signals.filter(s => !owns(s)), ...next];
}
