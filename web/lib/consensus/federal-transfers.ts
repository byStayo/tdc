import { isDeepStrictEqual } from "node:util";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import { boardMonth, federalReviewURL } from "./federal-transfer-url.ts";
import type { Signal } from "./types.ts";

export const FEDERAL_TRANSFERS = "frtib-us-stock-transfers";
export type TransferRow = { date: string; large: number; remaining: number };
type SourceStamp = { report: string; updated: string; retrievedAt: string; sha256: string };
const age = 92, day = 86_400_000;
const month = (d: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(d));
const millions = (n: number) => "$" + Math.abs(n).toLocaleString("en-US") + " million";
const net = (r: TransferRow) => r.large + r.remaining;
const action = (n: number) => !n ? "balanced to the nearest million dollars" : `had net ${n < 0 ? "outflows" : "inflows"} of ${millions(n)}`;

export function transferMonths(end: string) {
  const utc = end + "T00:00:00.000Z";
  if (!rangeInstant(utc)) throw Error("Invalid TSP transfer month");
  const d = new Date(utc);
  const months = [-2, -1, 0].map(n => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1 + n, 0)).toISOString().slice(0, 10));
  if (months.at(-1) !== end) throw Error("Federal transfer month must be complete");
  return months;
}

export function reviewMatchesMonth(url: string, end: string) {
  if (!federalReviewURL(url)) return false;
  const first = new Date(Date.parse(end) + day), folder = url.split("/").at(-2);
  const key = boardMonth[first.getUTCMonth()];
  return (folder === key || folder === key.slice(0, 3)) && url.includes("/minutes/" + first.getUTCFullYear() + "/") &&
    url.replace(/%20|-/g, " ").includes(month(end));
}

export function federalTransferSignal(rows: TransferRow[], stamp: SourceStamp, cutoff: string): Signal {
  const latest = rows.at(-1);
  const { report, updated, retrievedAt, sha256 } = stamp;
  if (!latest || rows.length !== 3 || !rangeInstant(cutoff) || !rangeInstant(retrievedAt) || retrievedAt > cutoff ||
    !/^[a-f0-9]{64}$/.test(sha256) || !rangeInstant(updated + "T00:00:00.000Z") ||
    updated <= latest.date || updated > newYorkDate(retrievedAt) || latest.date < "2026-09-30" ||
    newYorkDate(cutoff) !== newYorkDate(retrievedAt) || Date.parse(cutoff) - Date.parse(latest.date) > age * day || !reviewMatchesMonth(report, latest.date))
    throw Error("Stale or inconsistent federal transfer source");
  const dates = transferMonths(latest.date);
  if (rows.some((r, i) => r.date !== dates[i] || ![r.large, r.remaining].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 100000)))
    throw Error("Invalid monthly transfers");
  const total = rows.reduce((v, r) => v + net(r), 0);
  return {
    id: FEDERAL_TRANSFERS, family: "retail", instruments: ["MARKET"], directionalInstruments: [],
    title: "Federal retirement savings · US stock transfers", shortLabel: "Federal retirement transfers",
    status: "available", unit: "$m", scores: { daily: null, weekly: null, monthly: null }, staleAfterDays: age,
    summary: `In ${month(latest.date)}, the Thrift Savings Plan’s C Fund ${action(latest.large)} and its S Fund ${action(latest.remaining)}. The two US stock funds together ${action(total)} over three months.`,
    series: rows.map(r => ({ date: r.date, value: net(r) })),
    metrics: rows.slice().reverse().flatMap(r => [
      { date: r.date, label: "US stock funds combined", value: net(r), unit: "$m" },
      { date: r.date, label: "C Fund · large companies", value: r.large, unit: "$m" },
      { date: r.date, label: "S Fund · other US stocks", value: r.remaining, unit: "$m" }
    ]),
    methodology: "The Daily Consensus adds monthly net transfers into the C and S funds after reconciling all seven fund groups in the retirement board’s reports. A positive amount means money moved into the fund from another plan option.",
    limitation: "Transfers cover one federal retirement plan. They exclude new contributions, investment returns and indirect stock exposure through lifecycle funds. They cannot establish overall retail positioning or predict the next session.",
    source: {
      name: "Federal Retirement Thrift Investment Board", url: report, frequency: "monthly",
      observedAt: latest.date, releasedAt: null, vintageAt: updated, retrievedAt, sha256,
      attribution: "Federal Retirement Thrift Investment Board, Investment Program Reviews. Dates refer to transfer months. The revision date is the board directory update.",
      usage: "Calculations from federal plan transfer totals. Excludes benchmark returns, investment manager data and individual accounts."
    }
  };
}

export function validateFederalTransfers(signals: Signal[], cutoff: string) {
  const matches = signals.filter(s => s.id === FEDERAL_TRANSFERS);
  if (!matches.length) return;
  const [row] = matches, { url: report, vintageAt: updated, retrievedAt, sha256 } = row.source;
  if (matches.length !== 1 || !sha256 || !updated || row.metrics.length !== 9)
    throw Error("Incomplete or repeated TSP observation");
  const rows = [6, 3, 0].map(i => ({ date: row.metrics[i].date, large: row.metrics[i + 1].value, remaining: row.metrics[i + 2].value }));
  if (!isDeepStrictEqual(row, federalTransferSignal(rows, { report, updated, retrievedAt, sha256 }, cutoff)))
    throw Error("Federal transfer totals differ from the dated fund amounts");
}
