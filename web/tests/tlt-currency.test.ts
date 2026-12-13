import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm,unlink} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {ECB_FIXES,FX_CURRENCIES} from "../lib/consensus/ecb-fixes.ts";
import {observationDigest} from "../lib/consensus/history.ts";
import {auctionTrendSignal} from "../lib/consensus/tlt-auction-trend.ts";
import {currencyEffect,validateCurrencyEffect} from "../lib/consensus/tlt-currency.ts";
import {attachCurrencyEffect,retainEcb,verifyCurrencyOriginal} from "../lib/consensus/tlt-currency-source.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const cutoff="2026-12-13T09:30:00.000Z",from="2026-12-10",through="2026-12-11";
const digest=(text:string)=>createHash("sha256").update(text).digest("hex");
const text=[through,from].map(d=>"<Cube time='"+d+"'>"+
  ["USD",...FX_CURRENCIES.slice(1)].map((c,i)=>"<Cube currency='"+c+"' rate='"+
    (i===0?(d===through?1:1.01):i<=2 && d===through?0.98:1)+"'/>").join("")+"</Cube>").join("");
const file={text,sha256:digest(text),url:ECB_FIXES,retrievedAt:cutoff};
async function base(){
  const saved:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T05-19-25-787Z.json",import.meta.url),"utf8"));
  const auction=auctionTrendSignal({observedAt:through+"T21:00:01.000Z",values:[-1,2]},cutoff,digest("a"));
  for(const [i,ccy] of FX_CURRENCIES.entries()){
    const s=saved.signals.find(s=>s.id==="fx-"+ccy)!;
    s.source={...s.source,retrievedAt:cutoff,observedAt:through,sha256:file.sha256};
    s.series=[{date:from,value:1.01},{date:through,value:i===1||i===2?1/0.98:1}];
  }
  return {...saved,cutoff,issuedAt:cutoff,signals:[...saved.signals,auction]};
}

test("USD per local unit is inverted, then scaled by TLT's gross dividend-adjusted return",async()=>{
  const s=await base(),tltCurrencyEffect=currencyEffect(s.signals,cutoff,cutoff);
  const withFx={...s,tltCurrencyEffect};
  assert.equal(tltCurrencyEffect.medianPoints,0.99);
  assert.equal(tltCurrencyEffect.helped,5);
  assert.equal(tltCurrencyEffect.hurt,2);
  assert.notEqual(observationDigest(s),observationDigest(withFx));
  const cell=(v:Snapshot,at?:string)=>directionalPanel(v,"TLT",at).find(r=>r.id==="fx")!;
  assert.equal(cell(s).kind,"pending");
  assert.equal(cell(withFx).kind,"observed");
  assert.equal(cell(withFx).score,1);
  assert.equal(cell(withFx).sources.length,8);
  assert.equal(cell(withFx,"2026-12-15T14:30:00.000Z").score,null);
  assert.deepEqual(directionalPanel(s,"SPY"),directionalPanel(withFx,"SPY"));
  tltCurrencyEffect.helped++;
  assert.throws(()=>validateCurrencyEffect(withFx));
});
test("reject incomplete, mixed, stale or mistimed currency sets and an extra eligible fix",async()=>{
  const s=await base();
  const idx=s.signals.findIndex(t=>t.id==="fx-CHF");
  for(const bad of [
    {unit:"CHF"},{instruments:["SPY"]},{status:"stale"},
    {series:[{date:"2026-12-09",value:1},{date:through,value:2}]},
    {series:[{date:from,value:1},{date:through,value:0}]},
    {source:{...s.signals[idx].source,sha256:digest("x")}},
  ]){
    const set=structuredClone(s.signals);
    Object.assign(set[idx],bad);
    assert.throws(()=>currencyEffect(set,cutoff,cutoff));
  }
  assert.throws(()=>currencyEffect([...s.signals,s.signals[idx]],cutoff,cutoff));
  assert.throws(()=>currencyEffect(s.signals.slice(0,-1),cutoff,cutoff));
  assert.throws(()=>currencyEffect(s.signals,cutoff,through+"T14:59:59.000Z"));
  assert.throws(()=>currencyEffect(s.signals,cutoff,"2026-12-13T10:00:00.000Z"));
  assert.throws(()=>currencyEffect(s.signals,"2026-12-15T13:00:00.000Z",cutoff));
});
test("require original bytes and verify every published cross before adding the comparison",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"tdc-currencies-"));
  try{
    const snapshot=await base();
    const altered=text.replace("currency='GBP'","currency='USD'");
    await assert.rejects(retainEcb(dir,{...file,text:altered,sha256:digest(altered)}));
    await assert.rejects(retainEcb(dir,{...file,sha256:digest("wrong")}));
    await retainEcb(dir,file);
    const next=await attachCurrencyEffect(dir,snapshot);
    assert.equal(next.tltCurrencyEffect?.medianPoints,0.99);
    await verifyCurrencyOriginal(dir,next);
    const changed=structuredClone(next);
    changed.signals.find(s=>s.id==="fx-GBP")!.series[0].value+=0.00001;
    await assert.rejects(verifyCurrencyOriginal(dir,changed));
    await unlink(join(dir,".consensus/private-ecb-fixes/v1",file.sha256+".json"));
    await assert.rejects(verifyCurrencyOriginal(dir,next));
    assert.equal((await attachCurrencyEffect(dir,next)).tltCurrencyEffect,undefined);
  } finally {await rm(dir,{recursive:true,force:true});}
});
