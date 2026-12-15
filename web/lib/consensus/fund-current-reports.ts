import { publicDate } from "../public-normalization.ts";
import { exchangeSession, hasReviewedCalendar, trailingExchangeSessions } from "./exchange-calendar.ts";
import { iwmIndexUrl } from "./iwm-earnings-point.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";
import type { Signal, Snapshot } from "./types.ts";

export const disclosureFunds = ["SPY", "QQQ", "IWM", "DIA"] as const;
export type DisclosureFund = (typeof disclosureFunds)[number];
const prefix = "sec-fund-current-reports-";
export const disclosureId = (fund: DisclosureFund) => prefix + fund.toLowerCase();
export const isDisclosureCount = (signal: Signal) => signal.id.startsWith(prefix);
const day = 86_400_000;
export const nightlyIndexAfter = (date: string) => newYorkTimestamp(date.replaceAll("-", "") + "T220000")!;

// A short trading day still has an SEC filing date. If EDGAR did not
// publish a complete index for that date the whole comparison is withheld.
export function disclosureWindow(at: string) {
  if (!rangeInstant(at)) return null;
  const date = newYorkDate(at);
  const target = hasReviewedCalendar(date) && exchangeSession(date);
  if (!target || at >= target.openAt) return null;
  const start = new Date(Date.parse(date) - 30 * day).toISOString().slice(0, 10);
  const days = trailingExchangeSessions(start, date).slice(-11, -1);
  if (days.length !== 10 || at < nightlyIndexAfter(days[9])) return null;
  return { days, date, openAt: target.openAt };
}

export type DisclosureCounts = {
  fund: DisclosureFund; holdings: string; eligible: number; weightBps: number;
  older: number; recent: number; releasedAt: string; verifiedAt: string; proof: string;
};

export function disclosureCountSignal(stats: DisclosureCounts): Signal {
  const { fund, holdings, eligible, weightBps, older, recent, releasedAt, verifiedAt, proof } = stats;
  const window = disclosureWindow(verifiedAt);
  if (!window || !disclosureFunds.includes(fund) || !holdings || publicDate(holdings) !== holdings ||
      holdings >= window.days[0] || Date.parse(window.date) - Date.parse(holdings) > 155 * day ||
      ![eligible, weightBps, recent, older].every(Number.isSafeInteger) || eligible < 20 || eligible > 30 ||
      weightBps <= 0 || weightBps > 10_000 || [recent, older].some(n => n < 0 || n > eligible) || !Math.max(recent, older) ||
      !rangeInstant(releasedAt) || releasedAt < nightlyIndexAfter(window.days[9]) || releasedAt > verifiedAt ||
      !/^[a-f0-9]{64}$/.test(proof) || /^0+$/.test(proof)) throw Error("Invalid company disclosure comparison");
  const previous = window.days[4], date = window.days[9];
  const count = (label: string, value: number, date: string) => ({label, value, date, unit: "companies"});
  return {
    id: disclosureId(fund), family: "news", instruments: [fund], directionalInstruments: [],
    title: fund + " · Companies filing current reports", shortLabel: "Companies filing 8-Ks", status: "available",
    summary: "Of " + eligible + " verified " + fund + " holdings, " + recent + " filed a Form 8-K in the five sessions through " +
      date + ", compared with " + older + " in the previous five.",
    methodology: "Check the 30 largest disclosed US common stock positions by share class. Count each matched issuer once " +
      "per period using original SEC filings. Exclude amendments. Filing dates may follow the events.",
    limitation: "The sample represented " + (weightBps / 100).toFixed(2) + "% of the portfolio on " + holdings +
      ". A report can contain good or bad news. Filing activity carries no market vote.",
    source: {
      name: "SEC EDGAR · Daily filings", url: iwmIndexUrl(date), observedAt: date, releasedAt, retrievedAt: verifiedAt,
      sha256: proof, frequency: "Each trading day with ten complete indexes",
      attribution: "The Daily Consensus calculations from SEC Forms N-PORT and 8-K, Schedule 13G and the EDGAR company directory.",
      usage: "The release time is the most recent SEC index revision checked. The same holdings are used in both periods.",
    },
    metrics: [count("Companies checked", eligible, holdings), {label: "Sample weight", value: weightBps / 100, unit: "%", date: holdings},
      count("Previous five sessions", older, previous), count("Latest five sessions", recent, date)],
    series: [{date: previous, value: older}, {date, value: recent}], unit: "companies", staleAfterDays: 5,
    scores: {daily: null, weekly: null, monthly: null},
  };
}

export function validateDisclosureCounts(signals: Signal[], cutoff: string, issuedAt: string) {
  const rows = signals.filter(isDisclosureCount);
  if (!rows.length) return;
  const window = disclosureWindow(cutoff);
  if (!window || !rangeInstant(issuedAt) || issuedAt < cutoff || issuedAt >= window.openAt ||
      new Set(rows.map(s => s.id)).size !== rows.length) throw Error("Invalid company disclosure window or duplicate fund");
  for (const s of rows) {
    const [count, weight, older, recent] = s.metrics;
    const {releasedAt, retrievedAt, sha256} = s.source;
    if (retrievedAt > cutoff || newYorkDate(retrievedAt) !== window.date || !releasedAt || !sha256 ||
        !count || !weight || !older || !recent) throw Error("Incomplete or late company disclosure receipt");
    const expected = disclosureCountSignal({fund: s.instruments[0] as DisclosureFund,
      holdings: count.date, eligible: count.value, weightBps: Math.round(weight.value * 100),
      older: older.value, recent: recent.value, releasedAt, verifiedAt: retrievedAt, proof: sha256});
    if (JSON.stringify(s) !== JSON.stringify(expected)) throw Error("Changed company disclosure comparison");
  }
}

export function replaceDisclosureCounts(snapshot: Snapshot, fresh: Signal[]): Snapshot {
  if (fresh.some(s => !isDisclosureCount(s))) throw Error("Unexpected signal in company filings");
  validateDisclosureCounts(fresh,snapshot.cutoff,snapshot.issuedAt);
  const signals = snapshot.signals.filter(s => !isDisclosureCount(s)).concat(fresh);
  return {...snapshot, signals, sourcesAttempted: snapshot.sourcesAttempted + fresh.length};
}
