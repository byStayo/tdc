import {execFileSync} from "node:child_process";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {readFile} from "node:fs/promises";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";
import {durableJSON} from "../lib/publication-storage.ts";
import {archivePriceSources,ARCHIVE_DAYS} from "../lib/consensus/archive-price-sources.ts";
import {loadListingCloses} from "../lib/consensus/market-history-auctions.ts";
import {outcomeKey,outcomeWindowSessions} from "../lib/consensus/evaluation.ts";
import {HORIZONS,type HistoryEntry} from "../lib/consensus/types.ts";
import {digest} from "../lib/consensus/history.ts";
import {PUBLIC_OUTCOME_INDEX,validateOutcomeIndex} from "../lib/consensus/outcome-ledger.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {compareExit,exitCounts,type ExitWindow} from "../lib/consensus/exit-comparison.ts";
import {REVIEW_FOLDER} from "../lib/consensus/private-price-status.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const dir=resolve(root,".consensus/private-research/archive-prices-v1");
const archive="104ced9359346a0bd4f0d8efd2e2e1b7c8bff79bbd15390dadc18c7f1d015f11";
const sources="ebf2498eaac716783bca206f0ca1c467b563bd9e9da25ab68cadd3a30ca294c9";
const original=async<T>(file:string,hash:string)=>{
  const value=await readResearchReceipt<T>(file);
  if (!value||digest(value)!==hash) throw Error("Original evidence or inventory changed");
  return value;
};

async function run(){
  if(process.argv.length!==2) throw Error("This comparison accepts no live inputs");
  const history:HistoryEntry[]=JSON.parse(await readFile(resolve(root,"public/consensus/index.json"),"utf8")).slice(0,62);
  const approved=await original(resolve(dir,"reviewed-identities.json"),"8872ba99c9718823521a65e9f67495c0ba8e44674d0164febc13782d532846ef");
  const live:unknown=JSON.parse(await readFile(resolve(root,PUBLIC_OUTCOME_INDEX),"utf8"));
  validateOutcomeIndex(live);validateOutcomeIndex(approved);
  const accepted=new Set(live.map(digest));
  if (!approved.every(r=>accepted.has(digest(r)))) throw Error("Earlier outcomes changed");
  const known=new Set(approved.map(outcomeKey));
  const panel=await original<{input:string}>(resolve(dir,archive+".json"),archive);
  const listings=await original<{checks:{result:{fund:string};evidence:{listing:string|null}}[]}>(
    resolve(root,REVIEW_FOLDER,"daily-comparison-v1.json"),sources);
  const tape=new Map<string,{session:string;price:number}[]>();
  const asOf=new Date().toISOString();
  for(const fund of ["QQQ","TLT"] as const) {
    const saved=await loadListingCloses(root,fund,"2026-11-19","2026-12-11",{live:false,asOf});
    if(!saved||saved.sha256!==listings.checks.find(e=>e.result.fund===fund)?.evidence.listing)
      throw Error("Unverified listing trades");
    tape.set(fund,saved.rows);
  }
  const windows=new Map<string,ExitWindow>();
  const checks=await archivePriceSources(root,false,(fund,native,daily,cash)=>{
    if (fund!=="TLT"&&fund!=="QQQ") return;
    for(const horizon of HORIZONS) for(const issue of history) {
      if(known.has(outcomeKey({snapshotId:issue.id,instrument:fund,horizon}))) continue;
      const days=outcomeWindowSessions(issue.issuedAt,horizon,ARCHIVE_DAYS);
      if(!days.length) continue;
      const entry=days[0],exit=days.at(-1)!,name=[fund,horizon,entry].join("/");
      const prior=windows.get(name);
      if(prior) prior.editions++;
      else windows.set(name,{fund,horizon,entry,exit,editions:1,...compareExit(days,horizon,native,daily,cash,tape.get(fund)!)});
    }
  });
  if(panel.input!==digest({history,approved,checks})) throw Error("Archive originals or clock changed");
  const rows=[...windows.values()].sort((a,b)=>a.fund.localeCompare(b.fund)||a.entry.localeCompare(b.entry)||a.horizon.localeCompare(b.horizon));
  const totals=exitCounts(rows);
  if(totals.forecasts!==125||totals.short!==102) throw Error("Missing pending forecasts");
  const report={method:"archive-exit-agreement-v1",archive,sources,totals,rows,settlements:0,training:false};
  const python=JSON.parse(execFileSync("python3",["-B","scripts/verify-archive-exits.py"],
    {cwd:root,encoding:"utf8",timeout:90000,maxBuffer:100000}));
  if(digest(python)!==digest(rows)) throw Error("Price, share or ex-date comparison differs");
  const sha256=digest(report),path=resolve(dir,"verified-exits.json");
  if(!await readResearchReceipt(path)) await durableJSON(path,report,true);
  await original(path,sha256);
  return {sha256,totals,settlements:0,training:false};
}
const release=await acquirePublicationLock(root,"private-archive-exits");
let failure:{error:unknown}|undefined;
try {console.log(JSON.stringify(await run()));}
catch (error) {failure={error};throw error;}
finally {await finishPublicationLock(release,failure);}
