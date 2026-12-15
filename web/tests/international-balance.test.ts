import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {inputReceipts} from "../lib/consensus/input-receipts.ts";
import {internationalSignal,regionalTrend} from "../lib/consensus/international-equity.ts";
import {foreignDurationSignal} from "../lib/consensus/foreign-duration-point.ts";
import {japanLongBonds} from "../lib/consensus/japan-long-bonds.ts";
import {INSTRUMENTS,type Instrument,type Snapshot,type Signal} from "../lib/consensus/types.ts";

const prior:Snapshot=JSON.parse(readFileSync("public/consensus/2026-12-15T12-53-18-971Z.json","utf8"));
const cutoff="2026-12-16T12:51:00.000Z",issuedAt="2026-12-16T12:55:00.000Z";
const day="2026-12-15",open="2026-12-16T14:30:00.000Z",retrievedAt="2026-12-16T12:38:00.000Z";
const sha256="d".repeat(64);
const view=(...signals:Signal[]):Snapshot=>({...prior,id:issuedAt.replace(/[:.]/g,"-"),issuedAt,cutoff,signals,
  matchedHours:undefined,preopenHours:undefined,tltChartCurrency:undefined,optionActivity:undefined});
const cell=(snapshot:Snapshot,fund:Instrument,at?:string)=>directionalPanel(snapshot,fund,at).find(r=>r.id==="international")!;
const yields=(end=3.67)=>foreignDurationSignal({twenty:[3.53,3.53],thirty:[3.68,end]},
  {vintageAt:"2026-12-15T15:00:00.000Z",retrievedAt,sha256},cutoff);
const trend=()=>regionalTrend(day,[-17,3,2,0,-2],retrievedAt,sha256);

test("two German maturities form a TLT comparison only for the intended opening",()=>{
  const s=view(yields());
  assert.equal(cell(s,"TLT").rule,"german-long-yields");
  assert.equal(cell(s,"TLT",open).score,1);
  assert.equal(cell(view(yields(3.68)),"TLT",open).score,0);
  assert.equal(cell(view(yields(3.69)),"TLT",open).score,-1);
  assert.equal(cell(s,"TLT","2026-12-16T14:30:00.001Z").score,null);
  for(const fund of INSTRUMENTS)if(fund!=="TLT")assert.equal(cell(s,fund).score,null);
  const receipt=inputReceipts(s).rows.find(r=>r.fund==="TLT")!.cells.find(c=>c.id==="international")!;
  assert.equal(receipt.kind,"observed");
  assert.equal(receipt.sources[0].name,"Deutsche Bundesbank");
  assert.equal(s.signals[0].scores.daily,null);
  const change=yields();change.metrics[2].value+=1;
  assert.equal(cell(view(change),"TLT").score,null);
});

test("current Japanese yields win even when neutral, and a foreign basket never stands in for bonds",()=>{
  const jgb=japanLongBonds({date:"2026-12-14",twenty:2,thirty:3},{date:day,twenty:2,thirty:3},
    {retrievedAt,sha256},cutoff);
  const row=cell(view(yields(),jgb,trend()),"TLT",open);
  assert.equal(row.rule,"long-japan-rates");
  assert.equal(row.score,0);
  assert.equal(cell(view(trend()),"TLT").score,null);
  jgb.source.retrievedAt=issuedAt;
  assert.equal(cell(view(jgb,yields()),"TLT",open).score,null);
});

test("four regions each count once, excluding the broad fund and distinguishing prices from indicators",()=>{
  for(const f of INSTRUMENTS.filter(t=>t!=="TLT")){
    const a=cell(view(trend()),f,open);
    assert.equal(a.rule,"regional-indicators");
    assert.equal(a.kind,"observed");
    assert.equal(a.score,1);
    assert.match(a.sources[0].attribution,/ETFIQ/);
    const ret=internationalSignal(day,[3.4,1,-1,-1,0],retrievedAt,sha256);
    const b=cell(view(ret),f,open);
    assert.equal(b.rule,"regional-returns");
    assert.equal(b.score,-1);
    assert.equal(cell(view(regionalTrend(day,[17,-2,8,0,0],retrievedAt,sha256)),f).score,0);
    assert.equal(cell(view(ret,trend()),f).score,null);
  }
});

test("no late, wrong-unit, mixed-date, duplicate-region, altered-balance or historical backfill",()=>{
  for(const modify of [
    (t:Signal)=>{t.metrics[1].label=t.metrics[0].label;},
    (t:Signal)=>{t.metrics[2].unit="%";},
    (t:Signal)=>{t.metrics[3].date="2026-12-14";},
    (t:Signal)=>{t.source.retrievedAt=issuedAt;},
    (t:Signal)=>{t.metrics[4].value=18;},
    (t:Signal)=>{t.series[0].value=0;},
  ]){
    const t=trend();modify(t);
    assert.equal(cell(view(t),"DIA").score,null);
  }
  assert.equal(cell(view(trend()),"IWM","2026-12-16T21:00:00.000Z").score,null);
  assert.equal(cell(view(trend()),"SPY","2026-12-16T14:30:00.001Z").score,null);
  const old=internationalSignal("2026-12-14",[0,-1,-1,-1,-1],"2026-12-15T12:37:00.000Z",sha256);
  assert.equal(cell({...view(old),cutoff:prior.cutoff,issuedAt:prior.issuedAt},"SPY").score,null);
  const primary=structuredClone(prior.signals.find(r=>r.id==="twse-taiex-return")!);
  const combined=cell(view(primary,trend()),"SPY");
  assert.equal(combined.rule,"taiex-total-return");
  assert.equal(combined.score,-1);
  primary.source.retrievedAt=issuedAt;
  assert.equal(cell(view(primary,trend()),"SPY").score,null);
});
