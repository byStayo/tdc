import { EPS_FACTS, EPS_REVIEWED } from "./issuer-eps-review.ts";
import { rangeInstant } from "./regular-session-range.ts";
import type { Signal } from "./types.ts";

export const EPS_ID = "tesla-earnings-per-share";

export function issuerEps(cutoff: string): Signal | null {
  if (!rangeInstant(cutoff)) throw Error("Invalid per-share earnings cutoff");
  const f = EPS_FACTS, last = f.quarters[2];
  if (cutoff < EPS_REVIEWED || Date.parse(cutoff) - Date.parse(last.periodEnd) > 150 * 86_400_000) return null;
  const gap = (r: {actualCents:number, meanCents:number}) => r.actualCents - r.meanCents;
  const compare = (v: number) => v ? `${Math.abs(v)}¢ ${v > 0 ? "above" : "below"}` : "in line with";
  const metrics = f.quarters.flatMap((q,i) => (["gaap","nonGaap"] as const).flatMap(key => {
    const label = `Q${i+1} ${key === "gaap" ? "GAAP" : "adjusted"}`;
    return [
      {label: label+" analyst mean", date:q.estimateDate, value:q[key].meanCents, unit:"¢"},
      {label: label+" inputs", date:q.estimateDate, value:q[key].inputs, unit:"estimates"},
      {label: label+" reported", date:q.periodEnd, value:q[key].actualCents, unit:"¢"},
    ];
  }));
  return {
    id:EPS_ID, title:"Tesla · Earnings per share", shortLabel:"Tesla EPS",
    family:"earnings", instruments:["SPY","QQQ"], status:"available", directionalInstruments:[],
    scores:{daily:null,weekly:null,monthly:null}, issuerEps:structuredClone(f),
    series:f.quarters.map(q=>({date:q.periodEnd,value:gap(q.gaap)})), metrics, unit:"¢", staleAfterDays:150,
    summary:`In the third quarter, Tesla reported ${last.gaap.actualCents}¢ per share under GAAP, ${compare(gap(last.gaap))} the analyst average. Its adjusted result was ${last.nonGaap.actualCents}¢, ${compare(gap(last.nonGaap))} the adjusted average.`,
    methodology:"Compare each result with the average in Tesla’s survey for the same quarter and accounting basis. Tesla reports diluted earnings per share. We checked both tables in the earnings release and confirmed GAAP earnings in the quarterly filing.",
    limitation:`Analysts may make different adjustments. Tesla accounted for ${(f.holdings.SPY.weightBp / 100).toFixed(2)}% of SPY and ${(f.holdings.QQQ.weightBp / 100).toFixed(2)}% of QQQ on September 30. We reviewed these figures after the results came out. They describe one company and carry no vote.`,
    source:{
      name:"Tesla Investor Relations · Quarterly analyst estimates", frequency:"quarterly",
      url:last.survey, observedAt:last.periodEnd, releasedAt:new Date(f.lastFiledAt).toISOString(),
      vintageAt:new Date(f.holdings.QQQ.acceptedAt).toISOString(),
      retrievedAt:new Date(f.checkedAt).toISOString(), approvedAt:EPS_REVIEWED,
      attribution:"The Daily Consensus calculations from Tesla’s company-compiled analyst surveys, earnings releases, quarterly filings and SEC fund holdings.",
      usage:"Issuer comparison only. No directional score or historical forecast.",
      sha256:f.sha256,
    },
  };
}
