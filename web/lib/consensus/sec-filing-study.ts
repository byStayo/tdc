import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync } from "node:zlib";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import type { SessionPrice } from "./evaluation.ts";
import { extendedResearchSession, extendedResearchSessions } from "./extended-research-calendar.ts";
import { digest, verifyPublicationTree } from "./history.ts";
import { isFullKibotSession } from "./kibot.ts";
import { trainCandidate, type TrainingRow } from "./learning.ts";
import { boundary, controlHash, prelaunchPrices } from "./prelaunch-domestic-prices.ts";
import { rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { countReports, filingContrasts, filingUrl, type ReportCounts } from "./sec-filing-counts.ts";
import { newYorkTimestamp } from "./time.ts";

const method="prelaunch-sec-current-reports-v1";
const policyHash="899f42f5adc083cc9f5346418ccd65b9a6f6fd4999e9e18f655950f0e76f3c6d";
const calendarHash="abcd3e2f28926cb7549d71047ff07fcd909bb1bced2c2d0534b07bd281d6e31f";
const sourcesHash="814db1e5d1ee1a848f8922e8e3c9b0c63b44c09527ab681ad10e5373e274314d";
const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
const period=["2023-01-03","2025-12-31"] as const;
type Clock={source:string; target:string; after:string; cutoff:string};
type Meta=Clock & { status:string; url:string; catalogSha256:string; lastModifiedAt:string;
  capturedAt:string; bytes:number; sha256:string; all:number; otherDateRows:number };

async function original(path:string) {
  const stat=await lstat(path);
  if (!stat.isFile() || stat.mode&0o077 || !stat.size || stat.size>4_000_000)
    throw Error("Missing or nonprivate historic EDGAR input");
  return readFile(path);
}

export function filingDays() {
  const dates=extendedResearchSessions(...period);
  const pairs:Clock[]=[];
  for (let i=1;i<dates.length;i++) {
    const s=extendedResearchSession(dates[i-1])!, t=extendedResearchSession(dates[i])!;
    if (!isFullKibotSession(s.openAt,s.closeAt) || !isFullKibotSession(t.openAt,t.closeAt)) continue;
    pairs.push({source:s.session,target:t.session,after:s.closeAt,
      cutoff:newYorkTimestamp(t.session.replaceAll("-","")+"T074800")!});
  }
  return pairs;
}

export async function verifyFilingInputs(root:string) {
  const dir=join(root,".consensus/private-sec-ownership-flow");
  const days=filingDays(), calendar=await original(join(dir,"calendar.json"));
  if (days.length!==735 || hash(calendar)!==calendarHash || !isDeepStrictEqual(days,JSON.parse(calendar.toString())))
    throw Error("The frozen SEC session calendar changed");
  const pinned=createHash("sha256");
  const directories=new Map<string,{sha:string; files:Set<string>}>();
  for(const year of [2023,2024,2025]) for(let q=1;q<=4;q++){
    const key=year+"/QTR"+q;
    const body=await original(join(dir,"catalogs",key.replace("/","-")+".json"));
    pinned.update(body);
    const {directory}=JSON.parse(body.toString());
    if (directory.name!=="daily-index/"+key+"/") throw Error("Incorrect SEC quarter");
    directories.set(key,{sha:hash(body),files:new Set(directory.item.map((f:{name:string})=>f.name))});
  }
  const counts:ReportCounts[]=[], missed:string[]=[], late:string[]=[];
  const bySource=new Map(days.map(d=>[d.source,d]));
  for(const day of days){
    const file=join(dir,"days",day.source);
    const receipt=await original(file+".json");
    pinned.update(receipt);
    const m:Meta=JSON.parse(receipt.toString());
    const expected=filingUrl(day.source);
    if (m.url!==expected || m.source!==day.source || m.target!==day.target || m.after!==day.after || m.cutoff!==day.cutoff)
      throw Error("Wrong dated SEC receipt "+day.source);
    if(m.status==="provider_missing") {
      const segments=expected.split("/");
      const quarter=directories.get(segments.slice(-3,-1).join("/"))!;
      if (quarter.files.has(segments.at(-1)!) || m.catalogSha256!==quarter.sha)
        throw Error("A missing daily index is not confirmed by its catalogue");
      missed.push(day.source); continue;
    }
    const data=gunzipSync(await original(file+".idx.gz"),{maxOutputLength:4_000_000});
    if (hash(data)!==m.sha256 || data.length!==m.bytes || !rangeInstant(m.lastModifiedAt) ||
      !rangeInstant(m.capturedAt) || m.lastModifiedAt>m.capturedAt) throw Error("SEC original differs "+day.source);
    if (m.lastModifiedAt<day.after || m.lastModifiedAt>=day.cutoff) {
      if (m.status!=="outside_release_window") throw Error("Incorrect historical availability");
      late.push(day.source); continue;
    }
    const {filings,otherDates,...tally}=countReports(day.source,data);
    if (m.status!=="qualified" || filings!==m.all || otherDates!==m.otherDateRows)
      throw Error("Incomplete filing counts "+day.source);
    counts.push(tally);
  }
  const features=filingContrasts(counts).map(c=>({...bySource.get(c.source)!,...c}));
  if (pinned.digest("hex")!==sourcesHash || counts.length!==716 || missed.length!==7 ||
      late.length!==12 || features.length!==676) throw Error("The preregistered SEC evidence changed");
  return {features, inventory:{qualified:counts.length,missed,late,countsHash:digest(counts),
    standalone:counts.reduce((t,c)=>t+c.standalone,0), periodic:counts.reduce((t,c)=>t+c.periodic,0)}};
}

type History = Awaited<ReturnType<typeof verifyFilingInputs>>["features"];
export function filingRows(fund:RangeFund,prices:SessionPrice[],observed:History) {
  if (fund==="TLT") throw Error("Outside the registered equity universe");
  const calendar=new Map(prices.map(p=>[p.session,p]));
  if (calendar.size!==prices.length) throw Error("Duplicate domestic price");
  return observed.map((v,i):TrainingRow=>{
    const p=calendar.get(v.target), clock=extendedResearchSession(v.target);
    if (!p || !clock || p.openAt!==clock.openAt || p.closeAt!==clock.closeAt ||
        !(v.after<v.cutoff && v.cutoff<p.openAt && p.closeAt<boundary) ||
        (i>0 && observed[i-1].target>=v.target) || !isFullKibotSession(p.openAt,p.closeAt) ||
        ![p.open,p.close].every(n=>Number.isFinite(n) && n>0) ||
        ![v.periodicChange,v.standaloneChange].every(Number.isFinite))
      throw Error("Misaligned filing target or features");
    return {id:fund+":"+v.target,engineVersion:method,issuedAt:v.cutoff,labelKnownAt:p.closeAt,
      up:p.close>p.open?1:0,features:[v.periodicChange,v.standaloneChange]};
  });
}

export function scoreFilingRows(fund:RangeFund, rows:TrainingRow[]){
  const control=trainCandidate(rows.map(r=>({...r,features:[r.features[0]]})),boundary);
  const treatment=trainCandidate(rows,boundary);
  if (treatment.status!=="evaluated" || control.status!=="evaluated" ||
      !isDeepStrictEqual(control.split,treatment.split) ||
      control.coinBrier!==treatment.coinBrier || control.baseRateBrier!==treatment.baseRateBrier)
    throw Error("No matched controls for "+fund);
  return {fund,samples:treatment.samples,...treatment.split,control:control.candidateBrier,
    currentReports:treatment.candidateBrier,baseRate:treatment.baseRateBrier,coin:treatment.coinBrier,
    improvement:control.candidateBrier-treatment.candidateBrier,
    researchPass:treatment.promoted && treatment.candidateBrier<control.candidateBrier-0.01,
    controlHash:control.datasetHash,candidateHash:treatment.datasetHash};
}

export async function screenCurrentReports(root:string,seal:boolean) {
  if(hash(await readFile(join(root,"docs/SEC_CURRENT_REPORTS_STUDY.md")))!==policyHash)
    throw Error("Historical SEC design differs from its commitment");
  const {history}=await verifyPublicationTree(root);
  if(history[0]?.issuedAt!==boundary) throw Error("First issue changed");
  const folder=join(root,".consensus/private-research",method);
  const location=join(folder,"comparison.json");
  const previous=await readResearchReceipt<unknown>(location);
  if(!previous && !seal) throw Error("Historical report has not been sealed");
  const {features,inventory}=await verifyFilingInputs(root);
  const controls=(await prelaunchPrices(root)).filter(row=>row.fund!=="TLT");
  if(controls.map(c=>c.fund).join(",")!=="SPY,QQQ,IWM,DIA") throw Error("Missing registered equity ETF");
  const comparisons=controls.map(({fund,prices})=>scoreFilingRows(fund,filingRows(fund,prices,features)));
  const result={method,policyHash,calendarHash,sourcesHash,controlHash,boundary,period,inventory,
    prices:controls.map(({fund,hash})=>({fund,hash})),comparisons};
  if(previous && !isDeepStrictEqual(previous,result)) throw Error("Historical SEC comparison did not reproduce");
  if(!previous) {
    await durableDirectory(folder,0o700);
    await durableJSON(location,result,true);
  }
  return {status:previous?"reproduced":"sealed",qualified:inventory.qualified,standalone:inventory.standalone,
    periodic:inventory.periodic,comparisons:comparisons.map(({controlHash,candidateHash,...scores})=>scores),
    digest:digest(result)};
}
