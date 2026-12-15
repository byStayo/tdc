import { isDeepStrictEqual } from "node:util";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { TAIWAN_DATA_AGENCY, TAIWAN_LICENSE_URL, TAIWAN_OPEN_DATA_NOTICE } from "./taiwan-attribution.ts";
import { nextPremarketOpen } from "./tlt-premarket-signal.ts";
import type { Signal, Snapshot } from "./types.ts";

export const marginListings = {
  SPY: { market: "twse", code: "00646", local: "元大S&P500", manager: "Yuanta", index: "S&P 500" },
  QQQ: { market: "twse", code: "00662", local: "富邦NASDAQ", manager: "Fubon", index: "Nasdaq-100" },
  DIA: { market: "twse", code: "00668", local: "國泰美國道瓊", manager: "Cathay", index: "Dow Jones Industrial Average" },
  TLT: { market: "tpex", code: "00679B", local: "元大美債20年", manager: "Yuanta", index: "ICE US Treasury 20+ Year Bond Index" },
} as const;
export type MarginSymbol = keyof typeof marginListings;
export const marginMarkets = ["twse", "tpex"] as const;
export type MarginMarket = typeof marginMarkets[number];
export type MarginBalance = { previous: number; current: number };
export function marginSymbols(market: MarginMarket) {
  return (Object.keys(marginListings) as MarginSymbol[]).filter(s => marginListings[s].market === market);
}
const catalog = {
  twse: { number: "11680", name: "Taiwan Stock Exchange",
    title: "Securities financing and securities lending and available margin short selling Securities financing and securities lending balance" },
  tpex: { number: "11387", name: "Taipei Exchange",
    title: "The balance of stock financing and securities lending on the OTC stock market" },
};
const prefix = "taiwan-margin-";
const id = (symbol: MarginSymbol) => prefix + marginListings[symbol].code.toLowerCase();
const url = (market: MarginMarket) => "https://data.gov.tw/dataset/" + catalog[market].number;
export const isTwMargin = (s: Signal) => s.id.startsWith(prefix) || marginMarkets.some(m => s.source.url === url(m));
const day = 86_400_000;

// First delivery wins. An earlier report cannot be re-issued for a second
// opening. On a Taiwan holiday there may be no eligible observation.
export function marginWindow(at: string) {
  if (!rangeInstant(at)) return null;
  const date = at.slice(0, 10);
  if (!hasReviewedCalendar(date)) return null;
  const today = exchangeSession(date);
  if (today && at >= today.openAt && at < today.closeAt) return null;
  for (let i = 0; i <= 7; i++) {
    const prior = new Date(Date.parse(date) - i * day).toISOString().slice(0, 10);
    if (!hasReviewedCalendar(prior)) return null;
    const previous = exchangeSession(prior);
    if (!previous || at < previous.closeAt) continue;
    const openAt = nextPremarketOpen(prior);
    if (at >= openAt) return null;
    const allowed = [prior];
    // Only a report from the target morning or the previous U.S. session.
    if (at >= openAt.slice(0, 10) + "T06:00:00.000Z") allowed.unshift(openAt.slice(0, 10));
    return { from: previous.closeAt, openAt, allowed };
  }
  return null;
}

type Stamp = { date: string; retrievedAt: string; sha256: string };
export function marginSignal(symbol: MarginSymbol, balance: MarginBalance, stamp: Stamp, cutoff: string): Signal {
  const listing = marginListings[symbol], { date, retrievedAt, sha256 } = stamp;
  const w = marginWindow(cutoff);
  if (!w || !w.allowed.includes(date) || !rangeInstant(retrievedAt) || retrievedAt < w.from ||
      retrievedAt < date + "T06:00:00.000Z" || retrievedAt > cutoff ||
      typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256) || /^0+$/.test(sha256))
    throw Error("Invalid margin report date, delivery or digest");
  const { previous, current } = balance;
  if (![previous, current].every(x => Number.isSafeInteger(x) && x > 0 && x <= 999_999_999_999))
    throw Error("Expected two positive reported margin balances");
  const difference = current - previous;
  const pct = Number((100 * difference / previous).toFixed(4)) || 0;
  if (difference !== 0 && pct === 0) throw Error("Margin change below report precision");
  const change = difference === 0 ? "was unchanged" :
    (difference < 0 ? "fell " : "rose ") + Math.abs(pct).toLocaleString("en-US", { maximumFractionDigits: 4 }) + "%";
  const { number, name, title } = catalog[listing.market];
  const fund = listing.manager + " " + listing.code;
  return {
    id: id(symbol), family: "international", instruments: [symbol], directionalInstruments: [],
    scores: { daily: null, weekly: null, monthly: null }, status: "available",
    title: "Taiwan · Margin financing for " + fund, shortLabel: fund + " margin balance",
    summary: "The balance of purchases financed on margin in " + fund + " " + change + " from the prior session.",
    methodology: "Divide the change in the reported financing balance by the previous balance in the same exchange file. " +
      "The comparison excludes short positions. " + fund + " and " + symbol + " track the " + listing.index + ".",
    limitation: "The balance belongs to a separate Taiwan-listed fund. Currency and trading hours differ. " +
      "The report does not identify the investors or measure demand for " + symbol + ".",
    unit: "%", series: [{ date, value: pct }],
    metrics: [
      { label: "Prior financing balance", value: previous, unit: "reported units", date },
      { label: "Closing financing balance", value: current, unit: "reported units", date },
      { label: "Balance change", value: pct, unit: "%", date },
    ],
    staleAfterDays: (Date.parse(w.openAt) - 1 - Date.parse(date)) / day,
    source: {
      name, url: url(listing.market), frequency: "daily", observedAt: date, releasedAt: null, retrievedAt, sha256,
      attribution: TAIWAN_DATA_AGENCY + " " + date.slice(0, 4) + " " + title + " (" + name +
        ", dataset " + number + ", version not stated). " + TAIWAN_OPEN_DATA_NOTICE +
        " Open Government Data License 1.0: " + TAIWAN_LICENSE_URL + ".",
      usage: "The Daily Consensus verified the " + (listing.market === "twse" ? "date in the exchange filename" :
        "Taiwan calendar date in the filename and every row") +
        " and calculated the percentage change. The exact release time is unknown.",
    },
  };
}

export function validateTwMargins(signals: Signal[], cutoff: string) {
  const related = signals.filter(isTwMargin);
  let count = 0;
  for (const market of marginMarkets) {
    const rows = related.filter(s => s.source.url === url(market));
    if (!rows.length) continue;
    const symbols = marginSymbols(market), first = rows[0].source;
    if (rows.length !== symbols.length) throw Error("Incomplete margin report");
    for (const symbol of symbols) {
      const row = rows.find(s => s.id === id(symbol));
      if (!row || !first.observedAt || !first.sha256) throw Error("Ambiguous margin listing");
      const expected = marginSignal(symbol, { previous: row.metrics[0]?.value, current: row.metrics[1]?.value },
        { date: first.observedAt, retrievedAt: first.retrievedAt, sha256: first.sha256 }, cutoff);
      if (!isDeepStrictEqual(expected, row)) throw Error("Margin signal differs from its reported balances");
      count++;
    }
  }
  if (count !== related.length) throw Error("Unexpected Taiwan margin citation");
}

export function replaceTwMargins(snapshot: Snapshot, rows: Signal[]): Snapshot {
  if (!rows.every(isTwMargin)) throw Error("Unexpected margin replacement");
  validateTwMargins(rows, snapshot.cutoff);
  return { ...snapshot, signals: [...snapshot.signals.filter(s => !isTwMargin(s)), ...rows],
    sourcesAttempted: snapshot.sourcesAttempted + marginMarkets.length };
}
