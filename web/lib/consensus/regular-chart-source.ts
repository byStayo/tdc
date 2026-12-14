import {execFile} from "node:child_process";
import {readdir} from "node:fs/promises";
import {resolve} from "node:path";
import {isDeepStrictEqual,promisify} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {ETF_CASH_SOURCES,type CashDistribution} from "./corporate-adjustment.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {FIRST_RATE_LOCAL_REPLAY_MS} from "./firstrate-technicals.ts";
import {readRegularChartWindows} from "./free-regular-daily.ts";
import {digest} from "./history.ts";
import {firstRateIssuerActionProof,marketHistoryActionCachePath,marketHistoryIssuerActionProofFromCapture,
  type MarketHistoryActionCapture} from "./market-history-actions.ts";
import {loadDailySplits,verifyDailySplits,type AuctionOriginal} from "./market-history-auctions.ts";
import {readTltPremarketEvidence} from "./market-history-premarket.ts";
import {checkedOpeningHour,reviewedMarketHistoryRangeSources} from "./market-history-ranges.ts";
import {CHART_PREFIX,regularChartExpiry,regularChartValues,regularChartSignal,validateRegularCharts} from "./regular-chart.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {rangeInstant,RANGE_FUNDS,type RangeFund} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {newYorkDate} from "./time.ts";
import type {Signal} from "./types.ts";

const method="regular-chart-v1";
const time=()=>new Date().toISOString();
const execute=promisify(execFile);
const home=(root:string)=>resolve(root,".consensus/private-market-history");
const file=(root:string,fund:RangeFund,day:string)=>resolve(home(root),method,fund+"-"+day+".json");
type Issuer={symbol:RangeFund;source:string;capturedAt:string;sha256:string;cash:CashDistribution[]};
type Segment={start:string;end:string};
type Capture={schemaVersion:number;capture:MarketHistoryActionCapture;sha256:string};
type Entry=Awaited<ReturnType<typeof readRegularChartWindows>>[number]&{issuer:Issuer};
type Path={extended:boolean;segments:Segment[]};
type Review={method:typeof method;day:string;fund:RangeFund;verifiedAt:string;path:Path;proof:string};
type RecordFile={review:Review;sha256:string};

async function windows(root:string,at:string):Promise<Entry[]>{
  const daily=await readRegularChartWindows(root,at);
  const day=priorRegularDay(at), close=exchangeSession(day)!.closeAt;
  if(Date.parse(close)-Date.parse(exchangeSession(day)!.openAt)!==390*60_000)
    throw Error("A full session is required for the opening-hour check");
  const start=String(Number(day.slice(0,4))-1)+"-01-01";
  const {stdout}=await execute("python3",["-B","scripts/collect-firstrate-inputs.py",day,
    "--cached-issuer-history-from",start],{cwd:root,timeout:FIRST_RATE_LOCAL_REPLAY_MS,maxBuffer:250_000});
  const {issuers}=JSON.parse(stdout) as {issuers:Issuer[]};
  if(!Array.isArray(issuers)||issuers.length!==RANGE_FUNDS.length)throw Error("Incomplete issuer group");
  return daily.map((d,i)=>{
    const a=issuers[i];
    if(!a||a.symbol!==d.fund||a.source!==ETF_CASH_SOURCES[d.fund]||!rangeInstant(a.capturedAt)||
       a.capturedAt<=close||a.capturedAt>at||!/^[0-9a-f]{64}$/.test(a.sha256)||
       !Array.isArray(a.cash)||!a.cash.length||a.cash[0].session>d.raw[0].session||
       a.cash.some((v,i)=>!Number.isFinite(v.amount)||v.amount<=0||(i>0&&a.cash[i-1].session>=v.session)))
      throw Error("Incomplete post-close issuer history for "+d.fund);
    return {...d,issuer:a};
  });
}

// Select original deliveries by dates only, before inspecting any values.
// Freeze this path at intake. A later overlapping file cannot change a chart.
export function actionCover(days:string[],available:Segment[]):Segment[]|null{
  const output:Segment[]=[];
  for(const day of days){
    if(output.length&&day<=output.at(-1)!.end)continue;
    const next=available.filter(s=>s.start<=day&&s.end>=day&&s.end<=days.at(-1)!)
      .sort((a,b)=>b.end.localeCompare(a.end)||b.start.localeCompare(a.start))[0];
    if(!next)return null;
    output.push(next);
  }
  return output;
}

async function findCover(root:string,entry:Entry){
  const names=await readdir(resolve(home(root),"firstrate-actions")).catch((e:NodeJS.ErrnoException)=>{
    if(e.code!=="ENOENT")throw e;
    return [] as string[];
  });
  const available=names.flatMap(name=>{
    const m=/^([A-Z]{3})-(\d{4}-\d\d-\d\d)-(\d{4}-\d\d-\d\d)\.json$/.exec(name);
    return m?.[1]===entry.fund?[{start:m[2],end:m[3]}]:[];
  });
  return actionCover(entry.raw.map(r=>r.session),available);
}

async function actions(root:string,entry:Entry,segments:Segment[],at:string){
  const {fund,raw,issuer}=entry;
  const dates=raw.map(r=>r.session);
  if(!Array.isArray(segments)||!segments.length||segments.length>21||!isDeepStrictEqual(actionCover(dates,segments),segments))
    throw Error("Incomplete corporate-action dates");
  const checks=[];
  let index=0;
  for(const {start,end} of segments){
    const c=await readResearchReceipt<Capture>(marketHistoryActionCachePath(root,fund,start,end));
    if(!c||c.schemaVersion!==1||c.sha256!==digest(c.capture))throw Error("Changed action receipt");
    const query=new URL(c.capture.source).searchParams;
    if(query.get("start")!==start||query.get("end")!==end)throw Error("Changed action dates");
    const from=dates[index];
    while(index<dates.length&&dates[index]<=end)index++;
    const through=dates[index-1];
    const proof=marketHistoryIssuerActionProofFromCapture(fund,from,through,issuer.cash,c.capture,at);
    if(proof.issuerMirrorCount||proof.primaryCount!==issuer.cash.filter(a=>a.session>=from&&a.session<=through).length)
      throw Error("Independent issuer cash check required");
    checks.push({sha256:proof.sha256,at:c.capture.receivedAt});
  }
  if(index!==dates.length)throw Error("Missing cash or split evidence");
  return checks;
}

async function hourly(root:string,entry:Entry,extended:boolean,at:string){
  const fund=entry.fund,latest=entry.raw[20],day=latest.session;
  if(extended){
    const other=await readTltPremarketEvidence(root,at);
    if(fund!=="TLT"||!other||other.session!==day||!other.signal.source.sha256||!other.signal.source.approvedAt)
      throw Error("Unverified extended delivery");
    return {first:checkedOpeningHour(fund,day,other.originals,at,latest,true),
      sha256:other.signal.source.sha256,at:other.signal.source.approvedAt};
  }
  const signed=await reviewedMarketHistoryRangeSources(root,fund,day,at);
  if(!signed)throw Error("Unverified regular hourly range");
  return {first:checkedOpeningHour(fund,day,signed.native,at,latest,false),
    sha256:signed.row.receiptSha256,at:signed.row.verifiedAt};
}

async function derive(root:string,entry:Entry,path:Path,at:string){
  const {fund,raw,issuer}=entry;
  const from=raw[0].session,through=raw[20].session;
  if(typeof path.extended!=="boolean"||priorRegularDay(at)!==through)throw Error("Wrong chart session");
  const original=await readResearchReceipt<AuctionOriginal>(resolve(home(root),"listing-basis-v1",
    fund+"-"+from+"-"+through+".json"));
  if(!original)throw Error("Daily split controls unavailable");
  const split=verifyDailySplits(fund,from,through,original,at);
  const lines=original.raw.trim().split(/\r?\n/);
  const bars=split.bars.map((row,i)=>{
    const b=JSON.parse(lines[i]);
    return {...row,high:b.high as number,low:b.low as number,volume:b.volume as number,trade_count:b.trade_count as number};
  });
  const hour=await hourly(root,entry,path.extended,at);
  const cash=await actions(root,entry,path.segments,at);
  const retrievedAt=[entry.retrievedAt,issuer.capturedAt,split.receivedAt,hour.at,...cash.map(c=>c.at)].sort().at(-1)!;
  if(retrievedAt>at)throw Error("Chart input postdates the signed check");
  const values=regularChartValues(raw,bars,issuer.cash.filter(a=>a.session>=from&&a.session<=through),hour.first);
  const proof=digest({method,fund,from,through,daily:entry.receiptSha256,shareBasis:split.sha256,
    issuer:issuer.sha256,hour:hour.sha256,cash,retrievedAt,values});
  return {values,proof,retrievedAt,firstHour:hour.first};
}

async function replay(root:string,entry:Entry,stored:RecordFile,cutoff:string){
  const {review:r,sha256}=stored;
  const day=entry.raw[20].session;
  if(!r||r.method!==method||r.day!==day||r.fund!==entry.fund||digest(r)!==sha256||
      !rangeInstant(r.verifiedAt)||r.verifiedAt>cutoff)throw Error("Changed chart review");
  const computed=await derive(root,entry,r.path,r.verifiedAt);
  if(computed.proof!==r.proof)throw Error("Chart differs from its dated originals");
  return {signal:regularChartSignal(r.fund,day,computed.values,computed.retrievedAt,sha256,cutoff),firstHour:computed.firstHour};
}

// Reuse one complete chart replay for the public summary and the private
// options comparison. Only the signal belongs in the public snapshot.
export type ChartEvidence={signal:Signal; verifiedAt:string; raw:Entry["raw"]; cash:CashDistribution[];
  firstHour:ReturnType<typeof checkedOpeningHour>};
export async function readChartEvidence(root:string,cutoff:string):Promise<ChartEvidence[]>{
  const day=priorRegularDay(cutoff);
  // Between the close and local midnight the previous date still selects
  // yesterday's originals. They have expired, even when today's file is late.
  if (cutoff >= regularChartExpiry(day)) return [];
  const stored=await Promise.all(RANGE_FUNDS.map(f=>readResearchReceipt<RecordFile>(file(root,f,day))));
  if(stored.every(r=>!r))return [];
  const inputs=await windows(root,cutoff);
  const readings:ChartEvidence[]=[];
  for(const [i,record] of stored.entries()){
    if(!record||record.review.verifiedAt>cutoff)continue;
    const entry=inputs[i];
    const {signal,firstHour}=await replay(root,entry,record,cutoff);
    readings.push({signal,firstHour,verifiedAt:record.review.verifiedAt,raw:entry.raw,cash:entry.issuer.cash});
  }
  return readings;
}

export async function readRegularCharts(root:string,cutoff:string){
  return (await readChartEvidence(root,cutoff)).map(r=>r.signal);
}

export async function verifyRegularChartOriginals(root:string,signals:Signal[],cutoff:string){
  const declared=signals.filter(s=>s.id.startsWith(CHART_PREFIX));
  if(!declared.length)return [];
  validateRegularCharts(declared,cutoff);
  const proofs=await readChartEvidence(root,cutoff);
  if(!isDeepStrictEqual(declared,proofs.map(x=>x.signal)))
    throw Error("Declared regular chart differs from its original packet");
  return proofs;
}

/** Run under the normal preparation lock, after all regular ranges and cash
 * receipts. Each optional free request has one private reservation per day.
 * No call can use a paid balance. No reader of the published chart can fetch. */
export async function prepareRegularCharts(root:string,settings:{live:boolean;signal?:AbortSignal;dryRun?:boolean}){
  const at=time(),day=priorRegularDay(at),dir=resolve(home(root),method);
  if(settings.live&&settings.dryRun)throw Error("Cannot fetch during a read-only review");
  if (at >= regularChartExpiry(day)) return {day, sessions: 0, checked: 0, status: RANGE_FUNDS.map(fund =>
    ({fund, state: "expired"}))};
  const inputs=await windows(root,at);
  const status=[];
  if(!settings.dryRun)await durableDirectory(dir,0o700);
  for(const entry of inputs){
    const {fund,raw}=entry,from=raw[0].session,name=file(root,fund,day);
    let stage="original_review";
    try{
      const saved=await readResearchReceipt<RecordFile>(name);
      if(saved){
        const {signal:current}=await replay(root,entry,saved,at);
        status.push({fund,state:"replayed",receipt:current.source.sha256});
        continue;
      }
      stage="first_hour";
      const extended=fund==="TLT"&&!await reviewedMarketHistoryRangeSources(root,fund,day,at);
      await hourly(root,entry,extended,at);
      let segments=await findCover(root,entry);
      const split=await loadDailySplits(root,fund,from,day,{asOf:at});
      if(settings.live&&(!segments||!split)){
        stage="reservation";
        if(settings.signal?.aborted)throw Error("Window exhausted");
        const date=newYorkDate(time());
        if(date!==newYorkDate(at))throw Error("Local day changed");
        const requests=resolve(dir,"requests");
        await durableDirectory(requests,0o700);
        await durableJSON(resolve(requests,fund+"-"+date+".json"),
          {method,fund,day,at:time(),split:!split,actions:!segments},true);
        if(!split){
          stage="split_control";
          await loadDailySplits(root,fund,from,day,{live:true,signal:settings.signal});
        }
        if(!segments){
          stage="action_control";
          await firstRateIssuerActionProof(root,fund,from,day,entry.issuer.cash,false,
            {reserveForBars:true,signal:settings.signal});
          segments=[{start:from,end:day}];
        }
      }
      stage="action_chain";
      if(!segments)throw Error("Incomplete cash evidence");
      const path={extended,segments},verifiedAt=time();
      stage="reconciliation";
      const computed=await derive(root,entry,path,verifiedAt);
      const review:Review={method,fund,day,verifiedAt,path,proof:computed.proof};
      const sha256=digest(review);
      regularChartSignal(fund,day,computed.values,computed.retrievedAt,sha256,verifiedAt);
      if(settings.dryRun){
        status.push({fund,state:"checked",values:computed.values});
        continue;
      }
      stage="save";
      await durableJSON(name,{review,sha256},true);
      const record=await readResearchReceipt<RecordFile>(name);
      if(!record)throw Error("Missing saved chart");
      await replay(root,entry,record,time());
      status.push({fund,state:"verified",receipt:sha256});
    }catch(e){
      if(settings.dryRun)throw e;
      status.push({fund,state:"unavailable",stage});
    }
  }
  return {day,sessions:21,checked:status.filter(r=>r.state!=="unavailable").length,status};
}
