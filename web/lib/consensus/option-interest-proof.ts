import {isDeepStrictEqual} from "node:util";
import {originalReportUrl, STUDY_CONTRACTS, STUDY_ETFS} from "./cftc-release-clocks.ts";
import {termNames} from "./futures-accounts.ts";
import type {FuturesPrint} from "./futures-evidence.ts";
import {validateFuturesOptions} from "./futures-options.ts";
import {combinedReportUrl} from "./option-report-url.ts";
import {originalInstant,replayPublicOriginal,retainPublicOriginal} from "./public-original-receipt.ts";
import {publicText,type Fetcher} from "./public-source.ts";
import type {Signal} from "./types.ts";

const codes=[...Object.values(STUDY_CONTRACTS),"043602"];
const stamp=(date:string)=>new Date(date+"T12:00:00Z").toLocaleDateString("en-US",{
  month:"long",day:"numeric",year:"numeric",timeZone:"UTC",
});
const dates=["previous","current"] as const;
const sample=(signals:Signal[])=>signals.filter(s=>s.id.startsWith("tff-options-")&&s.series.length===2);

function amount(value:string) {
  if(!/^-?(?:0|[1-9]\d{0,2}(?:,\d{3})*)$/.test(value)||value==="-0")throw Error("Invalid printed interest");
  const n=Number(value.replaceAll(",",""));
  if(!Number.isSafeInteger(n))throw Error("Unsafe printed total");
  return n;
}

export function printedInterest(text:string,day:string,combined:boolean,code:string) {
  const type=combined?"Options and Futures Combined":"Futures Only";
  const sections=text.replaceAll("\r\n","\n").split("Traders in Financial Futures - "+type+" Positions as of ");
  sections.shift();
  const matches=sections.filter(s=>s.includes("CFTC Code #"+code));
  if(matches.length!==1||matches[0].split("\n")[0].trim()!==stamp(day))throw Error("Missing dated CFTC contract");
  const fund=STUDY_ETFS.find(f=>STUDY_CONTRACTS[f]===code);
  const identity=fund?termNames[fund].join(" "):code==="043602"?"UST 10Y NOTE - CHICAGO BOARD OF TRADE "+termNames.TLT[1]:null;
  const [head,body,more]=matches[0].split("CFTC Code #");
  if(!identity||more!==undefined||head.trim().split("\n").at(-1)!.trim().replace(/\s+/g," ")!==identity)
    throw Error("Different printed market or units");
  const row=/^([0-9A-Z]{6}) +Open Interest is +([\d,]+) *\nPositions *\n[^\n]+\n\s*Changes from: +([A-Za-z]+ \d{1,2}, \d{4}) +Total Change is: +(-?[\d,]+) *\n/.exec(body);
  if(!row||row[1]!==code||amount(row[2])<=0)throw Error("Unusable printed interest");
  return {interest:amount(row[2]),earlier:row[3],delta:amount(row[4])};
}

function documents(signals:Signal[],cutoff:string){
  const received=signals.filter(s=>s.optionInterestReports!==undefined);
  const entries=sample(signals);
  if(!entries.length&&!received.length)return;
  const reports=entries[0]?.optionInterestReports;
  const futures=signals.find(s=>s.id==="cftc-13874A-asset")?.futuresAccounts;
  if(!futures||entries.length!==codes.length||received.length!==entries.length||
    !Array.isArray(reports)||reports.length!==2||reports[0]?.sha256===reports[1]?.sha256)
    throw Error("CFTC interest needs both weeks in both formats for all contracts");
  for(const code of codes){
    const item=entries.find(s=>s.id==="tff-options-"+code);
    if(!item||!isDeepStrictEqual(item.optionInterestReports,reports)||
       item.source.sha256!==entries[0].source.sha256||item.source.retrievedAt!==entries[0].source.retrievedAt)
      throw Error("Mixed option interest comparisons");
    validateFuturesOptions(item);
    for(const [i,kind] of dates.entries()){
      const proof=reports[i];
      if(!proof||!isDeepStrictEqual(Object.keys(proof).sort(),["date","retrievedAt","sha256"])||
        proof.date!==futures[kind].date||proof.date!==item.series[i].date||
        !originalInstant(proof.retrievedAt)||proof.retrievedAt<item.source.retrievedAt||
        proof.retrievedAt>cutoff||!/^[0-9a-f]{64}$/.test(proof.sha256))throw Error("Bad options receipt");
    }
  }
  return {reports,futures,entries};
}

export function validateOptionPrints(signals:Signal[],cutoff:string){documents(signals,cutoff);}

export async function verifyOptionPrints(root:string,signals:Signal[],cutoff:string){
  const sources=documents(signals,cutoff);
  if(!sources)return;
  const {entries,reports,futures}=sources;
  for(const combined of [false,true]){
    const pair=await Promise.all(dates.map((key,i)=>{
      const r=combined?reports[i]:futures[key];
      return replayPublicOriginal(root,combined?"cftc-option-print":"cftc-print",
        combined?combinedReportUrl(r.date):originalReportUrl(r.date),{sourceHash:r.sha256,receivedAt:r.retrievedAt});
    }));
    for(const item of entries){
      const [prior,latest]=pair.map((text,i)=>printedInterest(text,item.series[i].date,combined,item.id.slice(12)));
      const column=combined?2:1;
      if(prior.interest!==item.metrics[column].value||latest.interest!==item.metrics[column+3].value||
          latest.earlier!==stamp(item.series[0].date)||latest.interest-prior.interest!==latest.delta)
        throw Error("CFTC printed and electronic open interest differ");
    }
  }
}

export async function attachOptionPrints(root:string,signals:Signal[],items:Signal[],fetcher:Fetcher){
  if(items.length!==codes.length||sample(items).length!==codes.length)throw Error("Incomplete weekly options table");
  const anchor=signals.find(s=>s.id==="cftc-13874A-asset")?.futuresAccounts;
  if(!anchor)throw Error("No printed futures-only record");
  const reports:FuturesPrint[]=[];
  for(const key of dates){
    const date=anchor[key].date;
    if(items.some(s=>s.series[reports.length]?.date!==date))throw Error("CFTC releases not aligned");
    const url=combinedReportUrl(date);
    const doc=await publicText(url,fetcher);
    await retainPublicOriginal(root,"cftc-option-print",url,doc);
    reports.push({date,sha256:doc.sha256,retrievedAt:doc.retrievedAt});
  }
  const updated=items.map(s=>({...s,optionInterestReports:reports}));
  await verifyOptionPrints(root,[...signals,...updated],new Date().toISOString());
  return updated;
}

export function latestOnly(items:Signal[]) {
  return items.map(s=>s.series.length!==2?s:{...s,series:s.series.slice(-1),metrics:s.metrics.slice(-3),optionInterestReports:undefined});
}
