import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {
  analystSignals, EQUITY_FUNDS, etfEvidence, newsSignal, newsWindow, validateEtfEvidence,
} from "./etf-evidence.ts";
import {
  analystPath,articlePath,articleVotes,evidenceHash,fundDirectory,reviewNewsBreadth,ratingsRange,type EtfDocument,
} from "./etf-evidence-reader.ts";
import {RANGE_FUNDS,rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {sentisenseCredential,sentisenseResponse} from "./sentisense.ts";
import {newYorkDate} from "./time.ts";
import type {Signal} from "./types.ts";

const account=(root:string)=>join(root,".consensus/private-sentisense");
const folder=(root:string)=>join(account(root),"etf-evidence-v1");
const now=()=>new Date().toISOString();
type Request={file:string;path:string;check:(doc:EtfDocument,cutoff:string)=>void};
function plan(at:string) {
  const day=newYorkDate(at);
  // An unresolved exchange date prevents a five-day news window. Today's
  // fund directory and independent ratings still have a well-defined clock.
  let days:string[]=[];
  try{days=newsWindow(at);}catch{ /* Withhold news. Never bridge a calendar gap. */ }
  const directory:Request={file:"directory-"+day,path:"etfs",check:(doc,cutoff)=>{
    fundDirectory(doc,cutoff);
    if(newYorkDate(doc.retrievedAt)!==day) throw Error("Wrong daily fund directory");
  }};
  const ratings=EQUITY_FUNDS.map((fund):Request=>({
    file:"ratings-"+day+"-"+fund,path:analystPath(fund),check:(doc,cutoff)=>{ratingsRange(fund,doc,cutoff);},
  }));
  // News is immutable per UTC publication date. The moving window needs just
  // one fresh page per ETF on a normal weekday, even across long weekends.
  const pages=RANGE_FUNDS.map(fund=>days.map((date):Request=>({
    file:"news-"+date+"-"+fund,path:articlePath(fund,date),check:(doc,cutoff)=>{articleVotes(fund,date,doc,cutoff);},
  })));
  return {directory,ratings,pages,days};
}
const file=(root:string,r:Request)=>join(folder(root),r.file+".json");
async function load(root:string,r:Request,cutoff:string) {
  const saved=await readResearchReceipt<EtfDocument>(file(root,r));
  if(!saved) throw Error("Missing fund evidence");
  r.check(saved,cutoff);
  return saved;
}
const stamp=(docs:EtfDocument[])=>({
  retrievedAt:docs.map(d=>d.retrievedAt).sort().at(-1)!,sha256:evidenceHash(docs),
});

export async function loadEtfEvidence(root:string,cutoff:string) {
  return (await inspectEtfEvidence(root,cutoff)).signals;
}

async function inspectEtfEvidence(root:string,cutoff:string) {
  const {directory,ratings,pages,days}=plan(cutoff);
  const gaps:({fund:typeof RANGE_FUNDS[number]} & ReturnType<typeof reviewNewsBreadth>["counts"])[]=[];
  const reference=await load(root,directory,cutoff).catch(()=>null);
  const signals:Signal[]=[];
  if(!reference) return {signals,gaps};
  if(days.length===5)for(const [i,fund] of RANGE_FUNDS.entries()){
    try {
      const docs=await Promise.all(pages[i].map(p=>load(root,p,cutoff)));
      const {breadth,counts}=reviewNewsBreadth(docs.map((doc,j)=>articleVotes(fund,days[j],doc,cutoff)));
      if(!breadth) gaps.push({fund,...counts});
      if(breadth) signals.push(newsSignal(fund,breadth,stamp([reference,...docs]),cutoff));
    } catch { /* An incomplete page affects only this fund. */ }
  }
  try {
    const docs=await Promise.all(ratings.map(r=>load(root,r,cutoff)));
    const rows=docs.map((d,i)=>ratingsRange(EQUITY_FUNDS[i],d,cutoff));
    const times=rows.map(r=>r.computed).sort();
    if(Date.parse(times[3])-Date.parse(times[0])>300_000) throw Error("Ratings not observed together");
    signals.push(...analystSignals(rows.map(r=>r.bounds),times[3],stamp([reference,...docs]),cutoff));
  } catch { /* The peer ranges require all four funds. */ }
  validateEtfEvidence(signals,cutoff);
  return {signals,gaps};
}

export async function verifyEtfOriginals(root:string,signals:Signal[],cutoff:string){
  validateEtfEvidence(signals,cutoff);
  const requested=signals.filter(etfEvidence);
  if(!requested.length) return;
  const checked=new Map((await loadEtfEvidence(root,cutoff)).map(s=>[s.id,s]));
  for(const row of requested)
    if(!isDeepStrictEqual(checked.get(row.id),row)) throw Error("Fund measure does not match original deliveries");
}

// Import an already collected, complete same-day batch without pretending a
// second set of network requests was made. Every delivery keeps its own time.
export async function preserveEtfBatch(root:string,docs:EtfDocument[]){
  const cutoff=now();
  const {directory,ratings,pages}=plan(cutoff);
  const requests=[directory,...ratings,...pages.flat()];
  const byPath=new Map(docs.map(d=>[d.path,d]));
  if(byPath.size!==requests.length || docs.length!==requests.length) throw Error("Incomplete fund delivery set");
  for(const r of requests){
    const doc=byPath.get(r.path);
    if(!doc || newYorkDate(doc.retrievedAt)!==newYorkDate(cutoff)) throw Error("Missing same-day fund delivery");
    r.check(doc,cutoff);
    const prior=await readResearchReceipt(file(root,r));
    if(prior!==null && !isDeepStrictEqual(prior,doc)) throw Error("Cannot replace first fund capture");
  }
  await durableDirectory(folder(root),0o700);
  for(const r of requests) if(await readResearchReceipt(file(root,r))===null)
    await durableJSON(file(root,r),byPath.get(r.path),true);
}

type Options={
  scheduled:boolean; pause?:(ms:number)=>Promise<void>; receive?:typeof sentisenseResponse; clock?:()=>string;
};
export async function collectEtfEvidence(root:string,{scheduled,pause=wait,receive=sentisenseResponse,clock=now}:Options){
  const start=clock();
  if(!rangeInstant(start))throw Error("Invalid start time");
  const {directory,ratings,pages}=plan(start);
  const credential=await sentisenseCredential(account(root));
  const enabled=!!credential.apiKey && (!scheduled || credential.access==="configured");
  const day=newYorkDate(start);
  const attempts=join(folder(root),"attempts",day);
  let attempted=0,checked=0,invalid=0,stop=false;
  for(const r of [directory,...ratings,...pages.flat()]){
    const saved=await readResearchReceipt<EtfDocument>(file(root,r)).catch(()=>false as const);
    if(saved!==null){
      try {
        if(!saved)throw Error("Unreadable original");
        r.check(saved,clock());
        checked++;
      } catch {invalid++;if(r===directory)break;}
      continue;
    }
    if(!enabled || stop) continue;
    const marker=join(attempts,r.file+".json");
    if(await readResearchReceipt(marker)){stop=true;continue;}
    if(attempted) await pause(credential.access==="temporary"?6900:2600);
    const at=clock();
    if(newYorkDate(at)!==day || Date.parse(at)-Date.parse(start)>240_000){stop=true;continue;}
    await durableDirectory(attempts,0o700);
    await durableJSON(marker,{at,path:r.path},true);
    attempted++;
    let doc:EtfDocument;
    try {
      const {body,retrievedAt,sha256}=await receive(r.path,credential.apiKey);
      doc={path:r.path,text:new TextDecoder("utf-8",{fatal:true}).decode(body),retrievedAt,sha256};
    } catch {
      // Quota, authorization and ambiguous deliveries must never be retried.
      stop=true; continue;
    }
    try {
      if(newYorkDate(clock())!==day) throw Error("Collection crossed midnight");
      r.check(doc,clock());
    } catch {invalid++;if(r===directory)break;continue;}
    await durableJSON(file(root,r),doc,true);
    checked++;
  }
  const {signals,gaps}=await inspectEtfEvidence(root,clock());
  const news=signals.filter(s=>s.family==="news").length, analysts=signals.filter(s=>s.family==="analysts").length;
  const retained=checked===1+ratings.length+pages.flat().length;
  // A signed, complete batch can be read offline, including after a
  // temporary key expires. Distinguish sparse news from missing access.
  const status=signals.length===9?"complete":invalid?"source_review":stop?"interrupted":
    !retained ? (enabled?"partial":"access") :
    pages.some(items=>items.length!==5) ? "calendar" :
    analysts===4 && news+gaps.length===5 && gaps.length ? "sparse_news" : "source_review";
  return {status,attempted,checked,invalid,news,analysts,...(gaps.length ? {gaps} : {})};
}
