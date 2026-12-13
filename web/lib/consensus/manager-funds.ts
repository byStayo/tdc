import { isDeepStrictEqual } from "node:util";
import { publicDate } from "../public-normalization.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";
import { INSTRUMENTS, type Signal, type Snapshot } from "./types.ts";
import { fundManagers, fundCover, trackedFunds, type FundFiling, type ManagerFunds, type FundQuarter } from "./manager-identity.ts";
export const MANAGER_FUNDS_ID = "sec-13f-fund-positions";
export const secInstant = (v: string) => typeof v === "string" && Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v;
const exact = (v: object, fields: string) => Object.keys(v).sort().join() === fields;

// EDGAR can accept an after-hours submission and disseminate it on the
// next filing day. The official filing date controls the lower bound.
export function filingAvailable(f: Pick<FundFiling, "accepted" | "filed">): string {
  if (!secInstant(f.accepted) || publicDate(f.filed) !== f.filed || [0,6].includes(new Date(f.filed).getUTCDay()))
    throw Error("Invalid EDGAR filing date");
  const day = newYorkDate(f.accepted), delay = (Date.parse(f.filed) - Date.parse(day)) / 86400000;
  if (delay === 0) return f.accepted;
  if (delay < 1 || delay > 7 || f.accepted <= newYorkTimestamp(day.replaceAll("-", "") + "T173000")!)
    throw Error("Inconsistent EDGAR filing and acceptance dates");
  return newYorkTimestamp(f.filed.replaceAll("-", "") + "T060000")!;
}

function validateQuarter(q: FundQuarter, retrievedAt: string) {
  if (!exact(q, "entries,filings,omissionFlagAbsent,period,positions") || !/^20\d\d-(03-31|06-30|09-30|12-31)$/.test(q.period) ||
      q.period < "2026-06-30" || !Number.isSafeInteger(q.entries) || q.entries < 15 || q.entries > 30000 ||
      typeof q.omissionFlagAbsent !== "boolean" || !Array.isArray(q.filings) || !q.filings.length || q.filings.length > 4 ||
      !exact(q.positions, "DIA,IWM,QQQ,SPY,TLT")) throw Error("Incomplete five-fund 13F comparison");
  for (const fund of trackedFunds) {
    const values = q.positions[fund];
    if (!exact(values, "calls,puts,shares") || !Object.values(values).every(n => Number.isSafeInteger(n) && n > 0))
      throw Error("Incomplete disclosure for " + fund);
  }
  for (const [i, f] of q.filings.entries()) {
    if (!exact(f, "accepted,accession,amendment,filed") || !/^\d{10}-\d\d-\d{6}$/.test(f.accession) ||
        filingAvailable(f) > retrievedAt ||
        f.filed <= q.period || f.amendment !== i || (i && q.filings[i-1].accepted >= f.accepted))
      throw Error("Unverified filing, sequence or acceptance time");
  }
}

export function managerFundsSignal(panel: ManagerFunds, retrievedAt: string, sha256: string, cutoff: string): Signal {
  if (!secInstant(cutoff) || !secInstant(retrievedAt) || retrievedAt > cutoff || !/^[\da-f]{64}$/.test(sha256) ||
      !Array.isArray(panel) || panel.length !== fundManagers.length) throw Error("Invalid 13F collection");
  const current = panel[0].current.period, prior = panel[0].previous.period;
  const distance = (Date.parse(current) - Date.parse(prior)) / 86400000;
  if (distance < 89 || distance > 92 || Date.parse(cutoff) - Date.parse(current) > 150 * 86400000)
    throw Error("Stale or nonconsecutive quarters");
  const releases = panel.flatMap((row, i) => {
    if (!exact(row, "cik,current,previous") || row.cik !== fundManagers[i].cik ||
        row.current.period !== current || row.previous.period !== prior)
      throw Error("Inconsistent reporting manager or date");
    validateQuarter(row.current, retrievedAt);
    validateQuarter(row.previous, retrievedAt);
    return [...row.current.filings, ...row.previous.filings].map(f => ({ ...f, cik: row.cik }));
  });
  if (new Set(releases.map(f => f.accession)).size !== releases.length)
    throw Error("Repeated filing in manager comparison");
  const latest = releases.sort((a,b) => filingAvailable(a).localeCompare(filingAvailable(b))).at(-1)!;
  const raised = trackedFunds.map(fund => ({ fund, count: panel.filter(r =>
    r.current.positions[fund].shares > r.previous.positions[fund].shares).length }));
  const changes = raised.reduce((sum, row) => sum + row.count, 0);
  return {
    id: MANAGER_FUNDS_ID, family: "institutions", title: "Reported ETF shares and options", shortLabel: "Quarterly ETF positions",
    status: "available", instruments: [...INSTRUMENTS], directionalInstruments: [],
    summary: "The three managers reported larger share positions in " + changes +
      " of 15 fund comparisons between " + prior + " and " + current + ". The table separates shares from options.",
    methodology: "Compare each manager’s reported shares with its preceding 13F. A full restatement replaces the original. Calls and puts use shares of the underlying ETF, excluding them from the direct share count.",
    limitation: "These are quarter-end disclosures from three managers. Shorts, written options and other hedges may be missing. The reports cannot establish net exposure or intent." + (panel.some(m => m.current.omissionFlagAbsent || m.previous.omissionFlagAbsent) ? " Some filings omit the confidential treatment flag." : ""),
    unit: "managers", series: [], metrics: raised.map(({fund, count}) =>
      ({ label: fund + " · larger reported share positions", value: count, date: current, unit: "of 3" })),
    staleAfterDays: 150, scores: { daily: null, weekly: null, monthly: null }, managerFunds: panel,
    source: { name: "SEC · Form 13F", url: fundCover(latest.cik, latest.accession), observedAt: current,
      releasedAt: filingAvailable(latest), retrievedAt, frequency: "Quarterly", sha256,
      attribution: "US Securities and Exchange Commission, EDGAR filings.",
      usage: "Reported share amounts grouped by manager, fund and security type." },
  };
}

export function validateManagerFunds(signals: Signal[], cutoff: string) {
  const rows = signals.filter(s => s.id === MANAGER_FUNDS_ID || s.managerFunds !== undefined);
  if (!rows.length) return;
  const [row] = rows;
  if (rows.length !== 1 || !row.managerFunds || !isDeepStrictEqual(row,
    managerFundsSignal(row.managerFunds, row.source.retrievedAt, row.source.sha256!, cutoff)))
    throw Error("13F panel or score differs from reported holdings");
}

export function replaceManagerFunds(snapshot: Snapshot, row: Signal | null) {
  if (row && row.id !== MANAGER_FUNDS_ID) throw Error("Different manager observation");
  const signals = [...snapshot.signals.filter(s => s.id !== MANAGER_FUNDS_ID), ...(row ? [row] : [])];
  validateManagerFunds(signals, snapshot.cutoff);
  return { ...snapshot, signals, sourcesAttempted: snapshot.sourcesAttempted + 1 };
}
