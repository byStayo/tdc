import { resolve } from "node:path";
import { EOD_REVIEW_DAYS } from "./december-price-review.ts";
import { digest } from "./history.ts";
import type { compareSourceAgreement } from "./price-source-agreement.ts";
import { RANGE_FUNDS, rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

export const PRICE_REVIEW_METHOD="three-daily-sources-and-nasdaq-executions-v1";
export const REVIEW_FOLDER=".consensus/private-research/2026-12-etf-source-review";
type Comparison = ReturnType<typeof compareSourceAgreement>;
type Record = {method:string;from:string;through:string;checks:{result:Comparison}[]};
type Attestation = {method:string;sha256:string;checkedAt:string};
const count=(n:number,total:number)=>Number.isSafeInteger(n) && n>=0 && n<=total;

// Project only verified numerical counts. A fixed source comparison is never a
// live availability check, an issuer approval, or a directional backtest.
export function privatePriceSummary(report:Record, stamp:Attestation, asOf:string){
  const days=EOD_REVIEW_DAYS;
  if(!rangeInstant(asOf) || !rangeInstant(stamp.checkedAt) || stamp.checkedAt>asOf ||
     stamp.method!==PRICE_REVIEW_METHOD || report.method!==stamp.method || digest(report)!==stamp.sha256 ||
     report.from!==days[0] || report.through!==days.at(-1) || stamp.checkedAt<=report.through ||
     !Array.isArray(report.checks) || report.checks.length!==RANGE_FUNDS.length)throw Error("Private price replay differs");
  const rows=report.checks.map(({result:r},i)=>{
    const nasdaq=r.fund==="QQQ" || r.fund==="TLT";
    if(r.fund!==RANGE_FUNDS[i] || r.sessions!==days.length || r.eligibleForTraining!==false || r.settlements!==0 ||
       r.weekly.checked!==17 || r.monthly.checked!==1 || r.withinLimits+r.exceptions.length!==days.length ||
       ![r.equalDailyOpens,r.equalDailyCloses,r.withinLimits].every(x=>count(x,days.length)) ||
       !count(r.weekly.withinLimits,17) || !count(r.monthly.withinLimits,1) ||
       !r.exceptions.every(x=>days.includes(x.session)) || !r.payments.every(x=>days.includes(x.session) && typeof x.basisMatches==="boolean") ||
       nasdaq!==!!r.listing || (r.listing && (r.listing.checked!==16 || !count(r.listing.matched,16) ||
         r.listing.shortVolumeMatched!==true || r.listing.openingExecutionsVerified!==0)))throw Error("Invalid private price counts");
    return {fund:r.fund, daily:r.withinLimits, weekly:r.weekly.withinLimits, monthly:r.monthly.withinLimits,
      opens:r.equalDailyOpens,closes:r.equalDailyCloses,listing:r.listing?.matched??null,
      exceptions:r.exceptions.map(e=>e.session),payments:r.payments.filter(p=>p.basisMatches).map(p=>p.session)};
  });
  return {from:report.from,through:report.through,rows};
}

export async function privatePriceStatus(root:string,asOf:string){
  const folder=resolve(root,REVIEW_FOLDER);
  const stamp=await readResearchReceipt<Attestation>(resolve(folder,"last-daily-replay.json"));
  if(!stamp)return null;
  const report=await readResearchReceipt<Record>(resolve(folder,"daily-comparison-v1.json"));
  if(!report)throw Error("Missing private comparison");
  return privatePriceSummary(report,stamp,asOf);
}
