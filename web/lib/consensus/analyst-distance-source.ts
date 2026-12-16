import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pace } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { distanceWindow, isDistance, targetCsv, validateDistance } from "./analyst-distance.ts";
import { aggregateTargets, closeSeries, hash, validatePairs, type DistanceWindow,
  type Universe } from "./analyst-distance-calculation.ts";
import { disclosureFunds, type DisclosureFund } from "./fund-current-reports.ts";
import { fetchDailyPreview, type DailyDelivery } from "./regular-daily-delivery.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { sourceChunk, sourceResponse } from "./source-failure.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

type Document = {source:string; csv:string; headers:Record<string,string|null>; sha256:string; asOf:string};
type Seal = { fund:DisclosureFund; verifiedAt:string; proof:string };
type Read = {signals:Signal[]; requests:number; held:DisclosureFund[]};
const now = () => new Date().toISOString();
const binding = "matched-analyst-distance-v1";
const version = "v1";
const targetLimit = 2_000_000;
const digest = (value:unknown) => hash(JSON.stringify(value));

async function original<T>(file:string):Promise<T|null> {
  const meta=await lstat(file).catch((e:NodeJS.ErrnoException)=>{
    if(e.code==="ENOENT") return null;
    throw e;
  });
  if(!meta) return null;
  if (process.getuid && meta.uid!==process.getuid()) throw Error("Analyst receipt has a different owner");
  const item=await readResearchReceipt<T>(file);
  if (!item || typeof item!=="object" || Array.isArray(item)) throw Error("Invalid analyst receipt");
  return item;
}

async function directory(root:string, w:DistanceWindow, create:boolean) {
  let folder=join(root,".consensus");
  for (const name of ["private-analyst-distance",version,w.through]) {
    folder=join(folder,name);
    if (create) await durableDirectory(folder,0o700);
    const meta=await lstat(folder).catch((e:NodeJS.ErrnoException)=>{
      if(!create && e.code==="ENOENT") return null;
      throw e;
    });
    if (!meta) return null;
    if (!meta.isDirectory() || meta.mode & 0o077 || (process.getuid && meta.uid!==process.getuid()))
      throw Error("Analyst originals require an owner-only directory");
  }
  return folder;
}

export function validateTargetDocument(d:Document, w:DistanceWindow, at:string) {
  const h=d.headers, sent=Date.parse(h.date??"");
  if (d.source!==targetCsv || !rangeInstant(d.asOf) || d.asOf>at ||
      distanceWindow(d.asOf)?.through!==w.through || !Number.isFinite(sent) ||
      new Date(sent).toUTCString()!==h.date || sent>Date.parse(d.asOf) ||
      Date.parse(d.asOf)-sent>300_000 || !/^text\/csv(?:;\s*charset=utf-8)?$/i.test(h["content-type"]??"") ||
      h["content-disposition"]!=='attachment; filename="dalsna-analyst-price-targets.csv"' ||
      !(typeof d.csv==="string" && d.csv.length && Buffer.byteLength(d.csv)<=targetLimit && hash(d.csv)===d.sha256))
    throw Error("Invalid weekly target download");
}

async function targets(request:typeof fetch) {
  const response=await sourceResponse(request,targetCsv,{headers:{Accept:"text/csv"},
    signal:AbortSignal.timeout(18_000),credentials:"omit",redirect:"error"});
  const reader=response.body!.getReader(), chunks:Uint8Array[]=[];
  let size=0;
  try {
    if(response.status!==200 || response.redirected || (response.url && response.url!==targetCsv))
      throw Error("Unexpected analyst delivery");
    for (;;) {
      const item=await sourceChunk(reader);
      if(item.done) break;
      size+=item.value.length;
      if(size>targetLimit) throw Error("Analyst archive exceeded local bounds");
      chunks.push(item.value);
    }
  } catch(error) { await reader.cancel().catch(()=>undefined); throw error; }
  finally { reader.releaseLock(); }
  const csv=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));
  const headers=Object.fromEntries(["date","content-type","content-disposition","last-modified","etag"]
    .map(name=>[name,response.headers.get(name)]));
  return {source:targetCsv,asOf:now(),headers,sha256:hash(csv),csv};
}

async function select(root:string, doc:Document, w:DistanceWindow) {
  const result = await new Promise<Universe>((resolve,reject)=>{
    const failed=()=>reject(Error("Verify the dated SEC portfolio, directory and analyst CSV"));
    const child=execFile("python3",["-B","scripts/analyst_distance.py"],
      {cwd:root,encoding:"utf8",timeout:25_000,maxBuffer:3_000_000},(error,out)=>{
        if (error) return failed();
        try { resolve(JSON.parse(out)); } catch { failed(); }
      });
    child.stdin!.on("error",failed);
    child.stdin!.end(JSON.stringify({days:w.days,csv:doc.csv,asOf:doc.asOf}));
  });
  const seen=new Set<DisclosureFund>();
  if (!/^[a-f0-9]{64}$/.test(result.proof) || !Array.isArray(result.funds) || !result.funds.length)
    throw Error("Unverified SEC matching record");
  const portfolios = result.funds.map(sample=>{
    if (!disclosureFunds.includes(sample.fund) || seen.has(sample.fund)) throw Error("Duplicate fund census");
    seen.add(sample.fund);
    const symbols = validatePairs(sample,w.days);
    return {sample,symbols,eligible:symbols.length>=5 && new Set(sample.pairs.map(p=>p.firm)).size>=3};
  });
  const needed = [...new Set(portfolios.flatMap(row=>row.eligible ? row.symbols : []))].sort();
  return {portfolios,needed,memberProof:result.proof};
}

type Stock = {id:number; close:Map<string,number>; received:string; digest:string};

// A published reading is always checked against its own copies. Missing
// evidence behind a seal is a review failure and never a new download.
async function assemble(root:string, folder:string, w:DistanceWindow, at:string,
  request?:typeof fetch):Promise<Read> {
  let requests=0;
  const base=join(folder,"targets.json");
  const held=new Set<DisclosureFund>(disclosureFunds);
  const signals:Signal[]=[];
  const report=()=>({signals,requests,held:[...held]});
  const sealed=new Map<DisclosureFund,Seal>();
  const file=(fund:DisclosureFund)=>join(folder,fund+"-seal.json");
  for (const f of disclosureFunds) {
    const seal=await original<Seal>(file(f));
    if (!seal) continue;
    if (seal.fund!==f || !rangeInstant(seal.verifiedAt) || distanceWindow(seal.verifiedAt)?.through!==w.through ||
        !/^[a-f0-9]{64}$/.test(seal.proof)) throw Error("Invalid analyst receipt");
    sealed.set(f,seal);
  }
  let doc=await original<Document>(base);
  if (!doc && sealed.size) throw Error("Missing original analyst archive");
  const attempt=join(folder,"visit-"+newYorkDate(at)+".json");
  const visit=request ? await original<{startedAt:string}>(attempt) : null;
  if (visit && (!rangeInstant(visit.startedAt) || visit.startedAt>at || newYorkDate(visit.startedAt)!==newYorkDate(at)))
    throw Error("Unverified visit date");
  const collect=!!request && !visit;
  if (!doc && !collect) return report();
  if (doc && doc.asOf>at && !request) {
    if ([...sealed.values()].some(s=>s.verifiedAt<=at)) throw Error("Analyst receipt predates its source");
    return report();
  }
  const deadline=AbortSignal.timeout(180_000);
  const fetcher:typeof fetch=(url,options)=>request!(url,{...options,signal:options?.signal?
    AbortSignal.any([deadline,options.signal]):deadline});
  async function start() {
    if (!collect || !request || deadline.aborted || now()>=w.expires)
      throw Error("Analyst capture is unavailable");
    if (requests===0) await durableJSON(attempt,{startedAt:now()},true);
    requests++;
  }
  const freeze=!doc;
  if (!doc) {
    await start();
    doc=await targets(fetcher);
    validateTargetDocument(doc,w,now());
    if (Buffer.byteLength(JSON.stringify(doc))>3_990_000) throw Error("Target receipt too large");
  }
  validateTargetDocument(doc,w,request?now():at);
  const {portfolios,needed,memberProof}=await select(root,doc,w);
  // A malformed response or absent SEC roster must not pin an unusable
  // document for the rest of this week. The one-visit limit still applies.
  if (freeze) await durableJSON(base,doc,true);
  const fixed=new Set(portfolios.filter(p=>sealed.has(p.sample.fund)).flatMap(p=>p.symbols));
  const found=new Map<string,Stock>(), ids=new Set<number>(), absent:string[]=[];
  const path=(ticker:string)=>join(folder,ticker+".json");
  function accept(d:DailyDelivery<string>, ticker:string) {
    const result=closeSeries(d,ticker,w,doc!.asOf,request?now():at);
    if(ids.has(result.id)) throw Error("One price instrument matched two symbols");
    ids.add(result.id);
    found.set(ticker,{...result,received:d.retrievedAt,digest:digest(d)});
  }
  for (const t of needed) {
    const saved=await original<DailyDelivery<string>>(path(t));
    if (!saved) {
      if (fixed.has(t)) throw Error("Sealed analyst comparison lost a price source");
      absent.push(t);
    } else if (request || saved.retrievedAt<=at) accept(saved,t);
  }
  if (collect) {
    for (const t of absent.slice(0,64)) {
      if (deadline.aborted || now()>=w.expires) break;
      if (requests>0) await pace(2100,undefined,{signal:deadline}).catch(()=>undefined);
      if (deadline.aborted || now()>=w.expires) break;
      await start();
      let delivery;
      try { delivery=await fetchDailyPreview(t,fetcher); }
      catch { break; } // Any transport or rate refusal ends this visit.
      try { accept(delivery,t); } catch { continue; } // Unverified days hold every affected fund.
      await durableJSON(path(t),delivery,true);
    }
  }
  const quotes=new Map([...found].map(([id,value])=>[id,value.close]));
  for (const {sample,symbols,eligible} of portfolios) {
    const old=sealed.get(sample.fund);
    if (old && !request && old.verifiedAt>at) continue;
    if (old && !eligible) throw Error("Sealed issuer set changed");
    if (!eligible || (!old && !request)) continue;
    if (symbols.some(t=>!found.has(t))) {
      if (old) throw Error("Incomplete sealed comparison");
      continue;
    }
    const verifiedAt=old?.verifiedAt??now();
    if (verifiedAt>=w.expires || verifiedAt<doc.asOf || symbols.some(t=>found.get(t)!.received>verifiedAt))
      throw Error("Inconsistent weekly analyst capture times");
    const proof=digest({binding,verifiedAt,doc:digest(doc),memberProof,days:w.days,sample,
      series:symbols.map(t=>[t,found.get(t)!.digest])});
    const signal=aggregateTargets(sample,w.days,quotes,verifiedAt,proof);
    if (!signal) throw Error("Insufficient verified targets");
    if (old && old.proof!==proof) throw Error("Analyst comparison changed since first verification");
    if (!old) await durableJSON(file(sample.fund),{fund:sample.fund,verifiedAt,proof},true);
    signals.push(signal);
    held.delete(sample.fund);
  }
  for (const [fund,seal] of sealed) if ((request || seal.verifiedAt<=at) && held.has(fund))
    throw Error("Sealed portfolio missing");
  return report();
}

export async function readDistances(root:string, at:string) {
  const w=distanceWindow(at);
  if (!w) return [];
  const folder=await directory(root,w,false);
  if (!folder) return [];
  const {signals}=await assemble(root,folder,w,at);
  validateDistance(signals,at,at);
  return signals;
}

// Call only with the publication lock held. This reader never opens
// credentials or billed endpoints. A weekly receipt is immutable.
export async function prepareDistances(root:string, request:typeof fetch=fetch) {
  const at=now(), w=distanceWindow(at);
  if (!w) return {status:"outside_window"} as const;
  const folder=await directory(root,w,true);
  const {signals,requests,held}=await assemble(root,folder!,w,at,request);
  const replay=await readDistances(root,now());
  if (!isDeepStrictEqual(signals,replay)) throw Error("Saved analyst comparison did not replay");
  return {status:held.length?"incomplete":"verified",through:w.through,requests,held,
    comparisons:signals.map(s=>({fund:s.instruments[0],companies:s.metrics[5].value,firms:s.metrics[3].value,pairs:s.metrics[4].value}))};
}

export async function verifyDistances(root:string, signals:Signal[], at:string) {
  const issued=signals.filter(isDistance);
  if (!issued.length) return;
  const reproduced=await readDistances(root,at);
  if (!isDeepStrictEqual(issued,reproduced)) throw Error("Analyst comparisons differ from the archived sources");
}
