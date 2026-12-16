import {isDeepStrictEqual} from "node:util";
import {publicDate} from "../public-normalization.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {newYorkDate} from "./time.ts";
import type {Signal,Snapshot} from "./types.ts";

export const BUYBACK_ID="treasury-20-30-year-buybacks";
export const BUYBACK_DOCS="https://www.treasurydirect.gov/research-center/history-of-marketable-securities/buybacks/";
const age=86_400_000;
const maxAge=60;
export type Buyback={date:string;settled:string;offered:number;accepted:number;cap:number;eligible:number;count:number};
const value=(n:number)=>Number.isSafeInteger(n)&&n>0&&n%1_000_000===0;
const validDate=(s:string)=>typeof s==="string" && /^\d{4}-\d\d-\d\d$/.test(s) && publicDate(s)===s;
const rate=(b:Buyback)=>100*b.accepted/b.offered;
const fixed=(n:number)=>Number(n.toFixed(2)) || 0;
export function buybackChange(old:Buyback,recent:Buyback,stamp:{retrievedAt:string;sha256:string},cutoff:string):Signal{
  if(!rangeInstant(cutoff) || !rangeInstant(stamp.retrievedAt) || stamp.retrievedAt>cutoff ||
     !/^[a-f0-9]{64}$/.test(stamp.sha256) || [old,recent].some(b=>
       !validDate(b.date) || !validDate(b.settled) || !exchangeSession(b.date) || !exchangeSession(b.settled) ||
       b.date>=b.settled || b.settled>newYorkDate(stamp.retrievedAt) ||
       Date.parse(b.settled)-Date.parse(b.date)>7*age ||
       ![b.accepted,b.offered,b.cap].every(value) || b.accepted>Math.min(b.cap,b.offered) ||
       !Number.isSafeInteger(b.count)||!Number.isSafeInteger(b.eligible)||b.count<1||b.count>b.eligible||b.eligible>100) ||
     old.date>=recent.date || old.settled>recent.date || old.cap!==recent.cap ||
     Date.parse(recent.date)-Date.parse(old.date)>120*age ||
     Date.parse(cutoff)-Date.parse(recent.date)>maxAge*age)
    throw Error("Inconsistent, stale or unsettled long Treasury buybacks");
  const fields=(b:Buyback)=>[
    {label:"Offered par",value:b.offered,unit:"USD",date:b.date},
    {label:"Accepted par",value:b.accepted,unit:"USD",date:b.date},
    {label:"Operation cap",value:b.cap,unit:"USD",date:b.date},
    {label:"Eligible securities",value:b.eligible,unit:"issues",date:b.date},
    {label:"Accepted securities",value:b.count,unit:"issues",date:b.date},
    {label:"Share accepted",value:fixed(rate(b)),unit:"%",date:b.date},
    {label:"Settled par",value:b.accepted,unit:"USD",date:b.settled},
  ];
  const delta=fixed(rate(recent)-rate(old));
  return {
    id:BUYBACK_ID,family:"liquidity",title:"Treasury buybacks · 20 to 30 years",shortLabel:"Long-bond buybacks",
    instruments:["TLT"],directionalInstruments:[],status:"available",scores:{daily:null,weekly:null,monthly:null},
    staleAfterDays:maxAge,unit:"pp",series:[{date:recent.date,value:delta}],metrics:[...fields(old),...fields(recent)],
    summary:"Treasury accepted "+rate(recent).toFixed(2)+"% of par offered on "+recent.date+
      " in its long-bond liquidity operation, compared with "+rate(old).toFixed(2)+"% on "+old.date+
      ". It accepted offers on "+recent.count+" of "+recent.eligible+" eligible securities.",
    methodology:"For the two most recent 20- to 30-year nominal coupon liquidity operations, divide par accepted by par offered and compare the percentages before rounding. Require the same limit, the final eligible issues and every security’s reported result.",
    limitation:"A larger offer volume can reduce this ratio. It measures the Treasury’s take-up of offers. Seller identities, TLT transactions and the effect on bond prices are unknown.",
    source:{name:"US Treasury · Buyback operations",url:BUYBACK_DOCS,observedAt:recent.date,releasedAt:null,...stamp,
      frequency:"per operation",attribution:"The Daily Consensus calculations from US Treasury Fiscal Data, final announcements and buyback results.",
      usage:"Public Treasury statistics. The announcement clock precedes results. Collection and settlement dates are checked independently."},
  };
}
export function validateBuyback(signals:Signal[],cutoff:string){
  const matches=signals.filter(s=>s.id===BUYBACK_ID||s.source.url===BUYBACK_DOCS);
  if(!matches.length)return;
  const [s]=matches;
  if(matches.length!==1||s.metrics.length!==14)throw Error("Missing or duplicate Treasury comparison");
  const unpack=(n:number)=>{
    const [offered,accepted,cap,eligible,count,,settled]=s.metrics.slice(n,n+7);
    return {date:offered.date,settled:settled.date,offered:offered.value,accepted:accepted.value,
      cap:cap.value,eligible:eligible.value,count:count.value};
  };
  const expected=buybackChange(unpack(0),unpack(7),{sha256:s.source.sha256!,retrievedAt:s.source.retrievedAt},cutoff);
  if(!isDeepStrictEqual(expected,s))throw Error("Changed Treasury result or comparison");
}
export function replaceBuyback(snapshot:Snapshot,row:Signal|null){
  if(row && row.id!==BUYBACK_ID)throw Error("Unexpected buyback observation");
  const signals=[...snapshot.signals.filter(s=>s.id!==BUYBACK_ID),...(row?[row]:[])];
  validateBuyback(signals,snapshot.cutoff);
  return {...snapshot,signals,sourcesAttempted:snapshot.sourcesAttempted+1};
}
