import { isDeepStrictEqual } from "node:util";
import { rangeInstant } from "./regular-session-range.ts";
import type { Signal } from "./types.ts";

export const EURO_PE_ID = "ecb-private-equity-net-issues";
export const EURO_PE_URL = "https://data.ecb.europa.eu/data/datasets/IVF/IVF.Q.U2.N.TP.L30.A.0.Z5.0000.Z01.E";
export type EquityQuarter = {
  date: string; issues: number; redemptions: number; net: number; us: number; provisional: boolean;
};
type Stamp = { vintageAt: string; retrievedAt: string; sha256: string };
const day = 86400000;
const age = 155;
const amount = (value: number) => Number.isSafeInteger(value) && Math.abs(value) < 10000000;
const label = (q: EquityQuarter) => q.provisional ? "Net issuance (provisional)" : "Net issuance";
const billions = (v: number) => Math.abs(v) < 1000 ? "€" + Math.abs(v) + " million" : "€" + (Math.abs(v) / 1000).toFixed(2) + " billion";
const period = (q: EquityQuarter) => "Q" + Number(q.date.slice(5, 7)) / 3 + " " + q.date.slice(0, 4);
export const expiredEuroQuarter = (end: string, at: string) => Date.parse(at) - Date.parse(end) > age * day;

export function euroEquitySignal(rows: EquityQuarter[], stamp: Stamp, cutoff: string): Signal {
  const q = rows.at(-1), { vintageAt, retrievedAt, sha256 } = stamp;
  if (!q || rows.length !== 4 || !rangeInstant(q.date + "T00:00:00.000Z") ||
    !["03-31", "06-30", "09-30", "12-31"].includes(q.date.slice(5)) || q.date < "2026-09-30" ||
    !rangeInstant(cutoff) || !rangeInstant(vintageAt) || !rangeInstant(retrievedAt) ||
    vintageAt.slice(0, 10) <= q.date || vintageAt > retrievedAt || retrievedAt > cutoff ||
    !/^[0-9a-f]{64}$/.test(sha256) || expiredEuroQuarter(q.date, cutoff))
    throw Error("Invalid ECB private equity period or revision");
  const end = new Date(q.date);
  for (const [i, row] of rows.entries()) {
    const date = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1 - 3 * (3 - i), 0));
    // Each public figure is rounded to millions. The two originals must balance before rounding.
    if (row.date !== date.toISOString().slice(0, 10) || typeof row.provisional !== "boolean" ||
      ![row.issues, row.redemptions, row.net, row.us].every(amount) || row.issues < 0 || row.redemptions < 0 ||
      Math.abs(row.issues - row.redemptions - row.net) > 1)
      throw Error("Inconsistent ECB private equity amounts");
  }
  const change = q.net === 0 ? "Issuance matched redemptions to the nearest €1 million." :
    (q.net > 0 ? "Issuance exceeded redemptions by " : "Redemptions exceeded issuance by ") + billions(q.net) + ".";
  const us = q.us === 0 ? "Net purchases of US listed shares rounded to zero." :
    "The funds were net " + (q.us > 0 ? "buyers" : "sellers") + " of " + billions(q.us) + " in US listed shares.";
  return {
    id: EURO_PE_ID, family: "capital", instruments: ["MARKET"], directionalInstruments: [],
    title: "Euro-area private equity · fund flows", shortLabel: "Private equity flows",
    status: "available", unit: "€m", scores: { daily: null, weekly: null, monthly: null }, staleAfterDays: age,
    summary: "Euro-area private equity funds issued " + billions(q.issues) + " in fund units and redeemed " +
      billions(q.redemptions) + " in " + period(q) + (q.provisional ? " (provisional). " : ". ") + change + " " + us,
    series: rows.map(r => ({ date: r.date, value: r.net })),
    metrics: rows.slice().reverse().flatMap(r => [
      { date: r.date, label: label(r), value: r.net, unit: "€m" },
      { date: r.date, label: "Gross issuance", value: r.issues, unit: "€m" },
      { date: r.date, label: "Redemptions", value: r.redemptions, unit: "€m" },
      { date: r.date, label: "US listed shares, net purchases", value: r.us, unit: "€m" },
    ]),
    methodology: "The ECB publishes Investment Funds Balance Sheet Statistics. The Daily Consensus checks net issuance against gross issues less redemptions for four quarters before rounding to millions of euros. US share purchases use the separate transaction series for listed US companies. Both checks include all currencies.",
    limitation: "This covers euro-area private equity funds. Fund units measure investor activity. Purchases of US shares exclude fund units and do not identify what financed the purchases. Global capital calls and cash distributions remain unmeasured. The ECB can revise these figures.",
    source: {
      name: "European Central Bank · Investment fund statistics", url: EURO_PE_URL,
      frequency: "quarterly", observedAt: q.date, releasedAt: null, vintageAt, retrievedAt, sha256,
      attribution: "Source data from ECB statistics. The Daily Consensus rounded the amounts and compared the reported series.",
      usage: "https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html"
    }
  };
}

export function validateEuroEquity(signals: Signal[], cutoff: string) {
  const hits = signals.filter(s => s.id === EURO_PE_ID);
  if (!hits.length) return;
  const row = hits[0], { vintageAt, retrievedAt, sha256 } = row.source;
  if (hits.length !== 1 || row.metrics.length !== 16 || !vintageAt || !sha256)
    throw Error("Incomplete or repeated ECB private equity series");
  const quarters = [12, 8, 4, 0].map(i => ({
    date: row.metrics[i].date, net: row.metrics[i].value, issues: row.metrics[i + 1].value,
    redemptions: row.metrics[i + 2].value, us: row.metrics[i + 3].value,
    provisional: row.metrics[i].label === "Net issuance (provisional)"
  }));
  if (!isDeepStrictEqual(row, euroEquitySignal(quarters, { vintageAt, retrievedAt, sha256 }, cutoff)))
    throw Error("ECB private equity series differs from its four quarters");
}
