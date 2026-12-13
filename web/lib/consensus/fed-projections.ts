import {isDeepStrictEqual} from "node:util";
import {newYorkTimestamp} from "./time.ts";
import {INSTRUMENTS,type Signal,type Snapshot} from "./types.ts";

export const FED_PROJECTIONS="fomc-projections-revisions";
export const projectionCalendar="https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
export const projectionDocument=(date:string)=>
  "https://www.federalreserve.gov/monetarypolicy/fomcprojtabl"+date.replaceAll("-","")+".htm";
export const releaseTime=(date:string)=>newYorkTimestamp(date.replaceAll("-","")+"T140000");
// Use tenths of a percent for published medians. Preserve the extra two
// decimals on individual policy dots until after taking the median.
export type Projections={
  date:string; gdp:number; unemployment:number; pce:number; core:number; funds:number;
  dots:[thousandths:number,count:number][];
};
export type ProjectionEvidence={previous:Projections; current:Projections; nextDate:string; target:number};
const instant=(s:string)=>typeof s==="string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s;
const quarter=(s:string)=>Number(s.slice(0,4))*4+Number(s.slice(5,7))/3;
const numbered=["gdp","unemployment","pce","core","funds"] as const;

export function dotMedian(dots:Projections["dots"]) {
  const rates:number[]=[];
  let last=Infinity;
  if(!Array.isArray(dots) || dots.length>19) throw Error("Invalid FOMC distribution");
  for (const pair of dots) {
    if(!Array.isArray(pair) || pair.length!==2 || !pair.every(Number.isSafeInteger) ||
       pair[0]>=last || pair[0]<0 || pair[0]>30000 || pair[0]%125 || pair[1]<1 || pair[1]>19)
      throw Error("Unexpected FOMC rate or participant count");
    last=pair[0];
    for(let i=0;i<pair[1];i++) rates.push(last);
  }
  if(rates.length<10 || rates.length>19) throw Error("Incomplete FOMC distribution");
  const lower=rates[Math.floor((rates.length-1)/2)],upper=rates[Math.floor(rates.length/2)];
  return Math.round((lower+upper)/200);
}

function validateLevels(p:Projections) {
  if(Object.keys(p).sort().join()!=="core,date,dots,funds,gdp,pce,unemployment" ||
    numbered.some(key=>!Number.isSafeInteger(p[key]) || p[key]<-400 || p[key]>500) ||
    p.unemployment<0 || p.funds!==dotMedian(p.dots))
    throw Error("Inconsistent FOMC projections");
}
export function projectionSignal(e:ProjectionEvidence,retrievedAt:string,sha256:string,cutoff:string):Signal {
  const {previous:a,current:b,target,nextDate}=e;
  const dates=[a.date,b.date,nextDate];
  if(Object.keys(e).sort().join()!=="current,nextDate,previous,target" ||
     dates.some((d,i)=>!/^\d{4}-(03|06|09|12)-\d\d$/.test(d) || !releaseTime(d) ||
       (i>0 && quarter(d)-quarter(dates[i-1])!==1)) ||
     target!==Number(b.date.slice(0,4))+1 || !instant(cutoff) || !instant(retrievedAt) ||
     releaseTime(b.date)!>retrievedAt || retrievedAt>cutoff || releaseTime(nextDate)!<=cutoff ||
     !/^[a-f0-9]{64}$/.test(sha256)) throw Error("Invalid FOMC projection period or delivery");
  validateLevels(a);
  validateLevels(b);
  const labels=["Real GDP growth","Unemployment rate","PCE inflation","Core PCE inflation","Federal funds rate"];
  const delta=(b.funds-a.funds)*10;
  const change=delta===0?"held steady at":(delta>0?"rose ":"fell ")+Math.abs(delta)+" basis points to";
  const metrics=numbered.map((key,i)=>({label:labels[i]+" revision for "+target,
    date:b.date,unit:"bp",value:10*(b[key]-a[key])}));
  return {id:FED_PROJECTIONS,family:"rates",title:"Federal Reserve projections for "+target,
    shortLabel:"Fed projections",instruments:[...INSTRUMENTS],directionalInstruments:[],status:"available",
    summary:"The median projection for the federal funds rate at the end of "+target+" "+change+" "+
      (b.funds/10).toFixed(1)+"%. Participants projected "+(b.core/10).toFixed(1)+"% core inflation at the median.",
    methodology:"Compare consecutive Federal Reserve projections for the same year. Growth and inflation run from fourth quarter to fourth quarter. Unemployment is a fourth-quarter average. The rate is the year-end target or range midpoint. Each change uses the published medians.",
    limitation:"Participants report their own views. A projection carries no commitment from the committee and gives no probability of an ETF price move.",
    series:[{date:b.date,value:delta}],unit:"bp",metrics,fedProjections:e,staleAfterDays:112,
    scores:{daily:null,weekly:null,monthly:null},
    source:{name:"Federal Reserve Board · Summary of Economic Projections",url:projectionDocument(b.date),
      retrievedAt,observedAt:b.date,releasedAt:releaseTime(b.date),frequency:"Quarterly",
      attribution:"Board of Governors of the Federal Reserve System.",
      usage:"Median revisions calculated by The Daily Consensus. Each funds rate is checked against individual projections.",sha256}};
}

export function validateProjections(signals:Signal[],cutoff:string) {
  const rows=signals.filter(s=>s.id===FED_PROJECTIONS || s.fedProjections!==undefined);
  if(!rows.length)return;
  const [s]=rows;
  if(rows.length!==1 || !s.fedProjections || !isDeepStrictEqual(s,
      projectionSignal(s.fedProjections,s.source.retrievedAt,s.source.sha256!,cutoff)))
    throw Error("Changed FOMC summary, period or vote");
}

export function replaceProjections(snapshot:Snapshot,row:Signal|null) {
  if(row && row.id!==FED_PROJECTIONS)throw Error("Unexpected FOMC signal");
  const signals=[...snapshot.signals.filter(s=>s.id!==FED_PROJECTIONS),...(row?[row]:[])];
  validateProjections(signals,snapshot.cutoff);
  return {...snapshot,signals,sourcesAttempted:snapshot.sourcesAttempted+1};
}
