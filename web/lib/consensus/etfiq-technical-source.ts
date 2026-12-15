import {createHash} from "node:crypto";
import {INTERNATIONAL_FUNDS} from "./international-identity.ts";
import type {TrendFund} from "./etfiq-technical-panel.ts";
import {lstat} from "node:fs/promises";
import {dirname,join} from "node:path";
import {setTimeout as pause} from "node:timers/promises";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {etfiqTechnicals,hasTechnical,technicalPage,trendMethod,validTechnical} from "./etfiq-technicals.ts";
import {readTechnicalFund,trendDates,validateTechnicalPage,type TrendReading} from "./etfiq-technical-reader.ts";
import {etfiqLicenseSha,etfiqPolicyText} from "./paired-flow-source.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {regularChartExpiry} from "./regular-chart.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {RANGE_FUNDS,rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import type {Signal} from "./types.ts";

const version="etfiq-daily-technical-v1";
const dataURL=(fund:TrendFund)=>"https://etfiq.com/data/trend/"+fund+".json";
export const trendURLs=(funds:readonly TrendFund[])=>["https://etfiq.com/license/",trendMethod,
  ...funds.flatMap(f=>[dataURL(f),technicalPage(f)+"index.json"])];
export const technicalSources=trendURLs(RANGE_FUNDS);
export const technicalMethodHash="42ebe2dc4719d650a4f1db65057affbcad75740c15252db851ec6ddde42c1631";
export type Proof={url:string;sha256:string;at:string};
type Inputs={version:typeof version;session:string;license:string;policy:string;sources:Proof[];readings:TrendReading[]};
export type TechnicalReceipt={data:Inputs;sha256:string};
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const digest=(s:unknown)=>hash(JSON.stringify(s));
const now=()=>new Date().toISOString();
const keys=(v:object,names:string[])=>isDeepStrictEqual(Object.keys(v).sort(),names);
export function technicalFile(root:string,session:string){
  if(!/^\d{4}-\d\d-\d\d$/.test(session))throw Error("Invalid technical date");
  return join(root,".consensus/private-research",version,session+".json");
}

export function validTrendSources(d:Pick<Inputs,"license"|"policy"|"session"|"sources">,
  urls:readonly string[],session:string,cutoff:string){
  trendDates(session);
  return !(!rangeInstant(cutoff)||d.license!==etfiqLicenseSha||d.policy!==technicalMethodHash||d.session!==session||
    !Array.isArray(d.sources)||d.sources.length!==urls.length||
    new Set(d.sources.map(x=>x.sha256)).size!==d.sources.length||
    !d.sources.every((s,i)=>keys(s,["at","sha256","url"])&&s.url===urls[i]&&
      typeof s.sha256==="string"&&/^[a-f0-9]{64}$/.test(s.sha256)&&rangeInstant(s.at)&&s.at<=cutoff&&
      priorRegularDay(s.at)===session&&s.at<regularChartExpiry(session)&&(!i||s.at>=d.sources[i-1].at))||
    Date.parse(d.sources.at(-1)!.at)-Date.parse(d.sources[0].at)>60_000);
}

export function checkTrendReceipt(record:TechnicalReceipt,session:string,cutoff:string){
  const d=record.data;
  if(!keys(record,["data","sha256"])||record.sha256!==digest(d)||
    !keys(d,["license","policy","readings","session","sources","version"])||d.version!==version||
    !validTrendSources(d,technicalSources,session,cutoff)||
    !Array.isArray(d.readings)||d.readings.length!==RANGE_FUNDS.length||
    !d.readings.every((r,i)=>keys(r,["row","rsi"])&&validTechnical(r.row,RANGE_FUNDS[i])&&
      Array.isArray(r.rsi)&&r.rsi.length===252&&r.rsi.at(-1)===r.row.rsi&&
      r.rsi.every(n=>Number.isFinite(n)&&n>=0&&n<=100&&+n.toFixed(2)===n)))
    throw Error("Recheck ETFIQ technical receipt");
  return record;
}

export async function savedTechnicals(root:string,session:string,cutoff:string){
  const file=technicalFile(root,session);
  const record=await readResearchReceipt<TechnicalReceipt>(file);
  if(record!==null)return checkTrendReceipt(record,session,cutoff);
  if(await lstat(file).then(()=>true,e=>e.code!=="ENOENT"))throw Error("Invalid prior technical reading");
  return null;
}

// Run only under the publisher lock. Check terms before touching the mixed
// data. No partial updates, retries, account prompts or stored price history.
export async function collectTechnicals(root:string,fetcher:Fetcher=fetch){
  const start=now(),session=priorRegularDay(start);
  if(start>=regularChartExpiry(session))throw Error("Previous technical reading expired");
  const existing=await savedTechnicals(root,session,start);
  if(existing)return existing;
  const {sources,readings}=await captureTrendBasket(RANGE_FUNDS,session,fetcher);
  const data:Inputs={version,session,license:etfiqLicenseSha,policy:technicalMethodHash,sources,readings};
  const receipt=checkTrendReceipt({data,sha256:digest(data)},session,now());
  const file=technicalFile(root,session);
  await durableDirectory(dirname(file),0o700);
  await durableJSON(file,receipt,true);
  return receipt;
}

export async function captureTrendBasket<F extends TrendFund>(funds:readonly F[],session:string,fetcher:Fetcher){
  const at=now();
  if(!(isDeepStrictEqual(funds,RANGE_FUNDS)||isDeepStrictEqual(funds,INTERNATIONAL_FUNDS))||
      priorRegularDay(at)!==session||at>=regularChartExpiry(session))throw Error("Invalid technical group or clock");
  const urls=trendURLs(funds);
  const sources:Proof[]=[],readings:TrendReading<F>[]=[];
  const signal=AbortSignal.timeout(48_000);
  async function next(limit:number){
    if(sources.length)await pause(550,undefined,{signal});
    const url=urls[sources.length];
    const {bytes,sha256,retrievedAt}=await publicBytes(url,(path,init)=>fetcher(path,{...init,signal}),limit);
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    if(hash(text)!==sha256)throw Error("Technical source encoding changed");
    sources.push({url,sha256,at:retrievedAt});
    return text;
  }
  if(hash(etfiqPolicyText(await next(500_000)))!==etfiqLicenseSha)throw Error("Check ETFIQ licence");
  const policy=etfiqPolicyText(await next(600_000));
  const from=policy.indexOf("Prices ETFIQ"),to=policy.indexOf("Key levels");
  if(from<0||to<=from||hash(policy.slice(from,to))!==technicalMethodHash)throw Error("Review ETFIQ methodology");
  for(const fund of funds){
    const reading=readTechnicalFund(await next(225_000),fund,session);
    validateTechnicalPage(await next(225_000),reading.row,session);
    readings.push(reading);
  }
  return {sources,readings};
}

export async function loadTechnicals(root:string,cutoff:string){
  const session=priorRegularDay(cutoff);
  if(cutoff>=regularChartExpiry(session))return [];
  const receipt=await savedTechnicals(root,session,cutoff);
  if(!receipt)return [];
  return etfiqTechnicals(receipt.data.readings.map(r=>r.row),session,
    {retrievedAt:receipt.data.sources.at(-1)!.at,sha256:receipt.sha256},cutoff);
}

export async function verifyTechnicalOriginals(root:string,signals:Signal[],cutoff:string){
  const rows=signals.filter(hasTechnical);
  if(!rows.length)return;
  const verified=await loadTechnicals(root,cutoff);
  if(rows.length!==verified.length||!verified.every(s=>isDeepStrictEqual(s,rows.find(r=>r.id===s.id))))
    throw Error("Draft differs from the private ETFIQ technical receipt");
}

export async function prepareTechnicals(root:string){
  const {data,sha256}=await collectTechnicals(root);
  return {status:"checked",session:data.session,funds:data.readings.length,through:data.sources.at(-1)!.at,sha256};
}
