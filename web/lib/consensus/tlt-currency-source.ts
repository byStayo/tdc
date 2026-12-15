import {createHash} from "node:crypto";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {ECB_FIXES,ecbPoints,FX_CURRENCIES} from "./ecb-fixes.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {auctionId,currencyEffect,fxInputSet,validateCurrencyEffect} from "./tlt-currency.ts";
import {newestTltTrend,validateAuctionTrend} from "./tlt-auction-trend.ts";
import type {Signal,Snapshot} from "./types.ts";

type EcbFile={url:string;text:string;sha256:string;retrievedAt:string};
const dir=(root:string)=>join(root,".consensus/private-ecb-fixes/v1");
const location=(root:string,hash:string)=>{
  if(!/^[a-f0-9]{64}$/.test(hash))throw Error("Invalid ECB receipt reference");
  return join(dir(root),hash+".json");
};
function original(file:EcbFile,at:string) {
  if(file?.url!==ECB_FIXES || !rangeInstant(at) || !rangeInstant(file.retrievedAt) || file.retrievedAt>at ||
     typeof file.text!=="string" || file.text.length>400_000 ||
     file.sha256!==createHash("sha256").update(file.text).digest("hex"))
    throw Error("Wrong or late ECB original");
  const rates=ecbPoints(file.text),usd=rates.get("USD");
  const dates=Array.from(file.text.matchAll(/<Cube\s+time=['"]([^'"]+)['"]\s*>/g),m=>m[1]).reverse();
  if(!usd || dates.length<2 || dates.length>90 || dates.length!==usd.length ||
     dates.some((d,i)=>d!==usd[i].date || (i>0 && d<=dates[i-1])) ||
     dates.at(-1)!>file.retrievedAt.slice(0,10))throw Error("Missing or unordered ECB dates");
  return FX_CURRENCIES.map(c=>{
    const series=c==="EUR"?usd.map(p=>({...p,value:1})):rates.get(c);
    if(!series || series.length!==dates.length || series.some((p,i)=>p.date!==dates[i]))
      throw Error("Missing or extra ECB fixes");
    return series.map((p,i)=>({date:p.date,value:usd[i].value/p.value}));
  });
}
export async function retainEcb(root:string,file:EcbFile){
  const at=new Date().toISOString();
  original(file,at);
  const path=location(root,file.sha256);
  const saved=await readResearchReceipt<EcbFile>(path);
  if(saved){
    original(saved,at);
    if(saved.text!==file.text)throw Error("Conflicting ECB original");
    return;
  }
  await durableDirectory(dir(root),0o700);
  await durableJSON(path,file,true);
}
export async function verifiedEcbTime(root:string,fx:Signal[],cutoff:string) {
  const hash=fx[0].source.sha256;
  if(!hash)throw Error("No ECB fingerprint");
  const file=await readResearchReceipt<EcbFile>(location(root,hash));
  if(!file || file.sha256!==hash)throw Error("No matching ECB original");
  const series=original(file,cutoff);
  if(!isDeepStrictEqual(fx.map(s=>s.series),series))throw Error("Changed ECB data");
  return file.retrievedAt;
}
async function fromOriginal(root:string,snapshot:Snapshot) {
  const [, ...fx]=fxInputSet(snapshot.signals);
  return currencyEffect(snapshot.signals,snapshot.cutoff,await verifiedEcbTime(root,fx,snapshot.cutoff));
}
// The two trends cannot coexist. On a same-date tie prefer the closing
// auction only when it supports a complete, original-backed currency
// comparison. The sign and magnitude are never selection criteria.
export async function selectTltTrend(root:string,snapshot:Snapshot,regular:Signal|null,auction:Signal|null) {
  const preferred=newestTltTrend(regular,auction);
  if(!regular || !auction || regular.series[0].date!==auction.series[0].date)return preferred;
  try{
    validateAuctionTrend([auction],snapshot.cutoff);
    const {verifyTltAuctionOriginals}=await import("./tlt-auction-source.ts");
    await verifyTltAuctionOriginals(root,[auction],snapshot.cutoff);
    const inputs={...snapshot,signals:[auction,...snapshot.signals.filter(s=>s.family==="fx")]};
    await fromOriginal(root,inputs);
    return auction;
  }catch{
    return preferred;
  }
}

export async function attachCurrencyEffect(root:string,snapshot:Snapshot):Promise<Snapshot>{
  const updated={...snapshot};
  delete updated.tltCurrencyEffect;
  if(!updated.signals.some(s=>s.id===auctionId))return updated;
  try{
    updated.tltCurrencyEffect=await fromOriginal(root,updated);
  }catch{
    console.error("TLT currency comparison unavailable. Check the two session dates, original ECB file and closing return.");
  }
  return updated;
}
export async function verifyCurrencyOriginal(root:string,snapshot:Snapshot){
  if(snapshot.tltCurrencyEffect===undefined)return;
  validateCurrencyEffect(snapshot,snapshot.issuedAt);
  if(!isDeepStrictEqual(snapshot.tltCurrencyEffect,await fromOriginal(root,snapshot)))
    throw Error("TLT currency effect lacks the original ECB table");
}
