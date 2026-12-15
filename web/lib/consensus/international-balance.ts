import { exchangeSession } from "./exchange-calendar.ts";
import { adjacent } from "./daily-rule-window.ts";
import { FOREIGN_DURATION_ID, foreignDurationInput, foreignDurationWindow } from "./foreign-duration-point.ts";
import { INTERNATIONAL_FUNDS, INTERNATIONAL_ID, INTERNATIONAL_TREND, regionName } from "./international-identity.ts";
import { isPriorExchangeSession } from "./option-activity-clock.ts";
import { rangeInstant } from "./regular-session-range.ts";
import type { Signal, Snapshot } from "./types.ts";

// Browser and private replay use only the already verified issue. Source files
// and the full signal schema are checked by the publisher. No new model input.
const firstCutoff = "2026-12-15T21:35:00.000Z";
function eligible(s: Snapshot, entryAt?: string) {
  return s.origin === "prospective" && s.schemaVersion === 1 && s.cutoff >= firstCutoff &&
    rangeInstant(s.cutoff) && rangeInstant(s.issuedAt) && s.cutoff <= s.issuedAt &&
    (!entryAt || (rangeInstant(entryAt) && s.issuedAt < entryAt));
}

export function germanYieldBalance(s: Snapshot, entryAt?: string) {
  if (!eligible(s, entryAt)) return null;
  const w = foreignDurationWindow(s.cutoff);
  if (!w || (entryAt && entryAt !== w.openAt)) return null;
  const point = foreignDurationInput(s, w.through, w.openAt);
  return point?.anchor === FOREIGN_DURATION_ID ? point.candidate : null;
}

// An ETFIQ reading is a net indicator count. A Market History reading is
// one rounded US regular-session return. Never combine the two baskets.
export function regionalBalance(s: Snapshot, basket: Signal, entryAt?: string) {
  if (!eligible(s, entryAt) || s.signals.filter(r => r.id === INTERNATIONAL_ID ||
    r.id === INTERNATIONAL_TREND || r.id === "global-equities").length !== 1) return null;
  const { source, metrics, series } = basket;
  const trend = basket.id === INTERNATIONAL_TREND;
  const day = series[0]?.date;
  if (basket.family !== "international" || (!trend && basket.id !== INTERNATIONAL_ID) ||
      basket.status !== "available" || metrics.length !== INTERNATIONAL_FUNDS.length ||
      series.length !== 1 || !isPriorExchangeSession(day, s.cutoff) ||
      !isPriorExchangeSession(day, s.issuedAt) || (entryAt && !isPriorExchangeSession(day, entryAt))) return null;
  const close = exchangeSession(day)?.closeAt, next = adjacent(day,1);
  if (!close || !next || (entryAt && entryAt !== next.openAt) || !rangeInstant(source.retrievedAt) || source.observedAt !== close ||
      !/^[a-f0-9]{64}$/.test(source.sha256 ?? "") || /^0+$/.test(source.sha256 ?? "") ||
      source.retrievedAt < close || source.retrievedAt > s.cutoff ||
      !isPriorExchangeSession(day, source.retrievedAt) || s.issuedAt >= next.closeAt ||
      source.url !== (trend ? "https://etfiq.com/technical-analysis/" : "https://getmarkethistory.com/docs/bars/"))
    return null;
  for (const [i, m] of metrics.entries()) {
    if (m.label !== regionName[i] + " · " + INTERNATIONAL_FUNDS[i] || m.date !== day ||
        m.unit !== (trend ? "net readings" : "%") || !Number.isFinite(m.value) || Object.is(m.value,-0) ||
        (trend ? !Number.isSafeInteger(m.value) || Math.abs(m.value) > 17
          : m.value <= -100 || Number(m.value.toFixed(1)) !== m.value)) return null;
  }
  const regional = metrics.slice(1);
  const up = regional.filter(m => m.value > 0).length;
  const down = regional.filter(m => m.value < 0).length;
  if (series[0].value !== (trend ? up - down : metrics[0].value)) return null;
  return { trend, day, up, down, net: up - down };
}
