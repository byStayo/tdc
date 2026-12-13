import {adjacent,dailyRuleWindow,nextRuleTarget} from "./daily-rule-window.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {newYorkDate} from "./time.ts";
import type {Signal,Snapshot} from "./types.ts";

export const repoUseId="nyfed-overnight-use-per-counterparty";
export const repoOriginalId="fred-RRPONTSYD";
export const repoCitation="https://www.newyorkfed.org/markets/desk-operations/reverse-repo";
export const repoTerms="https://www.newyorkfed.org/privacy/termsofuse";
const millions=(billions:number)=>Math.round(billions*1e9)/1e6;

/** The existing series reports the total. This comparison uses the Desk's
 * independently published participant counts for exactly the same operations. */
export function repoUseSignal(s:Signal,counts:number[],cutoff:string):Signal{
  const target=nextRuleTarget(cutoff),window=target?dailyRuleWindow(target):null;
  const a=s.series.at(-2),b=s.series.at(-1);
  const {url,observedAt,retrievedAt,releasedAt,sha256}=s.source;
  if(!window || cutoff<window.prior.closeAt || !a || !b || b.date!==window.prior.session ||
    a.date!==adjacent(b.date,-1)?.session || observedAt!==b.date ||
    s.status!=="available" || s.id!==repoOriginalId || s.family!=="liquidity" || s.unit!=="$bn" ||
    !s.instruments.includes("TLT") || s.directionalInstruments?.includes("TLT") || url!==repoCitation ||
    !rangeInstant(retrievedAt) || retrievedAt>cutoff || !rangeInstant(releasedAt) ||
    newYorkDate(releasedAt)!==b.date || releasedAt<=window.prior.openAt || releasedAt>retrievedAt ||
    !sha256 || !/^[a-f0-9]{64}$/.test(sha256) || /^0+$/.test(sha256) ||
    ![a,b].every(p=>p.value>0&&Number.isSafeInteger(Math.round(p.value*1e9))&&Math.round(p.value*1e9)/1e9===p.value) ||
    counts.length!==2 || !counts.every(n=>Number.isSafeInteger(n)&&n>0&&n<=1000))
    throw Error("Two matched overnight reverse repo operations are required");
  const series=[a,b].map(({date,value},i)=>({date,value:Number((millions(value)/counts[i]).toFixed(3))}));
  const before=series[0].value,current=series[1].value;
  return {
    id:repoUseId,family:"liquidity",instruments:["TLT"],directionalInstruments:[],
    title:"Overnight reverse repo use per counterparty",shortLabel:"Average reverse repo use",
    status:"available",
    summary:"Average accepted amounts "+(before===current?"were unchanged at $"+current:
      (current>before?"rose":"fell")+" from $"+before+" million to $"+current)+" million. "+
      (counts[0]===counts[1]?"Both operations accepted "+counts[1]+" counterparties.":
       "The number of accepted counterparties changed from "+counts[0]+" to "+counts[1]+"."),
    methodology:"The Daily Consensus divides total dollars accepted in each regular overnight Treasury reverse repo operation by the number of accepted counterparties. Compare two consecutive sessions to the nearest $1,000.",
    limitation:"Different firms can participate each day. The average cannot establish how a particular firm changed its use or the direction of long-term bonds.",
    source:{name:"New York Fed · Overnight reverse repo results",url:repoCitation,observedAt,retrievedAt,releasedAt,sha256,
      attribution:"© "+b.date.slice(0,4)+" Federal Reserve Bank of New York. Content from the New York Fed subject to the Terms of Use at newyorkfed.org.",
      usage:"A separate calculation by The Daily Consensus. No Fed endorsement. "+repoTerms,frequency:"business days"},
    metrics:[...[a,b].map(({date},i)=>({label:"Accepted counterparties",unit:"firms",date,value:counts[i]})),
      {label:"Mean accepted per counterparty",unit:"$m",date:b.date,value:current}],
    series,unit:"$m",staleAfterDays:7,scores:{daily:null,weekly:null,monthly:null},
  };
}
export function repoUseInput(snapshot:Snapshot,prior:string,openAt:string){
  const window=dailyRuleWindow(newYorkDate(openAt));
  if(!window || window.target.openAt!==openAt || window.prior.session!==prior ||
    snapshot.origin!=="prospective" || !rangeInstant(snapshot.issuedAt) ||
    snapshot.issuedAt<snapshot.cutoff || snapshot.issuedAt>=openAt)return null;
  const totals=snapshot.signals.filter(s=>s.id===repoOriginalId);
  const rows=snapshot.signals.filter(s=>s.id===repoUseId),s=rows[0];
  if(totals.length!==1 || rows.length!==1 || s.metrics.length!==3)return null;
  try{
    const calculated=repoUseSignal(totals[0],s.metrics.slice(0,2).map(m=>m.value),snapshot.cutoff);
    if(JSON.stringify(calculated)!==JSON.stringify(s))return null;
  }catch{return null;}
  const [before,after]=s.series;
  const candidate:-1|0|1=after.value>before.value?-1:after.value<before.value?1:0;
  return {sourceDate:prior,observedThrough:s.source.retrievedAt,anchor:s.id,inputs:[repoOriginalId,s.id],candidate};
}
