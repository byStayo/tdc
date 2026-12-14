/** Originals stay on the publisher. A replay requires both current-day
 * directories and a matching N-PORT index and XML before either endpoint. */
import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual,promisify} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {maxHoldingAge,sampleFund,sampleFunds,samples,type SampleFund} from "./analyst-holdings.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {ANALYST_NAMES,holdingTargets,targetWindow} from "./issuer-analyst.ts";
import {analystRoute,collectIssuerAnalysts,readTargets,retainedMicrosoft,type AnalystDelivery} from "./issuer-analyst-source.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {sentisenseCredential,sentisenseResponse} from "./sentisense.ts";
import {newYorkDate} from "./time.ts";
import type {Signal,Snapshot} from "./types.ts";

type Delivery=AnalystDelivery;
type Filing={
  receipt:{symbol:string;acceptedAt:string;verifiedAt:string;periodEnd:string;accession:string;
    xmlSha256:string;indexSha256:string};
  holdings:[string,number][];
};
type Packet={day:string;fund:SampleFund;originals:Delivery[];sha256:string};
type Directories={stocks:Delivery;sec:Delivery};
type Options={scheduled:boolean;fetcher?:Fetcher;pause?:typeof delay;receive?:typeof sentisenseResponse};
const delay=async (ms:number)=>{await wait(ms);};
const indexUrl="https://www.sec.gov/files/company_tickers_exchange.json";
const script=fileURLToPath(new URL("../../scripts/read-analyst-holdings.py",import.meta.url));
const sha=(text:string)=>createHash("sha256").update(text).digest("hex");
const now=()=>new Date().toISOString();
const dir=(root:string)=>join(root,".consensus/private-sentisense");
const folder=(root:string)=>join(dir(root),"issuer-universe-v1");
const file=(root:string,at:string,suffix="")=>join(folder(root),newYorkDate(at)+suffix+".json");
const digest=(v:unknown)=>sha(JSON.stringify(v));
const company=(name:string)=>name.toUpperCase().replace(/\/THE$/,"").replace(/[^A-Z0-9]/g,"");
const decode=(body:Buffer)=>new TextDecoder("utf-8",{fatal:true}).decode(body);

// Parsing a full small-cap N-PORT can outlast a short HTTP deadline.
// Keep the other collectors responsive and recheck all delivery clocks.
const runHoldings = promisify(execFile);
async function holdings(root:string,fund:SampleFund,asOf?:string):Promise<Filing> {
  const {stdout}=await runHoldings("python3",["-B",script,root,fund,...(asOf?["--as-of", asOf]:[]),...samples[fund].map(row=>row[2])],
    {encoding:"utf8",maxBuffer:16_384,timeout:90_000});
  return JSON.parse(stdout);
}
function directory(doc:Delivery,route:string,cutoff:string){
  if(doc.route!==route || typeof doc.text!=="string" || Buffer.byteLength(doc.text)>1_500_000 ||
     /ss_live_|keep-url|api_key|claim_token/i.test(doc.text) || sha(doc.text)!==doc.sha256 ||
     !rangeInstant(doc.retrievedAt) || doc.retrievedAt>cutoff || newYorkDate(doc.retrievedAt)!==newYorkDate(cutoff))
    throw Error("Invalid issuer directory date, route or digest");
  return JSON.parse(doc.text);
}
function tickers(doc:Delivery,cutoff:string){
  const rows=directory(doc,"stocks",cutoff);
  if(!Array.isArray(rows) || !rows.length || rows.some(t=>typeof t!=="string" || !/^[A-Z0-9.-]{1,12}$/.test(t)) ||
      new Set(rows).size!==rows.length)throw Error("Invalid tracked stock list");
  return new Set<string>(rows);
}

export function matchReportedHoldings(fund:SampleFund,filing:Filing,refs:Directories,cutoff:string) {
  const {previous,session}=targetWindow(cutoff);
  const {receipt,holdings:rows}=filing;
  const {acceptedAt,verifiedAt,periodEnd}=receipt;
  if(receipt.symbol!==fund || !/^\d{10}-\d\d-\d{6}$/.test(receipt.accession) ||
      ![receipt.xmlSha256,receipt.indexSha256].every(s=>/^[a-f0-9]{64}$/.test(s)) ||
      !/^\d{4}-\d\d-\d\d$/.test(periodEnd) || new Date(periodEnd).toISOString().slice(0,10)!==periodEnd ||
      Date.parse(session)-Date.parse(periodEnd)>maxHoldingAge*86400000 ||
      ![acceptedAt,verifiedAt].every(v=>Number.isFinite(Date.parse(v)) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v)) ||
      Date.parse(periodEnd)>=Date.parse(acceptedAt) || Date.parse(acceptedAt)>Date.parse(verifiedAt) ||
      Date.parse(verifiedAt)>=Date.parse(exchangeSession(previous)!.openAt) ||
      rows.length!==samples[fund].length)throw Error("Holding report not available before the first session");
  const available=tickers(refs.stocks,cutoff);
  const listing=directory(refs.sec,indexUrl,cutoff);
  if(!isDeepStrictEqual(listing.fields,["cik","name","ticker","exchange"]) || !Array.isArray(listing.data) ||
     !listing.data.every((r:unknown)=>Array.isArray(r) && r.length===4))
    throw Error("Unexpected SEC ticker directory");
  let weight=0;
  for(const [i,[ticker,cik]] of samples[fund].entries()) {
    const [name,pct]=rows[i];
    const matches=listing.data.filter((row:unknown[])=>row[2]===ticker);
    if(matches.length!==1 || matches[0][0]!==cik || !["NYSE","Nasdaq"].includes(matches[0][3]) ||
       !company(name) || company(name)!==company(matches[0][1]) || !available.has(ticker) ||
       !Number.isFinite(pct) || pct<=0 || pct>=100)throw Error("Unmatched holding or analyst coverage");
    weight+=pct;
  }
  if(weight>100)throw Error("Invalid sample weight");
  return {periodEnd,weight:Math.round(weight*1000)/1000};
}

export function compareHoldingTargets(fund:SampleFund,filing:Filing,refs:Directories,originals:Delivery[],cutoff:string){
  const {periodEnd,weight}=matchReportedHoldings(fund,filing,refs,cutoff);
  if(originals.length!==samples[fund].length)throw Error("Incomplete fund analyst batch");
  const changes=originals.map((doc,i)=>readTargets(doc,samples[fund][i][0],cutoff));
  const clocks=originals.map(doc=>doc.retrievedAt).sort();
  if(Date.parse(clocks.at(-1)!)-Date.parse(clocks[0])>300_000)throw Error("Target comparison exceeded five minutes");
  const retrievedAt=[...clocks,refs.stocks.retrievedAt,refs.sec.retrievedAt].sort().at(-1)!;
  const observedAt=changes.map(value=>value.observedAt).sort().at(-1)!;
  const count=(sign:number)=>changes.filter(c=>c.change===sign).length;
  const sha256=digest(["fund-target-samples-v1",fund,filing.receipt,refs.stocks.sha256,refs.stocks.retrievedAt,
    refs.sec.sha256,refs.sec.retrievedAt,originals]);
  return holdingTargets(fund,periodEnd,weight,[count(1),count(-1),count(0)],observedAt,{retrievedAt,sha256});
}
async function replay(root:string,fund:SampleFund,cutoff:string,p:Packet,issued=false){
  if(p.fund!==fund || p.day!==newYorkDate(cutoff))throw Error("Different fund or day");
  const stocks=await readResearchReceipt<Delivery>(file(root,cutoff));
  const sec=await readResearchReceipt<Delivery>(file(root,cutoff,"-sec"));
  if(!stocks || !sec)throw Error("Missing issuer directories");
  const result=compareHoldingTargets(fund,await holdings(root,fund,issued?cutoff:undefined),{stocks,sec},p.originals,cutoff);
  if(result.source.sha256!==p.sha256)throw Error("Holding proof changed");
  return result;
}

// A changed N-PORT or a broken optional packet removes that fund only
// from a new draft. Once reviewed, every included reading is mandatory.
export async function holdingPanel(root:string,cutoff:string,
  unavailable:(fund:SampleFund)=>void = fund=>console.warn(`${fund} holdings or target deliveries did not verify. Omitting this comparison.`)){
  const results:Signal[]=[];
  for(const fund of sampleFunds){
    try{
      const p=await readResearchReceipt<Packet>(file(root,cutoff,"-"+fund));
      if(p)results.push(await replay(root,fund,cutoff,p));
    }catch{unavailable(fund);}
  }
  return results;
}

export async function verifyHoldingTargets(root:string,snapshot:Pick<Snapshot,"signals"|"cutoff">){
  for(const signal of snapshot.signals){
    const fund=sampleFund(signal.id);
    if(!fund)continue;
    const packet=await readResearchReceipt<Packet>(file(root,snapshot.cutoff,"-"+fund));
    if(!packet || !isDeepStrictEqual(signal,await replay(root,fund,snapshot.cutoff,packet)))
      throw Error("Analyst targets differ from fund evidence");
  }
}

// Only for an already witnessed edition. A subsequent N-PORT amendment
// cannot replace the filings that were available at the captured cutoff.
// Publication and new collection continue to require the latest report.
export async function verifyArchivedTarget(root:string,fund:SampleFund,signal:Signal,cutoff:string){
  if(sampleFund(signal.id)!==fund || !rangeInstant(cutoff))throw Error("Invalid archived analyst target");
  const packet=await readResearchReceipt<Packet>(file(root,cutoff,"-"+fund));
  if(!packet || !isDeepStrictEqual(signal,await replay(root,fund,cutoff,packet,true)))
    throw Error("Archived portfolio and targets differ from the originals");
  return packet.originals.map((doc,i)=>readTargets(doc,samples[fund][i][0],cutoff).observedAt).sort()[0];
}

class HoldingWindowClosed extends Error {}

// The core issuers, DIA and IWM have separate deliveries. A slow earlier
// filing replay must not consume the next fund's request window. Only mark
// the first request once the pacing wait and the local deadline check pass.
export async function requestHoldingBatch(
  fund: SampleFund, at: string, msft: Delivery | undefined,
  dispatch: {
    pause: () => Promise<void>;
    reserve: (stamp: string) => Promise<void>;
    receive: (route: string) => Promise<Delivery>;
  },
) {
  const day = newYorkDate(at), start = Date.now(), originals: Delivery[] = [];
  const current = () => {
    const stamp = now(), elapsed = Date.parse(stamp) - start;
    if (newYorkDate(stamp) !== day || elapsed < 0 || elapsed > 230_000)
      throw new HoldingWindowClosed("Holding request window expired");
    return stamp;
  };
  let reserved = false;
  for (const [name] of samples[fund]) {
    current();
    if (name === "MSFT" && msft && Date.now() - Date.parse(msft.retrievedAt) < 210_000) {
      originals.push(msft);
      continue;
    }
    const route = analystRoute(name,"history",at);
    await dispatch.pause();
    const stamp = current();
    if (!reserved) {
      await dispatch.reserve(stamp);
      reserved = true;
      current();
    }
    originals.push(await dispatch.receive(route));
    current();
  }
  return originals;
}

/** Single bounded pass. Keep the original panel independent. The same
 * credential and rate limit apply to all company requests. */
export async function prepareIssuerAnalysis(root:string,options:Options){
  const {scheduled,pause=delay,receive=sentisenseResponse,fetcher}=options;
  const at=now(),day=newYorkDate(at);
  const credential=await sentisenseCredential(dir(root));
  const ready=!!credential.apiKey && (!scheduled || credential.access==="configured");
  const cadence=credential.access==="temporary"?6700:2600;
  const states:Record<SampleFund,string>={IWM:"access",DIA:"access"};
  let extra=0;
  const current=()=>{
    const clock=now();
    if(newYorkDate(clock)!==day || Date.parse(clock)-Date.parse(at)>230_000)throw Error("Daily request window expired");
    return clock;
  };
  const request=async(route:string)=>{
    extra++;
    const {body,sha256,retrievedAt}=await receive(route,credential.apiKey);
    return {route,text:decode(body),sha256,retrievedAt};
  };
  if(!ready){
    for(const row of await holdingPanel(root,at,fund=>{states[fund]="unconfirmed_comparison";})){
      const fund=sampleFund(row.id);
      if(fund)states[fund]="checked";
    }
    return {issuer:await collectIssuerAnalysts(root,options),states,extra};
  }
  await durableDirectory(folder(root),0o700);
  const directoryFile=file(root,at);
  let stocks=await readResearchReceipt<Delivery>(directoryFile);
  if(!stocks){
    const marker=file(root,at,"-directory-attempt");
    if(await readResearchReceipt(marker))return {issuer:"coverage_already_attempted",states,extra};
    current();
    await durableJSON(marker,{at},true);
    stocks=await request("stocks");
    tickers(stocks,current());
    await durableJSON(directoryFile,stocks,true);
  }
  const tracked=tickers(stocks,current());
  const inDirectory=ANALYST_NAMES.every(t=>tracked.has(t));
  if(inDirectory && extra)await pause(cadence);
  const issuer=inDirectory?await collectIssuerAnalysts(root,options):undefined;
  if(issuer && Object.values(issuer.states).some(state=>state!=="checked"))
    return {issuer,states,extra};
  if(issuer?.attempted)await pause(cadence);
  current();
  const path=file(root,at,"-sec");
  let sec=await readResearchReceipt<Delivery>(path);
  if(!sec){
    const {bytes,sha256,retrievedAt}=await publicBytes(indexUrl,fetcher,1_500_000,"application/json");
    sec={route:indexUrl,text:decode(bytes),sha256,retrievedAt};
    const content=directory(sec,indexUrl,current());
    if(!isDeepStrictEqual(content.fields,["cik","name","ticker","exchange"]) || !Array.isArray(content.data))
      throw Error("Unexpected SEC stock index");
    await durableJSON(path,sec,true);
  }
  current();
  const refs={stocks,sec};
  const today=()=>{
    const stamp=now();
    if(newYorkDate(stamp)!==day)throw new HoldingWindowClosed("Different New York day");
    return stamp;
  };
  // Collect DIA first to reuse the Microsoft receipt whenever that would
  // still put all five requests within the original five-minute constraint.
  for(const fund of ["DIA","IWM"] as const){
    const packetPath=file(root,at,"-"+fund);
    try {
      const packet=await readResearchReceipt<Packet>(packetPath);
      if(packet){await replay(root,fund,today(),packet);states[fund]="checked";continue;}
    }catch{
      states[fund]="unconfirmed_comparison";
      continue; // The existing evidence is not replaced or fetched again.
    }
    const marker=file(root,at,"-"+fund+"-attempt");
    if(await readResearchReceipt(marker)){states[fund]="attempted";continue;}
    let filing:Filing;
    try{
      filing=await holdings(root,fund);
      matchReportedHoldings(fund,filing,refs,today());
    } catch {states[fund]="holdings_or_coverage_unconfirmed";continue;}
    const msft=fund==="DIA"?await retainedMicrosoft(root,today()):undefined;
    let originals:Delivery[],reserved=false;
    try{
      originals=await requestHoldingBatch(fund,at,msft,{
        pause:async()=>{if(extra)await pause(cadence);},
        reserve:async stamp=>{
          await durableJSON(marker,{at:stamp,fund},true);
          reserved=true;
        },
        receive:request,
      });
    }catch(error){
      states[fund]=error instanceof HoldingWindowClosed?
        (reserved?"delivery_window_expired":"not_dispatched"):"delivery_failed";
      if((error as Error).message==="Source HTTP 404")continue;
      break;
    }
    try {
      const result=compareHoldingTargets(fund,filing,refs,originals,today());
      await durableJSON(packetPath,{day,fund,originals,sha256:result.source.sha256},true);
      states[fund]="checked";
    }catch(error){
      const reason=(error as Error).message;
      states[fund]=["Invalid price target band or date","Unverified issuer or access response",
        "Missing exact five-session target window","Invalid analyst panel comparison","Truncated analyst history",
        "Target comparison exceeded five minutes"].includes(reason)?reason:"unconfirmed_comparison";
    }
  }
  return {issuer:issuer??"missing_coverage",states,extra};
}
