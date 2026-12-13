import { isDeepStrictEqual } from "node:util";
import { previousJoltsPeriod, type JoltsObservation } from "./jolts.ts";
import { newYorkTimestamp } from "./time.ts";
import { INSTRUMENTS, type Signal, type Snapshot } from "./types.ts";

export const JOLTS_ID = "bls-openings-and-hires";
export type JoltsEvidence = { current: JoltsObservation; previous: JoltsObservation; nextReleaseAt: string };
const instant = (s: string) => typeof s === "string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
const clock = (day: string) => newYorkTimestamp(day.replaceAll("-", "") + "T100000");
const monthEnd = (m: string) =>
  new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).toISOString().slice(0, 10);
const monthName = (m: string) => new Date(m + "-01").toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
const field = (n: number) => (n * 1000).toLocaleString("en-US");
const change = (n: number) => n === 0 ? "held steady" : (n > 0 ? "rose by " : "fell by ") + field(Math.abs(n));

function checkRelease(r: JoltsObservation) {
  const stamp = r.day.slice(5, 7) + r.day.slice(8) + r.day.slice(0, 4);
  if (Object.keys(r).sort().join() !== "day,hires,openings,period,publishedAt,url" ||
      !instant(r.publishedAt) || r.publishedAt !== clock(r.day) || !/^20\d\d-(?:0[1-9]|1[012])$/.test(r.period) ||
      r.period >= r.day.slice(0, 7) ||
      Date.parse(r.day) - Date.parse(monthEnd(r.period)) > 91 * 86400000 ||
      r.url !== "https://www.bls.gov/news.release/archives/jolts_" + stamp + ".htm")
    throw Error("Unverified JOLTS release identity");
  for (const s of [r.hires, r.openings]) {
    if (Object.keys(s).sort().join() !== "current,currentRate,prior,priorRate" ||
      ![s.prior, s.current].every(x => Number.isSafeInteger(x) && x > 0 && x <= 100000) ||
      ![s.priorRate, s.currentRate].every(x => Number.isSafeInteger(x * 10) && x > 0 && x < 100))
      throw Error("Invalid national monthly estimates");
  }
}

export function joltsSignal(e: JoltsEvidence, retrievedAt: string, sha256: string, cutoff: string): Signal {
  const { current: b, previous: a, nextReleaseAt } = e;
  checkRelease(a);
  checkRelease(b);
  if (Object.keys(e).sort().join() !== "current,nextReleaseAt,previous" ||
      a.period !== previousJoltsPeriod(b.period) || a.day >= b.day ||
      !instant(retrievedAt) || !instant(cutoff) || !instant(nextReleaseAt) ||
      retrievedAt > cutoff || b.publishedAt > retrievedAt || nextReleaseAt <= cutoff ||
      nextReleaseAt !== clock(nextReleaseAt.slice(0, 10)) ||
      Date.parse(nextReleaseAt) - Date.parse(b.publishedAt) > 63 * 86400000 ||
      !/^[a-f0-9]{64}$/.test(sha256)) throw Error("Unverified or expired JOLTS comparison");
  const date = monthEnd(b.period), prior = monthEnd(a.period);
  const o = b.openings, h = b.hires;
  const job = (label: string, thousands: number, at = date) => ({ label, value: thousands * 1000, unit: "jobs", date: at });
  return {
    id: JOLTS_ID, family: "news", title: "US job openings and hiring", shortLabel: "Openings and hires",
    instruments: [...INSTRUMENTS], directionalInstruments: [], status: "available",
    summary: "In " + monthName(b.period) + ", US job openings " + change(o.current - o.prior) +
      " to " + field(o.current) + ". Hires " + change(h.current - h.prior) + " to " + field(h.current) + ".",
    methodology: "BLS counts open jobs on the last business day and hires throughout the month. Both national totals are seasonally adjusted. Monthly changes use the latest estimates. Revisions compare the previous month with its first release. Dates mark month ends.",
    limitation: "The two measures cover different time spans. BLS can revise both after more employers respond. These data carry no directional weight.",
    unit: "jobs", series: [{ date: prior, value: h.prior }, { date, value: h.current }],
    metrics: [
      job("Hires during the month", h.current), job("Job openings at month end", o.current),
      job("Monthly change in hires", h.current - h.prior), job("Monthly change in openings", o.current - o.prior),
      job("Revision to " + monthName(a.period) + " hires", h.prior - a.hires.current, prior),
      job("Revision to " + monthName(a.period) + " openings", o.prior - a.openings.current, prior),
      { label: "Hiring rate", date, unit: "%", value: h.currentRate },
      { label: "Job openings rate", date, unit: "%", value: o.currentRate },
    ],
    jolts: e,
    // effectiveStatus has an exclusive age limit. Expire at the exact BLS release, including across DST.
    staleAfterDays: (Date.parse(nextReleaseAt) - Date.parse(date) - 1) / 86400000,
    scores: { daily: null, weekly: null, monthly: null },
    source: { name: "Bureau of Labor Statistics · Job Openings and Labor Turnover Survey",
      url: b.url, retrievedAt, releasedAt: b.publishedAt, observedAt: date, frequency: "Monthly", sha256,
      attribution: "US Bureau of Labor Statistics, Tables 1 and 2.",
      usage: "The Daily Consensus calculates revisions from two dated JOLTS releases." },
  };
}

export function validateJolts(signals: Signal[], cutoff: string) {
  const rows = signals.filter(s => s.id === JOLTS_ID || s.jolts !== undefined);
  if (rows.length === 0) return;
  const [row] = rows;
  if (rows.length !== 1 || !row.jolts ||
      !isDeepStrictEqual(row, joltsSignal(row.jolts, row.source.retrievedAt, row.source.sha256!, cutoff)))
    throw Error("JOLTS signal, source or vote differs");
}

export function replaceJolts(snapshot: Snapshot, row: Signal | null) {
  if (row && row.id !== JOLTS_ID) throw Error("Unexpected JOLTS identity");
  const signals = [...snapshot.signals.filter(s => s.id !== JOLTS_ID), ...(row ? [row] : [])];
  validateJolts(signals, snapshot.cutoff);
  return { ...snapshot, signals, sourcesAttempted: snapshot.sourcesAttempted + 1 };
}
