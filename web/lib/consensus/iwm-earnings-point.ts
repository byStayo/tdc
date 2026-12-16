import { publicDate } from "../public-normalization.ts";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";
import type { Signal, Snapshot } from "./types.ts";

export const iwmEarningsId = "sec-iwm-quarterly-income-breadth";
export const iwmIssuerLimit = 24;
const day = 86_400_000;

export function iwmIndexUrl(date: string) {
  if (!date || publicDate(date) !== date) throw Error("Invalid EDGAR index date");
  return "https://www.sec.gov/Archives/edgar/daily-index/" + date.slice(0, 4) + "/QTR" +
    Math.ceil(Number(date.slice(5, 7)) / 3) + "/index." + date.replaceAll("-", "") + ".json";
}

/** The scheduled opening immediately following the nightly SEC index. No
 * Friday-to-Tuesday carry or short-session substitution. */
export function iwmEarningsWindow(cutoff: string) {
  if (!rangeInstant(cutoff)) return null;
  const today = newYorkDate(cutoff);
  if (!hasReviewedCalendar(today)) return null;
  const now = exchangeSession(today);
  function next(direction: number) {
    for (let n = 1; n <= 5; n++) {
      const date = new Date(Date.parse(today) + day * n * direction).toISOString().slice(0, 10);
      if (!hasReviewedCalendar(date)) return null;
      const clock = exchangeSession(date);
      if (clock) return clock;
    }
    return null;
  }
  const prior = now && now.openAt <= cutoff ? now : next(-1);
  const target = now && now.openAt > cutoff ? now : next(1);
  if (!prior || !target || [prior, target].some(row => Date.parse(row.closeAt) - Date.parse(row.openAt) !== 390 * 60_000) ||
      Date.parse(target.openAt) - Date.parse(prior.session) > 5 * day) return null;
  const indexAfter = newYorkTimestamp(prior.session.replaceAll("-", "") + "T220000")!;
  if (cutoff < indexAfter || cutoff >= target.openAt) return null;
  return { prior, target, indexAfter };
}

export type IwmEarningsSummary = {
  date: string; holdingsDate: string; screened: number; candidates: number;
  higher: number; lower: number; unchanged: number; weight: number;
  indexAt: string; receivedAt: string;
};

export function iwmEarningsSignal(summary: IwmEarningsSummary, sha256: string): Signal {
  const {date, holdingsDate, screened, candidates, higher, lower, unchanged, weight, indexAt, receivedAt} = summary;
  const n = higher + lower + unchanged, window = iwmEarningsWindow(receivedAt);
  if (!window || window.prior.session !== date || !rangeInstant(indexAt) || indexAt < window.indexAfter ||
      indexAt > receivedAt || !holdingsDate || publicDate(holdingsDate) !== holdingsDate || holdingsDate >= date ||
      Date.parse(date) - Date.parse(holdingsDate) > 155 * day ||
      ![screened,candidates,higher,lower,unchanged].every(v => Number.isSafeInteger(v) && v >= 0) ||
      candidates > 3_000 || screened !== Math.min(iwmIssuerLimit, candidates) || n < 1 || n > screened ||
      !(weight > 0 && weight <= 100) || weight !== Number(weight.toFixed(6)) ||
      !/^[0-9a-f]{64}$/.test(sha256) || /^0+$/.test(sha256)) throw Error("Invalid IWM earnings comparison");
  const count = (label: string, value: number) => ({ label, value, unit: "companies", date });
  return {
    id: iwmEarningsId, family: "earnings", instruments: ["IWM"], directionalInstruments: [],
    title: "IWM · Quarterly net income", shortLabel: "Quarterly income", status: "available",
    summary: "Of " + n + " reporting " + (n === 1 ? "company" : "companies") + " in the comparison, " +
      higher + " had higher net income than a year earlier, " + lower + " had lower income and " + unchanged + " were unchanged.",
    methodology: "Match the latest public IWM holdings to SEC issuer identifiers. Check up to " + iwmIssuerLimit +
      " same-day filing candidates in descending portfolio weight. Count each issuer once using an original earnings 8-K and comparable quarters from one 10-Q or 10-K.",
    limitation: "These companies represented " + weight + "% of IWM on " + holdingsDate +
      ". The comparison covers only verified reporters. Tax changes can affect net income, and the holdings may have changed.",
    source: {
      name: "SEC EDGAR · IWM holdings and quarterly filings", url: iwmIndexUrl(date),
      observedAt: date, releasedAt: indexAt, retrievedAt: receivedAt, sha256,
      frequency: "filing days with comparable quarterly results",
      attribution: "The Daily Consensus calculations from iShares Trust Form N-PORT, issuer filings and SEC XBRL facts.",
      usage: "Aggregate year-over-year comparisons. The release clock records the nightly SEC index. Original filings and acquisition times are verified separately.",
    },
    metrics: [count("Higher net income", higher), count("Lower net income", lower), count("Unchanged net income", unchanged),
      count("Filing candidates", candidates), count("Companies checked", screened),
      { label: "Verified reporters’ portfolio weight", unit: "%", date: holdingsDate, value: weight }],
    series: [{date, value: higher - lower}], unit: "companies", staleAfterDays: 5,
    scores: {daily: null, weekly: null, monthly: null},
  };
}

/** Only the named, unscored aggregate in the first eligible edition. The
 * private verifier independently replays all source documents. */
export function iwmEarningsDailyInput(snapshot: Snapshot, priorSession: string, targetOpenAt: string): {
  sourceDate: string; observedThrough: string; anchor: string; inputs: string[]; candidate: -1 | 0 | 1;
} | null {
  try {
    const {cutoff, issuedAt, signals} = snapshot;
    const window = iwmEarningsWindow(cutoff);
    if (snapshot.schemaVersion !== 1 || snapshot.origin !== "prospective" || !window ||
        window.target.openAt !== targetOpenAt || window.prior.session !== priorSession ||
        !rangeInstant(issuedAt) || issuedAt < cutoff || issuedAt >= targetOpenAt ||
        new Set(signals.map(s => s.id)).size !== signals.length) return null;
    const signal = signals.find(s => s.id === iwmEarningsId);
    if (!signal || signal.source.retrievedAt > cutoff || signal.metrics.length !== 6) return null;
    const [higher,lower,unchanged,candidates,screened,weight] = signal.metrics.map(m => m.value);
    const expected = iwmEarningsSignal({date: priorSession, holdingsDate: signal.metrics[5].date, higher, lower,
      unchanged, candidates, screened, weight, indexAt: signal.source.releasedAt!, receivedAt: signal.source.retrievedAt},
      signal.source.sha256!);
    if (JSON.stringify(signal) !== JSON.stringify(expected)) return null;
    const candidate: -1 | 0 | 1 = higher > lower ? 1 : higher < lower ? -1 : 0;
    return {sourceDate: priorSession, observedThrough: signal.source.retrievedAt, anchor: iwmEarningsId,
      inputs: [iwmEarningsId], candidate};
  } catch { return null; }
}
