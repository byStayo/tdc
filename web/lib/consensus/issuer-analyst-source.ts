import {createHash} from "node:crypto";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory, durableJSON} from "../publication-storage.ts";
import {guidanceBounds} from "./guidance.ts";
import {
  ANALYST_NAMES, GUIDED_NAMES, REVENUE_ID, TARGET_ID, revenueExpectations, targetBreadth, targetWindow, type AnalystName,
} from "./issuer-analyst.ts";
import {sampleCompany, type SampleCompany} from "./analyst-holdings.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {sentisenseCredential, sentisenseResponse} from "./sentisense.ts";
import {newYorkDate} from "./time.ts";
import type {Signal, Snapshot} from "./types.ts";

type Source = "history" | "estimates";
export type AnalystDelivery = {route:string; text:string; sha256:string; retrievedAt:string};
type Packet = {version:string; day:string; kind:Source; originals:AnalystDelivery[]};
type Receipt = {packet:Packet; sha256:string};
type Point = {snapshotDate:string; observedAt:string; observedAtEpoch:number; targetLow:number; targetMean:number;
  targetHigh:number; numberOfAnalysts:number};
type CompanyHistory = {ticker:string; from:string; to:string; history:Point[]; count:number};
type Period = {periodType:string; periodLabel:string; fiscalPeriodEnd:string; fiscalQuarter:string;
  revenueLow:number; revenueMean:number; revenueHigh:number; numberOfAnalystsRevenue:number};
type CompanyForecast = {ticker:string; estimates:Period[]};
const dir = (root:string) => join(root,".consensus/private-sentisense");
const folder = (root:string) => join(dir(root),"issuer-estimates-v1");
const version = "issuer-targets-revenue-v1";
const path = (root:string, kind:Source, at:string) => join(folder(root),newYorkDate(at)+"-"+kind+".json");
const sha = (text:string) => createHash("sha256").update(text).digest("hex");
const digest = (input:unknown) => sha(JSON.stringify(input));
const now = () => new Date().toISOString();
const date = (day:string) => typeof day==="string" && /^\d{4}-\d\d-\d\d$/.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day;
const validBand = (low:number, mean:number, high:number, n:number) => [low,mean,high].every(v=>Number.isFinite(v) && v>0) &&
  low<=mean && mean<=high && Number.isSafeInteger(n) && n>=3;

type TargetCompany=AnalystName | SampleCompany;
export function analystRoute(name:TargetCompany,kind:Source,asOf:string) {
  if (!["history","estimates"].includes(kind) ||
      (!ANALYST_NAMES.some(t=>t===name) && !(kind==="history" && sampleCompany(name))))
    throw Error("Unknown issuer route");
  const {from,to} = targetWindow(asOf);
  return "analyst/"+name+"/"+(kind==="history" ? "consensus/history?from="+from+"&to="+to+"&limit=30" : "estimates");
}

function decode(doc:AnalystDelivery,name:TargetCompany,kind:Source,cutoff:string) {
  if (!rangeInstant(cutoff) || !rangeInstant(doc.retrievedAt) || doc.retrievedAt>cutoff ||
      newYorkDate(doc.retrievedAt)!==newYorkDate(cutoff) || doc.route!==analystRoute(name,kind,cutoff) ||
      typeof doc.text!=="string" || Buffer.byteLength(doc.text)>98_000 || sha(doc.text)!==doc.sha256 ||
      /ss_live_|keep-url|api_key|claim_token/i.test(doc.text))
    throw Error("Invalid issuer request, time or fingerprint");
  const body = JSON.parse(doc.text);
  if (body.data?.ticker!==name || !Number.isSafeInteger(body.totalCount) || body.totalCount<1 ||
      (body.isPreview!==true && body.isPreview!==false) ||
      (body.isPreview ? body.previewReason!=="PRO_REQUIRED" : body.previewReason!==null))
    throw Error("Unverified issuer or access response");
  return body;
}

export function readTargets(doc:AnalystDelivery,name:TargetCompany,cutoff:string) {
  const {data,totalCount} = decode(doc,name,"history",cutoff);
  const h:CompanyHistory = data;
  const {from,to,session,previous} = targetWindow(cutoff);
  if (h.from!==from || h.to!==to || !Array.isArray(h.history) || h.count!==h.history.length ||
      !h.count || h.count>30 || totalCount!==h.count) throw Error("Truncated analyst history");
  for (const [i,row] of h.history.entries()) {
    if (!date(row.snapshotDate) || row.snapshotDate<from || row.snapshotDate>to ||
        !Number.isSafeInteger(row.observedAtEpoch) || row.observedAtEpoch*1000!==Date.parse(row.observedAt) ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(row.observedAt) ||
        new Date(row.observedAt).toISOString()!==row.observedAt.replace("Z",".000Z") ||
        newYorkDate(row.observedAt)!==row.snapshotDate || Date.parse(row.observedAt)>Date.parse(doc.retrievedAt) ||
        (i>0 && (h.history[i-1].snapshotDate>=row.snapshotDate || h.history[i-1].observedAt>=row.observedAt)) ||
        !validBand(row.targetLow,row.targetMean,row.targetHigh,row.numberOfAnalysts))
      throw Error("Invalid price target band or date");
  }
  const a = h.history.find(r=>r.snapshotDate===previous), b = h.history.find(r=>r.snapshotDate===session);
  if (!a || !b) throw Error("Missing exact five-session target window");
  return {observedAt:new Date(b.observedAt).toISOString(),
    change:a.numberOfAnalysts===b.numberOfAnalysts ? Math.sign(b.targetMean-a.targetMean) : null};
}

export function readForecast(doc:AnalystDelivery,name:AnalystName,cutoff:string) {
  const {data} = decode(doc,name,"estimates",cutoff);
  const rows:CompanyForecast = data;
  if (!Array.isArray(rows.estimates) || rows.estimates.length>4) throw Error("Invalid forecast panel");
  const quarters = rows.estimates.filter(r=>r.periodType==="CURRENT_QUARTER");
  const q = quarters[0], day = newYorkDate(cutoff);
  if (quarters.length!==1 || !date(q.fiscalPeriodEnd) || !/^Q[1-4] 20\d\d$/.test(q.fiscalQuarter) ||
      !date(q.periodLabel) || q.periodLabel<=day || q.periodLabel<=q.fiscalPeriodEnd ||
      (Date.parse(q.periodLabel)-Date.parse(q.fiscalPeriodEnd))/86400000>100 ||
      (Date.parse(q.fiscalPeriodEnd)-Date.parse(day))/86400000>120 ||
      !validBand(q.revenueLow,q.revenueMean,q.revenueHigh,q.numberOfAnalystsRevenue))
    throw Error("Need an unreported fiscal quarter and a complete USD revenue band");
  return {period:"FY"+q.fiscalQuarter.slice(3)+" "+q.fiscalQuarter.slice(0,2),
    meanUSD:q.revenueMean, end:q.fiscalPeriodEnd};
}

function checked(receipt:Receipt,kind:Source,cutoff:string) {
  const p=receipt.packet;
  if (p.version!==version || p.day!==newYorkDate(cutoff) || p.kind!==kind ||
      !Array.isArray(p.originals) || p.originals.length!==ANALYST_NAMES.length || receipt.sha256!==digest(p))
    throw Error("Different daily estimate receipt");
  const outputs = p.originals.map((doc,i)=>kind==="history" ?
    readTargets(doc,ANALYST_NAMES[i],cutoff) : readForecast(doc,ANALYST_NAMES[i],cutoff));
  const clocks=p.originals.map(r=>r.retrievedAt).sort();
  if (Date.parse(clocks.at(-1)!)-Date.parse(clocks[0])>5*60_000)
    throw Error("Issuer sources were not collected together");
  return {outputs,retrievedAt:clocks.at(-1)!,sha256:receipt.sha256};
}

export async function preserveAnalystOriginals(root:string,kind:Source,originals:AnalystDelivery[]) {
  const at=now(), packet={version,day:newYorkDate(at),kind,originals};
  const receipt={packet,sha256:digest(packet)};
  checked(receipt,kind,at);
  await durableDirectory(folder(root),0o700);
  await durableJSON(path(root,kind,at),receipt,true);
}

async function load(root:string,kind:Source,cutoff:string) {
  const receipt=await readResearchReceipt<Receipt>(path(root,kind,cutoff));
  if (!receipt) throw Error("No reviewed daily issuer observations");
  return checked(receipt,kind,cutoff);
}

export async function retainedMicrosoft(root:string,cutoff:string) {
  const saved=await readResearchReceipt<Receipt>(path(root,"history",cutoff));
  if(!saved)return;
  checked(saved,"history",cutoff);
  return saved.packet.originals[ANALYST_NAMES.indexOf("MSFT")];
}

export async function readTargetSample(root:string,cutoff:string) {
  const {outputs,retrievedAt,sha256}=await load(root,"history",cutoff);
  const values=outputs.map(r=>{
    if (!("change" in r)) throw Error("Wrong issuer source");
    return r;
  });
  const count=(sign:number)=>values.filter(v=>v.change===sign).length;
  const clocks = values.map(r=>r.observedAt).sort();
  return { firstObservedAt: clocks[0], signal: targetBreadth([count(1),count(-1),count(0)],clocks.at(-1)!,{retrievedAt,sha256}) };
}

export async function loadTargetBreadth(root:string,cutoff:string) {
  return (await readTargetSample(root,cutoff)).signal;
}

// Microsoft uses calendar quarter ends. AMD, NVIDIA and Qualcomm use
// fiscal weeks, so the next reporting quarter spans 13 or 14 whole weeks.
function followingQuarter(ticker:typeof GUIDED_NAMES[number], last:string, next:string) {
  if (ticker!=="MSFT") return [91,98].includes((Date.parse(next)-Date.parse(last))/86400000);
  if (!/(?:-03-31|-06-30|-09-30|-12-31)$/.test(last)) return false;
  const d = new Date(last);
  return next===new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+4,0)).toISOString().slice(0,10);
}

export async function loadRevenueExpectations(root:string,snapshot:Pick<Snapshot,"signals"|"review"|"cutoff">) {
  const {review,signals,cutoff}=snapshot;
  const {outputs,retrievedAt,sha256}=await load(root,"estimates",cutoff);
  const matches = GUIDED_NAMES.map(ticker=>{
    const forecast=outputs[ANALYST_NAMES.indexOf(ticker)];
    const range=review?.guidance?.find(r=>r.ticker===ticker);
    const source=review?.sources.find(s=>s.id===range?.sourceId);
    const earnings=signals.find(s=>s.id==="earnings-"+ticker && s.status==="available");
    const last=earnings?.series.at(-1)?.date;
    const seen=source?.publishedAt;
    if (!("meanUSD" in forecast) || !range || !source || !last || source.retrievedAt>cutoff ||
        !rangeInstant(source.retrievedAt) || !date(last) || forecast.period!==range.fiscalPeriod ||
        !seen || !Number.isFinite(Date.parse(seen)) || seen.slice(0,10)<last ||
        (date(seen) ? seen>=newYorkDate(retrievedAt) : Date.parse(seen)>Date.parse(retrievedAt)) ||
        !earnings || !rangeInstant(earnings.source.retrievedAt) || earnings.source.retrievedAt>cutoff ||
        !/^[a-f0-9]{64}$/.test(source.sha256) ||
        !followingQuarter(ticker,last,forecast.end))
      throw Error("Management evidence does not cover the same upcoming fiscal quarter");
    const {low,high}=guidanceBounds(range);
    if (!Number.isFinite(low) || !Number.isFinite(high) || low<=0 || high<low)
      throw Error("Incomplete revenue guidance");
    const band = forecast.meanUSD < low*1e9 ? -1 : forecast.meanUSD > high*1e9 ? 1 : 0;
    return {ticker,band,range,source,previousPeriod:last};
  });
  const count=(band:number)=>matches.filter(m=>m.band===band).length;
  return revenueExpectations([count(-1),count(0),count(1)],{retrievedAt,sha256:digest({sha256,matches})});
}

export async function verifyIssuerAnalystOriginals(root:string,snapshot:Snapshot) {
  for (const signal of snapshot.signals) {
    if (signal.id!==TARGET_ID && signal.id!==REVENUE_ID) continue;
    const replay=signal.id===TARGET_ID ? await loadTargetBreadth(root,snapshot.cutoff) :
      await loadRevenueExpectations(root,snapshot);
    if (!isDeepStrictEqual(replay,signal)) throw Error("Analyst summary differs from its original records");
  }
}

export async function issuerPanel(root:string,snapshot:Snapshot) {
  const result:Signal[]=[];
  for (const fn of [()=>loadTargetBreadth(root,snapshot.cutoff),()=>loadRevenueExpectations(root,snapshot)]) {
    try {result.push(await fn());}
    catch { /* Leave only this comparison pending. */ }
  }
  return result;
}

type Options = {scheduled:boolean; pause?:(ms:number)=>Promise<void>; receive?:typeof sentisenseResponse};
export async function collectIssuerAnalysts(root:string,{scheduled, pause=wait, receive=sentisenseResponse}:Options) {
  const at=now();
  const credential=await sentisenseCredential(dir(root));
  const ready=credential.apiKey && (!scheduled || credential.access==="configured");
  const states:Record<Source,string>={history:"unavailable",estimates:"unavailable"};
  let attempted=0, stop=false;
  for (const kind of ["history","estimates"] as const) {
    const existing=await readResearchReceipt<Receipt>(path(root,kind,at));
    if (existing) {
      checked(existing,kind,at);
      states[kind]="checked";
      continue;
    }
    if (!ready || stop) { states[kind]=ready?"skipped":"access"; continue; }
    const marker=join(folder(root),newYorkDate(at)+"-"+kind+"-attempt.json");
    if (await readResearchReceipt(marker)) { states[kind]="attempted"; stop=true; continue; }
    await durableDirectory(folder(root),0o700);
    await durableJSON(marker,{at,kind},true);
    const capture:AnalystDelivery[]=[];
    try {
      for (const name of ANALYST_NAMES) {
        if (attempted) await pause(credential.access==="temporary"?6700:2600);
        if (Date.now()-Date.parse(at)>150000) throw Error("Issuer collection exceeded its bound");
        const route=analystRoute(name,kind,at);
        attempted++;
        const {body,sha256,retrievedAt}=await receive(route,credential.apiKey);
        capture.push({route,text:new TextDecoder("utf-8",{fatal:true}).decode(body),sha256,retrievedAt});
      }
      await preserveAnalystOriginals(root,kind,capture);
      states[kind]="checked";
    } catch {
      stop=true;
      states[kind]="unavailable";
    }
  }
  return {states,attempted};
}
