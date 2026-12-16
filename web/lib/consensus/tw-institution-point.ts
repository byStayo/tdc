import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { TAIWAN_DATA_AGENCY, TAIWAN_LICENSE_URL, TAIWAN_OPEN_DATA_NOTICE } from "./taiwan-attribution.ts";
import type { Instrument, Signal, Snapshot } from "./types.ts";

export const twEquityId = "taifex-us-index-institutional-flow";
export const twBondId = "tpex-us-treasury-dealer-flow";
export const twEquityUrl = "https://data.gov.tw/dataset/11596";
export const twBondUrl = "https://data.gov.tw/dataset/11856";
const contracts = ["SPY", "QQQ", "DIA"] as const;
const indices = ["S&P 500", "Nasdaq-100", "Dow Jones Industrial Average"];
const names = {
  [twEquityId]: "Futures market three major institutions - distinguishing various futures contracts - according to the date",
  [twBondId]: "Information on the trading details of over-the-counter stocks' three major institutional investors",
};
type Id = keyof typeof names;
type Stamp = { retrievedAt: string; sha256: string };
export type TwFutures = Record<typeof contracts[number], { long: number; short: number }>;
export type TwTreasury = { bought: number; sold: number };
type Input = { sourceDate: string; observedThrough: string; anchor: string; inputs: string[]; candidate: -1 | 0 | 1 };
const sign = (n: number): -1 | 0 | 1 => n > 0 ? 1 : n < 0 ? -1 : 0;
const count = (n: number) => Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0);
const format = (n: number) => n.toLocaleString("en-US");

/** Taiwan is UTC+8 year-round. From 18:00 Taipei until the New York
 * opening, Taipei, UTC and New York have the same calendar date. */
export function twInstitutionWindow(at: string) {
  if (!rangeInstant(at)) return null;
  const date = at.slice(0, 10), from = date + "T10:00:00.000Z";
  if (at < from || !hasReviewedCalendar(date)) return null;
  const session = exchangeSession(date);
  if (!session || at >= session.openAt || Date.parse(session.closeAt) - Date.parse(session.openAt) !== 390 * 60_000)
    return null;
  return { date, from, openAt: session.openAt };
}

function shared(id: Id, stamp: Stamp, cutoff: string) {
  const w = twInstitutionWindow(cutoff);
  if (!w || !rangeInstant(stamp.retrievedAt) || stamp.retrievedAt < w.from || stamp.retrievedAt > cutoff ||
      typeof stamp.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(stamp.sha256) || /^0+$/.test(stamp.sha256))
    throw Error("Invalid Taiwan institutional release window or digest");
  const equity = id === twEquityId;
  const name = equity ? "Taiwan Futures Exchange" : "Taipei Exchange";
  const number = equity ? "11596" : "11856";
  const source = {
    name, url: equity ? twEquityUrl : twBondUrl, frequency: "daily",
    observedAt: w.date, releasedAt: null, retrievedAt: stamp.retrievedAt, sha256: stamp.sha256,
    attribution: TAIWAN_DATA_AGENCY + " " + w.date.slice(0, 4) + " " + names[id] + " (" + name +
      ", dataset " + number + ", version not stated). " + TAIWAN_OPEN_DATA_NOTICE +
      " Open Government Data License 1.0: " + TAIWAN_LICENSE_URL + ".",
    usage: "The Daily Consensus verified the dated file and calculated " +
      (equity ? "net futures trades and the balance of three index directions." :
        "net share purchases after converting the Taiwan calendar date.") +
      " The exact publication time is unknown. The receipt records the first verified delivery.",
  };
  return {
    id, source, family: "institutions" as const, status: "available" as const,
    scores: { daily: null, weekly: null, monthly: null }, directionalInstruments: [],
    staleAfterDays: (Date.parse(w.openAt) - 1 - Date.parse(w.date)) / 86_400_000,
  };
}

export function twEquitySignal(totals: TwFutures, stamp: Stamp, cutoff: string): Signal {
  const base = shared(twEquityId, stamp, cutoff), date = base.source.observedAt;
  const metrics = contracts.flatMap((symbol, i) => {
    const { long, short } = totals[symbol];
    if (!count(long) || !count(short)) throw Error("Invalid TAIFEX trade count");
    return [long, short, long - short].map((value, j) => ({
      label: indices[i] + " · " + ["Long trades", "Short trades", "Net trades"][j],
      value, unit: "contracts", date,
    }));
  });
  const net = [metrics[2].value, metrics[5].value, metrics[8].value];
  const balance = net.reduce((n, value) => n + sign(value), 0);
  function flow(i: number, label: string) {
    const amount = Math.abs(net[i]);
    if (amount === 0) return "recorded no net change in " + label + " futures";
    return (net[i] > 0 ? "bought" : "sold") + " a net " + format(amount) + " " + label +
      (amount === 1 ? " futures contract" : " futures contracts");
  }
  return {
    ...base, instruments: ["MARKET", "SPY", "QQQ", "IWM", "DIA"],
    title: "Taiwan · Institutional trading in U.S. index futures", shortLabel: "Taiwan futures trades",
    metrics, unit: "indices", series: [{ date, value: balance }],
    summary: "In Taiwan, foreign and mainland Chinese institutions " + flow(0, "S&P 500") + ", " +
      flow(1, "Nasdaq-100") + " and " + flow(2, "Dow") + ".",
    methodology: "Subtract short trades from long trades in each Taiwan-listed futures contract. The category covers onshore and offshore foreign institutions and includes mainland Chinese institutions. The trading day includes the preceding overnight session. Each index contributes its direction once to the overall balance.",
    limitation: "These are trades on Taiwan’s futures exchange. The market and IWM comparisons use the three U.S. indices as broad context. The file reports no Russell 2000 positions or U.S. ETF trades.",
  };
}

export function twBondSignal(totals: TwTreasury, stamp: Stamp, cutoff: string): Signal {
  const base = shared(twBondId, stamp, cutoff), date = base.source.observedAt;
  const { bought, sold } = totals;
  if (!count(bought) || !count(sold)) throw Error("Invalid TPEx dealer share count");
  const net = bought - sold;
  const movement = net === 0 ? "bought and sold equal numbers of shares" :
    (net > 0 ? "bought a net " : "sold a net ") + format(Math.abs(net)) + " shares";
  return {
    ...base, instruments: ["TLT"], title: "Taiwan · Dealer trades in a long-term U.S. Treasury ETF",
    shortLabel: "Taiwan dealer trades", unit: "shares", series: [{ date, value: net }],
    metrics: [bought, sold, net].map((value, i) => ({
      label: "00679B · " + ["Proprietary purchases", "Proprietary sales", "Net proprietary purchases"][i],
      value, unit: "shares", date,
    })),
    summary: "Taiwanese securities dealers " + movement + " of Yuanta’s 20+ year U.S. Treasury ETF for their own accounts.",
    methodology: "Subtract proprietary sales from purchases of Taipei Exchange fund 00679B. Exclude the separately reported dealer hedges. Counts are in individual shares.",
    limitation: "Yuanta 00679B and TLT both track the ICE US Treasury 20+ Year Bond Index. These trades took place in a separate Taiwan-listed fund with different currency and trading hours.",
  };
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b) ||
      (Array.isArray(a) && Array.isArray(b) && a.length !== b.length)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) &&
    same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function checked(signals: Signal[], id: Id, cutoff: string) {
  const equity = id === twEquityId, url = equity ? twEquityUrl : twBondUrl;
  const rows = signals.filter(s => s.id === id || s.source.url === url);
  if (!rows.length) return null;
  const [row] = rows, m = row.metrics;
  if (rows.length !== 1 || row.id !== id || m.length !== (equity ? 9 : 3))
    throw Error("Ambiguous Taiwan institutional observations");
  const stamp = { retrievedAt: row.source.retrievedAt, sha256: row.source.sha256! };
  const lots = (i: number) => ({ long: m[i].value, short: m[i + 1].value });
  const expected = equity ? twEquitySignal({ SPY: lots(0), QQQ: lots(3), DIA: lots(6) }, stamp, cutoff)
    : twBondSignal({ bought: m[0].value, sold: m[1].value }, stamp, cutoff);
  if (!same(row, expected)) throw Error("Taiwan institutional totals, scope or source differ");
  return expected;
}

export function validateTwInstitutions(signals: Signal[], cutoff: string) {
  checked(signals, twEquityId, cutoff);
  checked(signals, twBondId, cutoff);
}

export function replaceTwInstitutions(snapshot: Snapshot, rows: Signal[]): Snapshot {
  const known = (s: Signal) => s.id === twEquityId || s.id === twBondId;
  if (!rows.every(known)) throw Error("Unexpected Taiwan institutional replacement");
  const signals = [...snapshot.signals.filter(s => !known(s)), ...rows];
  validateTwInstitutions(signals, snapshot.cutoff);
  return { ...snapshot, signals, sourcesAttempted: snapshot.sourcesAttempted + 2 };
}

export function twInstitutionInput(snapshot: Snapshot, scope: Instrument, targetOpenAt: string): Input | null {
  try {
    const { cutoff, issuedAt, signals } = snapshot, w = twInstitutionWindow(cutoff);
    if (snapshot.schemaVersion !== 1 || snapshot.origin !== "prospective" || !w ||
        w.openAt !== targetOpenAt || !rangeInstant(issuedAt) || issuedAt < cutoff || issuedAt >= targetOpenAt ||
        new Set(signals.map(s => s.id)).size !== signals.length) return null;
    const row = checked(signals, scope === "TLT" ? twBondId : twEquityId, cutoff);
    if (!row || !row.instruments.includes(scope)) return null;
    const index = contracts.findIndex(fund => fund === scope);
    const net = index === -1 ? row.series[0].value : row.metrics[3 * index + 2].value;
    return { sourceDate: w.date, observedThrough: row.source.retrievedAt,
      anchor: row.id, inputs: [row.id], candidate: sign(net) };
  } catch { return null; }
}
