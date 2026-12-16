import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { missingSignals } from "./registry.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

export const TAPE_PREFIX = "morning-tape-";
export const TAPE_URL = "https://sentisense.ai/docs/api/stocks/#get-chart";
const missingId = "premarket-bars";
const minute = 60_000;
const base = (at: string) => missingSignals(at).find(s => s.id === missingId)!;
const iso = (ms: number) => new Date(ms).toISOString();
const eastern = (minutes: number) => Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0");
const signed = (value: number) => (value > 0 ? "+" : value < 0 ? "−" : "") + Math.abs(value).toFixed(1) + "%";
const pct = (n: number) => Number.isFinite(n) && n > -100 && n < 100 && Number(n.toFixed(1)) === n && !Object.is(n, -0);

export function morningWindow(at: string) {
  if (!rangeInstant(at)) throw Error("Invalid premarket clock");
  const session = newYorkDate(at);
  const clock = hasReviewedCalendar(session) && exchangeSession(session);
  if (!clock) return null;
  // Fixed local times. Even a shortened session opens at 09:30.
  const bell = Date.parse(clock.openAt);
  return {
    session, start: bell - 330 * minute, end: bell - 150 * minute,
    observedAt: iso(bell - 150 * minute - 1), opensAt: clock.openAt,
    earliest: iso(bell - 130 * minute)
  }; // 07:20 allows for the provider delay.
}

function source(at: string, retrievedAt: string, sha256: string) {
  const w = morningWindow(at);
  if (!w || !rangeInstant(retrievedAt) || retrievedAt < w.earliest || retrievedAt > at ||
    at >= w.opensAt || !/^[a-f0-9]{64}$/.test(sha256)) throw Error("Unverified or expired premarket tape");
  return {
    family: "premarket" as const, directionalInstruments: [], status: "available" as const,
    staleAfterDays: 150 / 1440, unit: "%", scores: { daily: null, weekly: null, monthly: null },
    source: {
      name: "SentiSense · Intraday charts", url: TAPE_URL, observedAt: w.observedAt, retrievedAt, releasedAt: null,
      sha256, frequency: "4–7 a.m. New York on trading days",
      attribution: "The Daily Consensus calculations from SentiSense charts and Market History consolidated prior closes.",
      usage: "Derived measures only. Prices, reported volumes and original charts stay private.",
    },
  };
}

export function tapeFund(fund: RangeFund, values: number[], retrievedAt: string, sha256: string, at: string): Signal {
  const common = source(at, retrievedAt, sha256), date = newYorkDate(at);
  const [gap, move, width, share, first, last, active] = values;
  if (!RANGE_FUNDS.includes(fund) || values.length !== 7 || ![gap, move, width].every(pct) ||
    width < 0 || width < Math.abs(move) || ![share, first, last, active].every(Number.isSafeInteger) ||
    share < 0 || share > 100 || first < 240 || first > 250 || first % 5 || last < 405 || last > 415 || last % 5 ||
    active < 8 || active > 1 + (last - first) / 5) throw Error("Invalid early trading measures");
  const labels = ["Gap from prior close", "First to last trade", "Range relative to first trade", "Volume in the last hour",
    "First five-minute interval", "Last five-minute interval", "Active intervals out of 36"];
  return {
    ...common, id: TAPE_PREFIX + fund, instruments: [fund], title: fund + " · Trading before 7 a.m.", shortLabel: "Early trading",
    summary: `${fund} started ${signed(gap)} from the previous close and moved ${signed(move)} during the sample. ${share}% of reported volume came from 6 to 7 a.m. ET.`,
    series: [{ date, value: move }],
    metrics: values.map((value, i) => ({ label: labels[i], unit: i < 4 ? "%" : i === 6 ? "intervals" : "minutes after midnight ET", value, date })),
    methodology: `Compare the first reported trade with the previous regular close. Divide the move and the high-to-low range by that first trade. Compare reported volume in the final hour with all three hours. The first and last five-minute intervals started at ${eastern(first)} and ${eastern(last)} a.m. ET. ${active} of 36 intervals had trades.`,
    limitation: "Delayed five-minute bars, checked against fifteen-minute bars from the same provider. The previous close must match Market History. No fills for quiet intervals. Distributions can affect the gap. Volume is specific to this feed. The sample ends at 7 a.m., before the opening auction.",
  };
}

function breadth(funds: Signal[], at: string): Signal | null {
  const stocks = RANGE_FUNDS.slice(0, 4).map(fund => funds.find(s => s.id === TAPE_PREFIX + fund));
  if (!stocks.every((s): s is Signal => !!s)) return null;
  const date = newYorkDate(at);
  const up = (i: number) => stocks.filter(s => s.metrics[i].value > 0).length;
  const down = (i: number) => stocks.filter(s => s.metrics[i].value < 0).length;
  const late = stocks.filter(s => s.metrics[3].value > 50).length;
  const sha256 = createHash("sha256").update(JSON.stringify(stocks.map(s => s.source.sha256))).digest("hex");
  const retrievedAt = stocks.map(s => s.source.retrievedAt).sort().at(-1)!;
  const values = [up(0), down(0), up(1), down(1), late];
  const labels = ["Started higher", "Started lower", "Rose in early trading", "Fell in early trading", "Most volume after 6 a.m."];
  return {
    ...source(at, retrievedAt, sha256), id: TAPE_PREFIX + "MARKET", instruments: ["MARKET"], title: "Equity ETFs before 7 a.m.",
    shortLabel: "Early trading", unit: "ETFs", series: [{ date, value: up(1) - down(1) }],
    summary: `From 4 to 7 a.m. ET, ${up(1)} of four equity ETFs rose, ${down(1)} fell and ${4 - up(1) - down(1)} were flat at displayed precision.`,
    metrics: values.map((value, i) => ({ label: labels[i], value, date, unit: "ETFs" })),
    methodology: "Count SPY, QQQ, IWM and DIA once each. Compare the first trade with the previous regular close and the last trade with the first. Use the four displayed percentage changes and final-hour volume shares. The series subtracts declines from advances.",
    limitation: "Quiet intervals can leave different first and last trade times. The sample excludes trading after 7 a.m. and the opening auction. It contains no Treasury funds.",
  };
}

// The current session and the previous session have different clocks.
// Only a verified current fund or the full four-fund equity group fills its own slot.
function rows(funds: Signal[], at: string) {
  const market = breadth(funds, at);
  const readings = market ? [market, ...funds] : funds;
  const gap = base(at);
  gap.instruments = gap.instruments.filter(i => !readings.some(s => s.instruments.includes(i)));
  return gap.instruments.length ? [...readings, gap] : readings;
}
const owns = (s: Signal) => s.id === missingId || s.id.startsWith(TAPE_PREFIX);
export function replaceMorningTape(signals: Signal[], funds: Signal[], at: string) {
  const pos = signals.findIndex(owns), rest = signals.filter(s => !owns(s));
  rest.splice(pos < 0 ? rest.length : pos, 0, ...rows(funds, at));
  validateMorningTape(rest, at);
  return rest;
}

export function validateMorningTape(signals: Signal[], cutoff: string, issuedAt = cutoff) {
  const selected = signals.filter(owns);
  if (!selected.some(s => s.id.startsWith(TAPE_PREFIX)) && !signals.some(s => s.source.url === TAPE_URL)) return;
  const w = morningWindow(cutoff);
  if (!w || !rangeInstant(issuedAt) || issuedAt < cutoff || issuedAt >= w.opensAt ||
    signals.some(s => s.source.url === TAPE_URL && !s.id.startsWith(TAPE_PREFIX)))
    throw Error("Morning trading is only available before the opening bell");
  const funds = RANGE_FUNDS.flatMap(fund => {
    const reading = selected.find(s => s.id === TAPE_PREFIX + fund);
    return reading ? [tapeFund(fund, reading.metrics.map(m => m.value), reading.source.retrievedAt, reading.source.sha256!, cutoff)] : [];
  });
  if (!funds.length || !isDeepStrictEqual(selected, rows(funds, cutoff))) throw Error("Inconsistent early trading panel");
}
