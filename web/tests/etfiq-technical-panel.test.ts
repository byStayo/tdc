import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {etfiqTechnicals,replaceTechnicals} from "../lib/consensus/etfiq-technicals.ts";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";
import {INSTRUMENTS,type Instrument,type Snapshot} from "../lib/consensus/types.ts";
import {regularChartExpiry} from "../lib/consensus/regular-chart.ts";
import {exchangeSessions} from "../lib/consensus/exchange-calendar.ts";
import {technicalExpiry} from "../lib/consensus/etfiq-technical-panel.ts";

const load=():Snapshot=>JSON.parse(readFileSync(new URL("../public/consensus/2026-12-15T12-53-18-971Z.json",import.meta.url),"utf8"));
const stamp={sha256:"9".repeat(64),retrievedAt:"2026-12-15T12:45:00.000Z"};
const entry="2026-12-15T14:30:00.000Z";
const signal=(s:Snapshot,i:Instrument,at?:string)=>directionalPanel(s,i,at).find(r=>r.id==="technicals")!;
function withTechnical(){
  const a=load();
  const rows=RANGE_FUNDS.map((fund,i)=>({fund,bullish:i%2?16:0,neutral:1,bearish:i%2?0:16,
    short:0,intermediate:0,long:0,rsi:51.8}));
  return replaceTechnicals(a,etfiqTechnicals(rows,"2026-12-14",stamp,a.cutoff));
}
function absent(){
  const d=withTechnical();
  delete d.tltChartCurrency;
  d.signals=d.signals.filter(s=>!s.id.startsWith("firstrate-technical-")&&
    !s.id.startsWith("mh-session-regular-")&&!s.id.startsWith("prior-hour-regular-"));
  return d;
}

test("removing the regular comparison and the chart can only reveal verified ETFIQ direction",()=>{
  const s=absent(),old=JSON.stringify(s);
  for(const i of INSTRUMENTS){
    const technical=signal(s,i,entry);
    assert.equal(technical.rule,"etfiq-indicator-balance");
    assert.equal(technical.kind,"observed");
    assert.equal(technical.score,i==="MARKET"?0:i==="DIA"||i==="QQQ"?1:-1);
    assert.equal(technical.sources[0].id,"etfiq-technical-"+i);
    assert.equal(signal(s,i,"2026-12-16T14:30:00.000Z").score,null);
    assert.equal(signal(s,i,"2026-12-15T21:00:00.000Z").score,null);
  }
  assert.equal(JSON.stringify(s),old);
});

test("preserve all earlier choices and refuse a broken alternate primary",()=>{
  const a=load(),withRows=withTechnical();
  for(const i of INSTRUMENTS)assert.deepEqual(directionalPanel(a,i),directionalPanel(withRows,i));
  const chart=withRows.signals.find(s=>s.id==="prior-hour-regular-TLT")!;
  chart.metrics=[];
  assert.throws(()=>signal(withRows,"TLT"),/Check two full TLT/);
  delete withRows.tltChartCurrency;
  assert.equal(signal(withRows,"TLT").score,null);
  const outage=absent();
  const before=directionalPanel(outage,"QQQ").find(r=>r.id==="premarket");
  assert.notEqual(before?.rule,"etfiq-indicator-balance");
});

test("a partial or altered set never produces an indicator comparison",()=>{
  for(const edit of ["peer","metric","scope","clock","future","source","duplicate"]){
    const d=absent();
    const row=d.signals.find(s=>s.id==="etfiq-technical-DIA")!;
    if(edit==="peer")d.signals=d.signals.filter(s=>s!==row);
    if(edit==="source")row.source.url="https://wrong.invalid/";
    if(edit==="metric")row.metrics[0].value++;
    if(edit==="scope")row.directionalInstruments=["DIA"];
    if(edit==="clock")row.source.observedAt=entry;
    if(edit==="future")d.issuedAt="2026-12-15T21:00:00.000Z";
    if(edit==="duplicate")d.signals.push(structuredClone(row));
    assert.throws(()=>signal(d,"SPY"));
  }
});

test("technical expiry matches the original calendar including shortened sessions",()=>{
  for(const d of exchangeSessions("2026-01-02","2027-12-30"))
    assert.equal(technicalExpiry(d),regularChartExpiry(d));
});
