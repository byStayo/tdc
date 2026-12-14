import { isDeepStrictEqual } from "node:util";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

export const IRISH_ID = "irish-household-us-listed-share";
export const IRISH_URL = "https://www.centralbank.ie/statistics/data-and-analysis/securities-statistics/securities-holding-data";
const book = "https://www.centralbank.ie/docs/default-source/statistics/data-and-analysis/securities-statistics/" +
  "securities-issues-and-holding-data/securities-holdings-statistics.xlsx?sfvrsn=";
export const irishSourceURL = (url: string) =>
  url === IRISH_URL || (url.startsWith(book) && /^[a-f0-9]{8}_[1-9]\d{0,5}$/.test(url.slice(book.length)));

export interface IrishQuarter {
  date: string;
  listed: number;
  worldwide: number;
}
type Source = { releasedAt: string; retrievedAt: string; sha256: string };
const unit = "€m";
const day = 86_400_000;
const maxAge = 185;
const dateOnly = (s: string) => /^20\d\d-\d\d-\d\d$/.test(s) && rangeInstant(s + "T00:00:00.000Z");
const amount = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= 100_000_000;
export const expiredIrishQuarter = (end: string, at: string) => Date.parse(at) - Date.parse(end) > maxAge * day;
const period = (s: string) => "Q" + Number(s.slice(5, 7)) / 3 + " " + s.slice(0, 4);
const percent = (row: IrishQuarter) => Math.round(10_000 * row.listed / row.worldwide) / 100;

export function irishSignal(rows: IrishQuarter[], stamp: Source, cutoff: string): Signal {
  const observedAt = rows.at(-1)?.date;
  const { releasedAt, retrievedAt, sha256 } = stamp;
  if (!observedAt || rows.length !== 4 || !dateOnly(observedAt) || observedAt < "2026-06-30" ||
    !["03-31", "06-30", "09-30", "12-31"].includes(observedAt.slice(5)) ||
    !dateOnly(releasedAt) || releasedAt <= observedAt || Date.parse(releasedAt) - Date.parse(observedAt) > 125 * day ||
    !rangeInstant(cutoff) || !rangeInstant(retrievedAt) || newYorkDate(retrievedAt) <= releasedAt ||
    retrievedAt > cutoff || expiredIrishQuarter(observedAt, cutoff) || !/^[a-f0-9]{64}$/.test(sha256))
    throw Error("Invalid or late Irish holdings release");
  const last = new Date(observedAt);
  for (const [i, row] of rows.entries()) {
    const end = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1 - 3 * (3 - i), 0));
    if (row.date !== end.toISOString().slice(0, 10) || !amount(row.listed) ||
      !amount(row.worldwide) || row.listed > row.worldwide)
      throw Error("Nonconsecutive or inconsistent household holdings");
  }
  const current = rows[3], prior = rows[2];
  return {
    id: IRISH_ID, family: "retail", title: "US shares in Irish household portfolios", shortLabel: "Irish household allocation",
    instruments: ["MARKET"], directionalInstruments: [], scores: { daily: null, weekly: null, monthly: null },
    status: "available", unit: "%", staleAfterDays: maxAge,
    summary: "US companies accounted for " + percent(current).toFixed(2) + "% of listed shares held by Irish households in " +
      period(observedAt) + ", compared with " + percent(prior).toFixed(2) + "% in " + period(prior.date) +
      ". Their US holdings were worth €" + current.listed.toLocaleString("en-US") + " million.",
    series: rows.map(row => ({ date: row.date, value: percent(row) })),
    metrics: rows.slice().reverse().flatMap(({ date, listed, worldwide }) => [
      { label: "US listed shares", value: listed, unit, date },
      { label: "Worldwide listed shares", value: worldwide, unit, date },
    ]),
    methodology: "For each quarter, divide the value of US listed shares by the value of all listed shares held by the household sector. Sum all currencies and issuer sectors in a single release. Exclude investment funds, money market funds and debt. Check totals against the bank’s four quarterly tables and its latest household breakdown.",
    limitation: "Includes nonprofits serving households. Custodian coverage is partial and earlier figures can change. Market prices and exchange rates affect the values. A higher share does not establish net buying or an ETF position.",
    source: {
      name: "Central Bank of Ireland · Securities Holdings Statistics", url: IRISH_URL, observedAt, releasedAt, retrievedAt,
      frequency: "quarterly", sha256,
      attribution: "Central Bank of Ireland. Calculations by The Daily Consensus. Contains Irish Public Sector Information licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) licence.",
      usage: "https://creativecommons.org/licenses/by/4.0/",
    },
  };
}

export function validateIrishHouseholds(signals: Signal[], cutoff: string) {
  const items = signals.filter(s => s.id === IRISH_ID);
  if (!items.length) return;
  const row = items[0], { releasedAt, retrievedAt, sha256 } = row.source;
  if (items.length !== 1 || !releasedAt || !sha256 || row.metrics.length !== 8)
    throw Error("Missing or duplicated Irish household readings");
  const quarters = [6, 4, 2, 0].map(i => ({
    date: row.metrics[i].date, listed: row.metrics[i].value, worldwide: row.metrics[i + 1].value,
  }));
  if (!isDeepStrictEqual(row, irishSignal(quarters, { releasedAt, retrievedAt, sha256 }, cutoff)))
    throw Error("Irish household allocation differs from its four quarters");
}
