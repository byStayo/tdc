import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {ECB_FIXES,FX_CURRENCIES} from "../lib/consensus/ecb-fixes.ts";
import {observationDigest} from "../lib/consensus/history.ts";
import {auctionId} from "../lib/consensus/tlt-currency.ts";
import {chartId} from "../lib/consensus/tlt-chart-currency.ts";
import {retainEcb} from "../lib/consensus/tlt-currency-source.ts";
import {translation,validateTranslation} from "../lib/consensus/tlt-fx-translation.ts";
import {attachTranslation,verifyTranslation} from "../lib/consensus/tlt-fx-translation-source.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const base:Snapshot=JSON.parse(readFileSync(new URL("../public/consensus/2026-12-15T12-53-18-971Z.json",import.meta.url),"utf8"));
const from="2026-12-11",through="2026-12-14",retrievedAt="2026-12-15T12:50:00.107Z";
const text=[through,from].map(day=>"<Cube time='"+day+"'>"+["USD",...FX_CURRENCIES.slice(1)]
  .map((c,i)=>"<Cube currency='"+c+"' rate='"+(day===from?(i===0?1.01:1):i===1||i===2?0.98:1)+"'/>").join("")+"</Cube>").join("");
const file={text,sha256:createHash("sha256").update(text).digest("hex"),url:ECB_FIXES,retrievedAt};
function example(){
  const s=structuredClone(base);
  s.signals=s.signals.filter(x=>x.id!==chartId&&x.id!==auctionId);
  delete s.tltChartCurrency; delete s.tltCurrencyEffect;
  for(const [i,ccy] of FX_CURRENCIES.entries()){
    const signal=s.signals.find(x=>x.id==="fx-"+ccy)!;
    signal.source={...signal.source,retrievedAt,observedAt:through,sha256:file.sha256};
    signal.series=[{date:from,value:1.01},{date:through,value:i===1||i===2?1/0.98:1}];
    signal.metrics[0].value=signal.series[1].value;
    signal.metrics[1].value=(signal.series[1].value/1.01-1)*100;
  }
  return s;
}
test("Convert one US dollar into the seven currencies without assuming a TLT price",()=>{
  const s=example();
  const v=translation(s,retrievedAt);
  assert.deepEqual([v.from,v.through,v.stronger,v.weaker,v.medianPercent],[from,through,5,2,1]);
  const signed={...s,tltFxTranslation:v};
  validateTranslation(signed);
  assert.notEqual(observationDigest(signed),observationDigest(s));
  assert.equal(observationDigest(signed),observationDigest({...signed,tltFxTranslation:{...v,verifiedAt:s.cutoff}}));
  const field=(data:Snapshot)=>directionalPanel(data,"TLT").find(x=>x.id==="fx")!;
  assert.equal(field(s).score,null);
  const fx=field(signed);
  assert.deepEqual([fx.kind,fx.rule,fx.score,fx.sources.length],["observed","tlt-usd-translation",1,7]);
  assert.deepEqual(directionalPanel(s,"SPY"),directionalPanel(signed,"SPY"));
  assert.deepEqual(directionalPanel(s,"TLT").filter(x=>x.kind==="issued"),directionalPanel(signed,"TLT").filter(x=>x.kind==="issued"));
  assert.throws(()=>validateTranslation({...signed,tltFxTranslation:{...v,medianPercent:0}}));
  assert.throws(()=>validateTranslation({...signed,tltFxTranslation:null} as unknown as Snapshot));
});
test("Do not use an incomplete, stale, mismatched, late, duplicate or misquoted cross",()=>{
  const change:Array<(s:Snapshot)=>void>=[
    s=>{s.signals=s.signals.filter(x=>x.id!=="fx-JPY");},
    s=>s.signals.push(s.signals.find(x=>x.id==="fx-EUR")!),
    s=>{s.signals.find(x=>x.id==="fx-EUR")!.series[0].date="2026-12-10";},
    s=>{s.signals.find(x=>x.id==="fx-AUD")!.series[1].value=0;},
    s=>{s.signals.find(x=>x.id==="fx-AUD")!.source.sha256="b".repeat(64);},
    s=>{s.signals.find(x=>x.id==="fx-GBP")!.source.retrievedAt=s.issuedAt;},
    s=>{s.signals.find(x=>x.id==="fx-CHF")!.unit="EUR";},
    s=>{s.signals.find(x=>x.id==="fx-CHF")!.metrics[0].label="USD";},
    s=>{s.signals.find(x=>x.id==="fx-CAD")!.source.observedAt=from;},
    s=>{s.issuedAt="2026-12-15T14:30:00.000Z";},
    s=>{s.cutoff="2026-12-15T11:00:00.000Z";},
    s=>{s.signals.push({...s.signals[0],id:auctionId});},
    s=>{s.signals.push({...s.signals[0],id:chartId});},
  ];
  for(const mutate of change){const s=example();mutate(s);assert.throws(()=>translation(s,retrievedAt));}
  assert.throws(()=>translation(example(),"2026-12-14T14:59:00.000Z"));
  assert.throws(()=>translation(example(),base.issuedAt));
});
test("Independent archive is mandatory and a failed primary must never fall through",async()=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-ecb-translation-"));
  try{
    const blank=example();
    await assert.rejects(()=>verifyTranslation(root,{...blank,tltFxTranslation:translation(blank,retrievedAt)}));
    await retainEcb(root,file);
    const signed=await attachTranslation(root,blank);
    assert.ok(signed.tltFxTranslation);
    await verifyTranslation(root,signed);
    signed.signals.find(x=>x.id==="fx-JPY")!.series[0].value+=0.0001;
    await assert.rejects(()=>verifyTranslation(root,signed));
    const original=await attachTranslation(root,base);
    assert.equal(original.tltFxTranslation,undefined);
    const bad=structuredClone(base);delete bad.tltChartCurrency;
    assert.equal((await attachTranslation(root,bad)).tltFxTranslation,undefined);
  }finally{await rm(root,{recursive:true,force:true});}
});
