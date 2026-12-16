import {createHash} from "node:crypto";
import {lstat} from "node:fs/promises";
import {dirname,join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {technicalExpiry,validTechnical,type TechnicalRow} from "./etfiq-technical-panel.ts";
import {captureTrendBasket,technicalMethodHash,trendURLs,validTrendSources,type Proof} from "./etfiq-technical-source.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {regionalTrend} from "./international-equity.ts";
import {internationalFile,loadInternationalFunds} from "./international-equity-source.ts";
import {INTERNATIONAL_FUNDS,INTERNATIONAL_TREND,type InternationalFund} from "./international-identity.ts";
import {etfiqLicenseSha} from "./paired-flow-source.ts";
import type {Fetcher} from "./public-source.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import type {Signal} from "./types.ts";

const version="regional-trends-v1";
const urls=trendURLs(INTERNATIONAL_FUNDS);
type Packet={version:typeof version;session:string;license:string;policy:string;sources:Proof[];rows:TechnicalRow<InternationalFund>[]};
export type RegionalRecord={data:Packet;sha256:string};
const digest=(d:Packet)=>createHash("sha256").update(JSON.stringify(d)).digest("hex");
const now=()=>new Date().toISOString();
const exists=(path:string)=>lstat(path).then(()=>true,e=>{
  if(e.code==="ENOENT")return false;
  throw e;
});

export function regionalFile(root:string,session:string){
  if(!exchangeSession(session))throw Error("Invalid regional session");
  return join(root,".consensus/private-research",version,session+".json");
}

export function checkRegionalRecord(record:RegionalRecord,cutoff:string){
  const {data,sha256}=record, session=priorRegularDay(cutoff);
  const clock=exchangeSession(session);
  if(!clock||cutoff>=technicalExpiry(session)||sha256!==digest(data)||
    !isDeepStrictEqual(Object.keys(record).sort(),["data","sha256"])||
    !isDeepStrictEqual(Object.keys(data).sort(),["license","policy","rows","session","sources","version"])||
    data.version!==version||!validTrendSources(data,urls,session,cutoff)||
    data.sources[0].at<=clock.closeAt||data.sources.some(s=>/^0+$/.test(s.sha256))||
    !Array.isArray(data.rows)||data.rows.length!==INTERNATIONAL_FUNDS.length||
    !INTERNATIONAL_FUNDS.every((fund,i)=>validTechnical(data.rows[i],fund)))
    throw Error("Check international trend dates, terms and all five indicator sets");
  return regionalTrend(session,data.rows.map(r=>r.bullish-r.bearish),data.sources.at(-1)!.at,sha256);
}

export async function loadRegionalTrends(root:string,cutoff=now()){
  const path=regionalFile(root,priorRegularDay(cutoff));
  const reading=await readResearchReceipt<RegionalRecord>(path);
  if(!reading)throw Error("Missing regional readings for the previous session");
  return checkRegionalRecord(reading,cutoff);
}

// Under the publisher lock. The research transport validates all 252 dates per fund.
// Only the five current computations and provenance belong in this receipt.
export async function collectRegionalTrends(root:string,fetcher:Fetcher=fetch){
  const start=now(), session=priorRegularDay(start), path=regionalFile(root,session);
  if(start>=technicalExpiry(session))throw Error("Regional trend window closed");
  if(await exists(path))return loadRegionalTrends(root,start);
  const {sources,readings}=await captureTrendBasket(INTERNATIONAL_FUNDS,session,fetcher);
  const data:Packet={version,session,license:etfiqLicenseSha,policy:technicalMethodHash,
    sources,rows:readings.map(r=>r.row)};
  const record={data,sha256:digest(data)};
  const verified=checkRegionalRecord(record,now());
  await durableDirectory(dirname(path),0o700);
  await durableJSON(path,record,true);
  return verified;
}

// Prefer original returns. A damaged or future-dated original must fail closed.
export async function loadInternationalForIssue(root:string,cutoff:string){
  return await exists(internationalFile(root,priorRegularDay(cutoff)))?
    loadInternationalFunds(root,cutoff):loadRegionalTrends(root,cutoff);
}

export async function verifyRegionalOriginals(root:string,signals:Signal[],cutoff:string){
  const rows=signals.filter(s=>s.id===INTERNATIONAL_TREND);
  if(rows.length&&(rows.length!==1||!isDeepStrictEqual(rows[0],await loadRegionalTrends(root,cutoff))))
    throw Error("Regional trend summary differs from the saved computations");
}
