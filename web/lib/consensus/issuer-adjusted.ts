import { isDeepStrictEqual } from "node:util";
import { ADJUSTED_FACTS, ADJUSTED_REVIEWED, PEBO_REVIEWED } from "./issuer-adjusted-review.ts";
import { rangeInstant } from "./regular-session-range.ts";
import type { Signal } from "./types.ts";

export type AdjustedFund = keyof typeof ADJUSTED_FACTS;
export type AdjustedEvidence = (typeof ADJUSTED_FACTS)[AdjustedFund];
export const ADJUSTED_FUNDS = ["SPY", "DIA", "IWM"] as const;
const prefix = "holding-adjusted-eps-";
const day = 86_400_000;
const iso = (stamp: string) => new Date(stamp).toISOString();

export function isAdjusted(signal: Signal) {
  return signal.id.startsWith(prefix) || signal.issuerAdjusted !== undefined;
}

export function issuerAdjusted(fund: AdjustedFund, cutoff: string): Signal | null {
  if (!rangeInstant(cutoff)) throw Error("Invalid EPS cutoff");
  const approvedAt = fund === "IWM" ? PEBO_REVIEWED : ADJUSTED_REVIEWED;
  if (cutoff < approvedAt) return null;
  const facts = ADJUSTED_FACTS[fund];
  const last = facts.results[facts.results.length - 1];
  // Expire the whole reviewed set as soon as its oldest input expires.
  const through = Math.min(Date.parse(facts.holdingsDate) + 155 * day,
    ...facts.results.map(r => Date.parse(r.periodEnd) + 150 * day));
  if (Date.parse(cutoff) > through) return null;
  const series = facts.results.map(r => ({date: r.periodEnd, value: r.adjustedCents - r.estimateCents}));
  const metrics = facts.results.flatMap(r => [
    {label: r.symbol + " adjusted EPS estimate", date: r.previewDate, value: r.estimateCents, unit: "¢"},
    {label: r.symbol + " adjusted EPS", date: r.periodEnd, value: r.adjustedCents, unit: "¢"},
    {label: r.symbol + " GAAP EPS", date: r.periodEnd, value: r.gaapCents, unit: "¢"},
  ]);
  const vintage = [facts.holdingAcceptedAt, ...facts.results.map(r => "confirmedAt" in r ? r.confirmedAt : r.acceptedAt)].sort().at(-1)!;
  return {
    id: prefix + fund.toLowerCase(), title: fund + " holdings · Adjusted earnings per share",
    shortLabel: fund + " earnings", family: "earnings", instruments: [fund], status: "available",
    scores: {daily: null, weekly: null, monthly: null}, directionalInstruments: [],
    staleAfterDays: (through - Date.parse(last.periodEnd)) / day,
    issuerAdjusted: structuredClone(facts), series, metrics, unit: "¢",
    summary: fund === "IWM"
      ? "Peoples Bancorp reported $1.04 per share on an adjusted basis, 11¢ above the estimate the bank cited. It accounted for about 0.04% of IWM on September 30."
      : fund === "SPY"
      ? "Visa, Medtronic and Kroger exceeded the adjusted estimates by 4¢, 1¢ and 7¢ per share. The three companies accounted for about 1.15% of SPY on September 30."
      : "Visa earned $3.48 per share on an adjusted basis, 4¢ above the estimate. Its GAAP earnings were $3.19 per share. Visa accounted for 4.14% of DIA on July 31.",
    methodology: fund === "IWM"
      ? "Peoples reported 91¢ in diluted GAAP earnings per share. It added back 10¢ for a loss on securities and 3¢ for acquisition expenses. The presentation and call both compare the result with 93¢. The quarterly filing confirms GAAP earnings."
      : "Match each quarter’s adjusted estimate to a dated preview. Check the company’s adjusted and GAAP results against its Form 8-K reconciliation. Subtract the estimate from adjusted earnings in cents. Use the fund’s filed weight on the stated date.",
    limitation: fund === "IWM"
      ? "The filing mentions October 19 and the release says October 20. We use the SEC acceptance time. We cannot establish that the preview came first. The bank’s comparison covers one holding and cannot enter an earlier forecast."
      : "We checked these comparisons after the announcements. The holdings may have changed. Each result covers one company and cannot establish a fund-wide earnings surprise or enter an earlier forecast.",
    source: fund === "IWM" ? {
      name: "Peoples Bancorp · Third quarter earnings",
      frequency: "quarterly", url: last.release,
      observedAt: last.periodEnd, releasedAt: iso(last.acceptedAt), vintageAt: iso(vintage),
      retrievedAt: facts.checkedAt, approvedAt,
      attribution: "The Daily Consensus calculated the difference from Peoples Bancorp’s earnings presentation and call. The fund weight comes from iShares’ September Form N-PORT.",
      usage: "Retrospective company comparison only. The bank cited the estimate. Surveys may differ.",
      sha256: facts.sha256,
    } : {
      name: "World Money Roadmap · Earnings and economic releases",
      frequency: "quarterly", url: "https://www.worldmoneyroadmap.com/en/data/",
      observedAt: last.periodEnd, releasedAt: iso(last.acceptedAt), vintageAt: iso(vintage),
      retrievedAt: facts.checkedAt, approvedAt: ADJUSTED_REVIEWED,
      attribution: "World Money Roadmap (worldmoneyroadmap.com), CC BY 4.0. The Daily Consensus converted EPS to cents, calculated differences and matched the results to SEC filings.",
      usage: "Selected company results from earnings-results.csv and econ-results.csv. https://creativecommons.org/licenses/by/4.0/",
      sha256: facts.sha256,
    },
  };
}

export function validateAdjusted(signals: Signal[], cutoff: string) {
  const seen = new Set<AdjustedFund>();
  for (const row of signals.filter(isAdjusted)) {
    const fund = row.issuerAdjusted?.fund;
    if (!fund || !ADJUSTED_FUNDS.includes(fund) || seen.has(fund) ||
        !isDeepStrictEqual(row, issuerAdjusted(fund, cutoff))) {
      throw Error("Invalid, expired or duplicated issuer comparison");
    }
    seen.add(fund);
  }
  return seen;
}
