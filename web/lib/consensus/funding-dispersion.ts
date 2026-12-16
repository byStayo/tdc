import {createHash} from "node:crypto";
import {publicDate} from "../public-normalization.ts";
import {extendedResearchSession,extendedResearchSessions} from "./extended-research-calendar.ts";
import {isFullKibotSession} from "./kibot.ts";
import {newYorkTimestamp} from "./time.ts";

export const fundingDates=Object.freeze(extendedResearchSessions("2022-01-03","2026-11-02"));
export type FundingTuple=[target:string,prior:string,effrEffective:string,control:number,candidate:number];
export const fundingFeatureHash="cf30a53e4e4beabd36c3057c97b45facace691a9a26d1d780db9acdf1dde9255";
const start="2021-12-20",end="2026-10-30";
const header="KEY,FREQ,BENCHMARK_ITEM,DATA_TYPE_EST,TIME_PERIOD,OBS_VALUE";
const item="EU000A2X2A25";
const flags=["CM","R25","R75","RP"] as const;
type Field=(typeof flags)[number];

function rate(x:unknown){
  if(typeof x!=="number" || !Number.isFinite(x) || Math.abs(x)>50 || Math.round(x*100)/100!==x)
    throw Error("Invalid funding percentile");
  return Math.round(x*100);
}
function width(lower:number,upper:number) {
  if(lower>upper) throw Error("Crossed funding percentiles");
  return lower-upper;
}
function day(value:string) {
  if(typeof value!=="string" || value<start || value>end || publicDate(value)!==value ||
     [0,6].includes(new Date(value).getUTCDay())) throw Error("Invalid funding effective date");
  return value;
}

export function euroFunding(raw:string) {
  const [head,...rows]=raw.trimEnd().split(/\r?\n/);
  if(head!==header || rows.length!==4984) throw Error("Wrong ECB schema or input dates");
  const data=new Map<string,Map<Field,number>>();
  for(const line of rows) {
    const [key,freq,id,f,date,text,...rest]=line.split(",");
    const field=f as Field;
    if(rest.length || !flags.includes(field) || key!==["EST","B",item,field].join(".") ||
       freq!=="B" || id!==item || !/^-?\d+(?:\.\d{1,2})?$/.test(text)) throw Error("Invalid ECB cell");
    const effective=day(date);
    const readings=data.get(effective)??new Map<Field,number>();
    if(readings.has(field)) throw Error("Repeated ECB percentile or flag");
    if((field==="RP" && text!=="0") || (field==="CM" && text!==(date==="2021-12-31"?"1":"0")))
      throw Error("ECB contingency or replacement changed");
    readings.set(field,rate(Number(text)));
    data.set(effective,readings);
  }
  if(data.size!==1246) throw Error("Wrong ECB daily coverage");
  const values=new Map<string,number>();
  for(const [effective,row] of data){
    if(row.size!==4) throw Error("Incomplete ECB date");
    // Never use the pre-study contingency as an ordinary observation.
    if(row.get("CM")===0 && row.get("RP")===0) values.set(effective,width(row.get("R25")!,row.get("R75")!));
  }
  return values;
}

export function domesticFunding(raw:string) {
  const rows=JSON.parse(raw).refRates;
  if(!Array.isArray(rows) || rows.length!==1221) throw Error("Wrong EFFR coverage");
  const values=new Map<string,number>();
  for(const r of rows) {
    const date=day(r.effectiveDate);
    if(r.type!=="EFFR" || r.revisionIndicator!=="" || values.has(date))
      throw Error("Wrong, repeated or revised EFFR distribution");
    const ordered=[r.percentPercentile1,r.percentPercentile25,r.percentRate,r.percentPercentile75,r.percentPercentile99].map(rate);
    if(ordered.some((v,i)=>i>0 && ordered[i-1]>v)) throw Error("EFFR distribution out of order");
    values.set(date,width(ordered[1],ordered[3]));
  }
  return values;
}

const previous=(days:string[])=>new Map(days.slice(1).map((date,i)=>[date,days[i]]));
export const fundingCutoff=(date:string)=>newYorkTimestamp(date.replaceAll("-","")+"T074800")!;
// Frankfurt is UTC+1 or UTC+2. Use the later possible UTC instant for the
// 09:00 final release in every season. Neither today's rate nor an actual
// arrival time can be inferred from the historical observation calendar.
export function fundingClock(target:string,prior:string,effective:string) {
  const cutoff=fundingCutoff(target);
  const calendar=extendedResearchSession(target);
  const yesterday=extendedResearchSession(prior);
  const revision=newYorkTimestamp(prior.replaceAll("-","")+"T143000");
  if(!calendar || !yesterday || !cutoff || !revision || effective>=prior || prior>=target ||
     ![calendar,yesterday].every(s=>isFullKibotSession(s.openAt,s.closeAt)) ||
     revision>=yesterday.closeAt || yesterday.closeAt>=cutoff ||
     target+"T08:00:00.000Z">=cutoff || cutoff>=calendar.openAt)
    throw Error("Funding observation missed its release cutoff");
  return cutoff;
}

export function fundingTuples(euro:string,us:string) {
  const eu=euroFunding(euro),fed=domesticFunding(us);
  // November 2 was a TARGET day. Do not read the rates effective on it.
  const euBefore=previous([...eu.keys(),"2026-11-02"].sort());
  const usBefore=previous([...fed.keys()].sort());
  const dates:FundingTuple[]=[];
  let short=0,closed=0,fedClosed=0;
  for(let i=1;i<fundingDates.length;i++){
    const target=fundingDates[i],prior=fundingDates[i-1];
    if([prior,target].some(d=>{
      const s=extendedResearchSession(d)!;
      return !isFullKibotSession(s.openAt,s.closeAt);
    })){short++;continue;}
    if(euBefore.get(target)!==prior){closed++;continue;}
    const effective=usBefore.get(prior);
    if(!effective){fedClosed++;continue;}
    fundingClock(target,prior,effective);
    dates.push([target,prior,effective,fed.get(effective)!,eu.get(prior)!]);
  }
  const hash=createHash("sha256").update(JSON.stringify(dates)).digest("hex");
  if(hash!==fundingFeatureHash || dates.length!==1135 || short!==18 || closed!==51 || fedClosed!==8)
    throw Error("Funding input window or timing differs from the frozen feature manifest");
  return {dates,hash,short,closed,fedClosed};
}
