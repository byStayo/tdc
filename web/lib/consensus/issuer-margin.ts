import { isDeepStrictEqual } from "node:util";
import { MARGIN_FACTS, MARGIN_REVIEWED } from "./issuer-margin-review.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { INSTRUMENTS, type Instrument, type Signal, type Snapshot } from "./types.ts";
import { EPS_ID, issuerEps } from "./issuer-eps.ts";
import { isAdjusted, validateAdjusted } from "./issuer-adjusted.ts";

export const MARGIN_ID = "tesla-operating-margin";
const pending = "earnings-expectations";
const day = 86_400_000;
const iso = (stamp:string) => new Date(stamp).toISOString();
const pct = (tenths:number) => (tenths / 10).toFixed(1) + "%";

export function issuerMargin(cutoff:string):Signal|null {
  if (!rangeInstant(cutoff)) throw Error("Invalid earnings cutoff");
  if (cutoff < MARGIN_REVIEWED) return null;
  const f = MARGIN_FACTS, last = f.quarters[2];
  if (Date.parse(cutoff) - Date.parse(last.periodEnd) > 150 * day) return null;
  const series = f.quarters.map(row=>({
    date:row.periodEnd, value:10 * (row.actualTenths - row.expectedTenths),
  }));
  const size = (instrument:keyof typeof f.holdings) => (f.holdings[instrument].weightBp / 100).toFixed(2) + "%";
  const metrics = f.quarters.flatMap((q,i)=>[
    {label:`Q${i+1} mean estimate`,date:q.estimateDate,value:q.expectedTenths/10,unit:"%"},
    {label:`Q${i+1} contributors`,date:q.estimateDate,value:q.contributors,unit:"estimates"},
    {label:`Q${i+1} reported margin`,date:q.periodEnd,value:q.actualTenths/10,unit:"%"},
  ]);
  return {
    id:MARGIN_ID, title:"Tesla · Operating margin versus expectations", shortLabel:"Tesla earnings",
    family:"earnings", instruments:["SPY","QQQ"], status:"available",
    scores:{daily:null,weekly:null,monthly:null}, directionalInstruments:[],
    series, metrics, unit:"bp", staleAfterDays:150, issuerMargin:structuredClone(f),
    summary:`Tesla’s third-quarter operating margin was ${pct(last.actualTenths)}. The average of ${last.contributors} analyst estimates published October 19 was ${pct(last.expectedTenths)}. Tesla made up ${size("SPY")} of SPY and ${size("QQQ")} of QQQ on September 30.`,
    methodology:"Use the average for the quarter in Tesla’s analyst survey. Confirm the results date in Form 8-K. Divide consolidated operating income by revenue for the same three months in Form 10-Q. Compare both percentages at the survey’s precision of one decimal place. One percentage point equals 100 basis points.",
    limitation:"These are results for one company. We checked the surveys after the announcements. The September holdings were filed in November and may have changed. This comparison cannot enter an earlier forecast.",
    source:{
      name:"Tesla Investor Relations · Q3 analyst estimates",frequency:"quarterly",
      url:"https://ir.tesla.com/press-release/earnings-consensus-third-quarter-2026",
      observedAt:last.periodEnd, releasedAt:iso(last.reported.acceptedAt),
      vintageAt:iso(f.holdings.QQQ.acceptedAt), retrievedAt:iso(f.checkedAt), approvedAt:MARGIN_REVIEWED,
      attribution:"The Daily Consensus calculations from Tesla’s company-compiled analyst estimates, quarterly SEC filings and the funds’ September Forms N-PORT.",
      usage:"Company comparison only. No fund-wide earnings estimate or directional score.",
      sha256:f.sha256,
    },
  };
}

function uncovered(tesla:boolean, adjusted:Signal[]) {
  const covered = new Set<Instrument>(adjusted.flatMap(row => row.instruments));
  if (tesla) {
    covered.add("SPY");
    covered.add("QQQ");
  }
  return INSTRUMENTS.filter(fund=>!covered.has(fund));
}

export function hasEarningsComparison(signal: Signal) {
  return signal.id === MARGIN_ID || signal.id === EPS_ID || isAdjusted(signal);
}

export function validateIssuerMargin(signals:Signal[],cutoff:string) {
  const rows=signals.filter(s=>s.id===MARGIN_ID || s.issuerMargin!==undefined);
  const eps=signals.filter(s=>s.id===EPS_ID || s.issuerEps!==undefined);
  if (eps.length>1 || (eps.length && !isDeepStrictEqual(eps[0],issuerEps(cutoff))))
    throw Error("Invalid quarterly EPS comparison or fund scope");
  const adjusted=signals.filter(isAdjusted);
  const gaps=signals.filter(s=>s.id===pending);
  if (!rows.length && !eps.length && !adjusted.length) {
    if (cutoff >= MARGIN_REVIEWED && gaps.some(g=>!isDeepStrictEqual(g.instruments,INSTRUMENTS)))
      throw Error("Missing evidence for reported earnings");
    return;
  }
  validateAdjusted(signals,cutoff);
  if (rows.length>1 || (rows.length && !isDeepStrictEqual(rows[0],issuerMargin(cutoff))) || gaps.length!==1 ||
      gaps[0].status!=="unavailable" || !isDeepStrictEqual(gaps[0].instruments,uncovered(!!rows.length || !!eps.length,adjusted)))
    throw Error("Invalid issuer margin, scope or earnings coverage");
}

/** Rebuild coverage after the daily panel restores the gap. Failed sources drop independently. */
export function replaceIssuerMargin(snapshot:Snapshot, row:Signal|null, adjusted:Signal[] = [], eps:Signal|null = null) {
  const raw=snapshot.signals.filter(s=>!hasEarningsComparison(s));
  const gap=raw.find(s=>s.id===pending);
  if (!gap || gap.status!=="unavailable" || (row && row.id!==MARGIN_ID) || (eps && eps.id!==EPS_ID) || !adjusted.every(isAdjusted))
    throw Error("Expected the pending earnings comparison");
  const instruments=uncovered(!!row || !!eps,adjusted);
  const signals = raw.map(s=>s.id===pending ? {...s,instruments} : s);
  if (row) signals.push(row);
  if (eps) signals.push(eps);
  signals.push(...adjusted);
  validateIssuerMargin(signals,snapshot.cutoff);
  const collectionErrors=snapshot.collectionErrors.filter(s=>!s.startsWith(pending+":") && !s.startsWith(MARGIN_ID+":")
    && !s.startsWith(EPS_ID+":") && !s.startsWith("holding-adjusted-eps-"));
  collectionErrors.push(pending+": "+instruments.join(", ")+". "+gap.summary);
  return {...snapshot,signals,collectionErrors,sourcesAttempted:snapshot.sourcesAttempted+1+adjusted.length+Number(!!eps)};
}
