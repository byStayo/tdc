import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import type { Signal, Snapshot } from "./types.ts";

export const FOREIGN_DURATION_ID = "bundesbank-long-government-yields";
export const FOREIGN_DURATION_URL = "https://www.bundesbank.de/en/statistics/money-and-capital-markets/interest-rates-and-yields/daily-term-structure-on-listed-federal-securities-651570";
export const FOREIGN_DURATION_TERMS = "https://www.bundesbank.de/en/homepage/user-information/terms-of-use-642972?index=6";
const day = 86_400_000;
type Session = NonNullable<ReturnType<typeof exchangeSession>>;
type Pair = { twenty: [number,number]; thirty: [number,number] };
type Stamp = { vintageAt: string; retrievedAt: string; sha256: string };
const full = (s: Session) => Date.parse(s.closeAt) - Date.parse(s.openAt) === 390 * 60_000;
const basisPoints = (v: number) => Math.round(v * 100);

function adjacent(date: string, direction: -1 | 1) {
  for (let i = 1; i <= 10; i++) {
    const d = new Date(Date.parse(date) + direction*i*day).toISOString().slice(0,10);
    if (!hasReviewedCalendar(d)) return null;
    const clock = exchangeSession(d);
    if (clock) return clock;
  }
  return null;
}

/** Both observations must match full consecutive US sessions. The packet
 * can first be acquired after the later close and expires at the next bell. */
export function foreignDurationWindow(at: string) {
  if (!rangeInstant(at)) return null;
  const today = newYorkDate(at);
  if (!hasReviewedCalendar(today)) return null;
  const clock = exchangeSession(today);
  const target = clock && at < clock.openAt ? clock : adjacent(today, 1);
  const prior = target && adjacent(target.session, -1);
  const before = prior && adjacent(prior.session, -1);
  if (!target || !prior || !before || ![before,prior,target].every(full) ||
      at <= prior.closeAt || at >= target.openAt) return null;
  return { from: before.session, through: prior.session, closedAt: prior.closeAt, openAt: target.openAt };
}

/** The Bank's estimates stay in percent. Only our separately identified
 * change is measured in basis points, using exact hundredths of a percent. */
export function foreignDurationSignal(pair: Pair, stamp: Stamp, cutoff: string): Signal {
  const window = foreignDurationWindow(cutoff);
  const { twenty, thirty } = pair;
  if (!window || !rangeInstant(stamp.retrievedAt) || !rangeInstant(stamp.vintageAt) ||
      stamp.retrievedAt <= window.closedAt || stamp.retrievedAt > cutoff ||
      stamp.vintageAt.slice(0,10) < window.through || stamp.vintageAt > stamp.retrievedAt ||
      typeof stamp.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(stamp.sha256) || /^0+$/.test(stamp.sha256) ||
      [twenty,thirty].some(values => !Array.isArray(values) || values.length !== 2 ||
        [values[0],values[1]].some(v => !Number.isFinite(v) || Math.abs(v) >= 100 || basisPoints(v)/100 !== v)))
    throw Error("Unverified German government yield window or units");
  const { from, through, openAt } = window;
  const mean = ((basisPoints(twenty[1]) - basisPoints(twenty[0])) +
    (basisPoints(thirty[1]) - basisPoints(thirty[0]))) / 2;
  const movement = mean === 0 ? "were unchanged on average" :
    (mean > 0 ? "rose" : "fell") + " by an average of " + Math.abs(mean) + (Math.abs(mean) === 1 ? " basis point" : " basis points");
  return {
    id: FOREIGN_DURATION_ID, family: "international", title: "Germany · Long-term government yields",
    shortLabel: "German long yields", status: "available", instruments: ["TLT"], directionalInstruments: [],
    scores: { daily: null, weekly: null, monthly: null }, unit: "bp",
    series: [{ date: through, value: mean }],
    metrics: [from,through].flatMap((date,i) => [
      { label: "20-year estimated yield", date, value: twenty[i], unit: "%" },
      { label: "30-year estimated yield", date, value: thirty[i], unit: "%" },
    ]),
    staleAfterDays: (Date.parse(openAt) - 1 - Date.parse(through)) / day,
    source: {
      name: "Deutsche Bundesbank", url: FOREIGN_DURATION_URL, frequency: "daily",
      observedAt: through, releasedAt: null, vintageAt: stamp.vintageAt,
      retrievedAt: stamp.retrievedAt, sha256: stamp.sha256,
      attribution: "Source: Deutsche Bundesbank statistics. The Daily Consensus calculated the average change.",
      usage: "The original data and metadata are retained unchanged. " + FOREIGN_DURATION_TERMS,
    },
    summary: "From " + from + " to " + through + ", Germany’s estimated 20- and 30-year yields " + movement + ".",
    methodology: "Use the Bundesbank’s annual-coupon yields derived from the term structure of listed German federal securities. Give each maturity half the weight. Both dates must match the two most recent full U.S. sessions.",
    limitation: "These estimates describe German government debt. TLT holds U.S. Treasuries, with different monetary policy, currency and trading hours.",
  };
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b))
    return false;
  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) &&
    same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function checked(signals: Signal[], cutoff: string) {
  const rows = signals.filter(s => s.id === FOREIGN_DURATION_ID || s.source.url === FOREIGN_DURATION_URL);
  if (!rows.length) return null;
  const [row] = rows, m = row.metrics;
  if (rows.length !== 1 || m.length !== 4) throw Error("Ambiguous German government yields");
  const expected = foreignDurationSignal({
    twenty: [m[0].value,m[2].value], thirty: [m[1].value,m[3].value],
  }, { vintageAt: row.source.vintageAt!, retrievedAt: row.source.retrievedAt, sha256: row.source.sha256! }, cutoff);
  if (!same(row, expected)) throw Error("German government yield record differs");
  return expected;
}

export function validateForeignDuration(signals: Signal[], cutoff: string) {
  checked(signals, cutoff);
}

export function replaceForeignDuration(snapshot: Snapshot, row: Signal | null): Snapshot {
  if (row && row.id !== FOREIGN_DURATION_ID) throw Error("Unexpected German yield replacement");
  const signals = snapshot.signals.filter(s => s.id !== FOREIGN_DURATION_ID);
  if (row) signals.push(row);
  validateForeignDuration(signals, snapshot.cutoff);
  return { ...snapshot, signals, sourcesAttempted: snapshot.sourcesAttempted + 1 };
}

export function foreignDurationInput(snapshot: Snapshot, priorSession: string, targetOpenAt: string) {
  try {
    const { signals, cutoff, issuedAt } = snapshot;
    const window = foreignDurationWindow(cutoff);
    if (!window || snapshot.origin !== "prospective" || snapshot.schemaVersion !== 1 ||
        !rangeInstant(issuedAt) || cutoff > issuedAt || issuedAt >= targetOpenAt ||
        priorSession !== window.through || targetOpenAt !== window.openAt ||
        new Set(signals.map(s => s.id)).size !== signals.length) return null;
    const row = checked(signals, cutoff);
    if (!row) return null;
    const change = row.series[0].value;
    const candidate: -1 | 0 | 1 = change < 0 ? 1 : change > 0 ? -1 : 0;
    return { sourceDate: priorSession, observedThrough: row.source.retrievedAt,
      anchor: row.id, inputs: [row.id], candidate };
  } catch {
    return null;
  }
}
