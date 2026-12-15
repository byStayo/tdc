import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {dailyPoint} from "../lib/consensus/daily-rule-features.ts";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {observationDigest} from "../lib/consensus/history.ts";
import {priorHourSignals} from "../lib/consensus/prior-hours.ts";
import {hoursFromChart} from "../lib/consensus/prior-hour-source.ts";
import {auctionId} from "../lib/consensus/tlt-currency.ts";
import {chartCurrency,validateChartCurrency} from "../lib/consensus/tlt-chart-currency.ts";
import {checkedChartMove} from "../lib/consensus/tlt-chart-currency-source.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const original:Snapshot = JSON.parse(readFileSync(new URL("../public/consensus/2026-12-14T13-27-52-107Z.json",import.meta.url),"utf8"));
const {cutoff,issuedAt}=original;
const dates=["2026-12-10","2026-12-11"];
const issuer={sha256:"b".repeat(64),capturedAt:"2026-12-12T04:30:00.000Z",cash:[{session:"2026-12-01",amount:0.22}]};
const fix=original.tltCurrencyEffect!.verifiedAt;
const bars=dates.flatMap((day,i)=>Array.from({length:26},(_,k)=>{
  const timestamp=Date.parse(day+"T14:30:00Z")+k*900000;
  const date=(i?"Fri ":"Thu ")+new Date(timestamp-18_000_000).toISOString().slice(11,16);
  return {timestamp,date,session:"regular",open:100,close:i?100.31:100,high:101,low:99,adjusted:true,volume:35};
}));
function doc(data=bars){
  const body=Buffer.from(JSON.stringify(data));
  return {path:"stocks/chart?ticker=TLT&timeframe=5D",retrievedAt:cutoff,sha256:createHash("sha256").update(body).digest("hex"),base64:body.toString("base64")};
}
const chart=doc();
const signals=[...original.signals.filter(s=>s.id!==auctionId&&!s.id.startsWith("prior-hour-")),
  ...priorHourSignals([hoursFromChart(chart,"TLT",cutoff)],cutoff)];
const base:Snapshot={...original,signals};
delete base.tltCurrencyEffect;
const conversion=chartCurrency(base,checkedChartMove(chart,issuer,base,fix),fix,issuer);
const snapshot={...base,tltChartCurrency:conversion};

test("use two full split-basis sessions, issuer and ECB evidence without admitting a currency vote",()=>{
  assert.equal(conversion.dollarDirection,1);
  assert.equal(conversion.advances,7);
  assert.equal(conversion.declines,0);
  assert.equal(conversion.helped,7);
  validateChartCurrency(snapshot);
  const fx=(s:Snapshot)=>directionalPanel(s,"TLT").find(r=>r.id==="fx")!;
  assert.equal(fx(base).kind,"pending");
  assert.equal(fx(snapshot).rule,"tlt-chart-currency");
  assert.equal(fx(snapshot).kind,"observed");
  assert.equal(fx(snapshot).sources.length,9);
  assert.notEqual(observationDigest(base),observationDigest(snapshot));
  assert.equal(dailyPoint(snapshot,"bond-currency","TLT","2026-12-14"),null);
  assert.deepEqual(snapshot.forecasts,original.forecasts);
});

test("a flat dollar reading can become a gain after conversion without authorizing an auction trial",()=>{
  const other=doc(bars.map(b=>b.date.startsWith("Fri")?{...b,close:99.999}:b));
  const copy={...base,signals:[...signals.filter(s=>!s.id.startsWith("prior-hour-")),
    ...priorHourSignals([hoursFromChart(other,"TLT",cutoff)],cutoff)]};
  const checked=chartCurrency(copy,checkedChartMove(other,issuer,copy,fix),fix,issuer);
  assert.equal(checked.dollarDirection,0);
  assert(checked.advances>0);
  const edition={...copy,tltChartCurrency:checked};
  assert.equal(directionalPanel(edition,"TLT").find(r=>r.id==="fx")?.score,1);
  assert.equal(dailyPoint(edition,"bond-currency","TLT","2026-12-14"),null);
});

test("a missing quarter, distribution, failed identity, invalid share basis or stale issuer withholds this comparison",()=>{
  for (const data of [bars.slice(1),bars.slice(0,-1),bars.map((b,i)=>i===4?{...b,adjusted:false}:b)])
    assert.throws(()=>checkedChartMove(doc(data),issuer,base,fix));
  for (const cash of [[],[{session:dates[1],amount:0.1}], [...issuer.cash,{session:dates[1],amount:0.1}]])
    assert.throws(()=>checkedChartMove(chart,{...issuer,cash},base,fix));
  assert.throws(()=>checkedChartMove({...chart,base64:"YQ=="},issuer,base,fix));
  assert.throws(()=>checkedChartMove(chart,{...issuer,capturedAt:dates[1]+"T20:59:00.000Z"},base,fix));
  assert.throws(()=>checkedChartMove(chart,{...issuer,capturedAt:issuedAt},base,fix));
});

test("do not mix an auction, stale currency release, changed chart, expired session or different cross with the chart method",()=>{
  for (const edit of [{helped:0},{through:dates[0]},{from:dates[1]},{dollarDirection:1.23},{chartHash:"a".repeat(64)},
    {advances:8},{sourcePrice:100},{archiveHash:"a".repeat(64)},{issuerAt:cutoff.slice(0,10)+"T16:00:00.000Z"}])
    assert.throws(()=>validateChartCurrency({...snapshot,tltChartCurrency:{...conversion,...edit} as typeof conversion}));
  assert.throws(()=>validateChartCurrency({...snapshot,tltCurrencyEffect:original.tltCurrencyEffect}));
  assert.throws(()=>validateChartCurrency({...snapshot,signals:[...signals,original.signals.find(s=>s.id===auctionId)!]}));
  assert.throws(()=>validateChartCurrency({...snapshot,signals:signals.filter(s=>s.id!=="fx-CHF")}));
  assert.throws(()=>validateChartCurrency({...snapshot,issuedAt:"2026-12-14T14:30:00.000Z"}));
  assert.throws(()=>validateChartCurrency({...snapshot,tltChartCurrency:{...conversion,verifiedAt:dates[1]+"T14:59:59.999Z"}}));
});

test("the owner replay keeps only the chart comparison proven immediately before the exact full opening",async()=>{
  const {openingPanel,openingPanelVersion}=await import("../lib/consensus/opening-panel.ts");
  const {chartId}=await import("../lib/consensus/tlt-chart-currency.ts");
  const {effectiveStatus}=await import("../lib/consensus/engines/v2.ts");
  const originalOpen="2026-12-14T14:30:00.000Z";
  const futureOpen="2026-12-21T14:30:00.000Z";
  assert.equal(openingPanelVersion("2026-12-15"),"daily-evidence-balance-v20");
  assert.equal(openingPanelVersion("2026-12-16"),"daily-evidence-opening-v21");
  assert.deepEqual(openingPanel(snapshot,"TLT",originalOpen),directionalPanel(snapshot,"TLT",originalOpen));
  // Move only the synthetic week and its supporting dates. Leave every stored archive untouched.
  const s:Snapshot=JSON.parse(JSON.stringify(snapshot).replace(/2026-12-1[0-4]/g,d=>
    new Date(Date.parse(d)+7*86400_000).toISOString().slice(0,10)));
  const chart=s.signals.find(i=>i.id===chartId)!;
  const old=directionalPanel(s,"TLT",futureOpen);
  const fx=directionalPanel(s,"TLT").find(r=>r.id==="fx")!;
  const closing=(edition:Snapshot,entry=futureOpen)=>openingPanel(edition,"TLT",entry).find(r=>r.id==="fx")!;
  assert.equal(fx.rule,"tlt-chart-currency");
  assert.equal(old.find(r=>r.id==="fx")?.score,null);
  assert.equal(effectiveStatus(chart,futureOpen),"stale");
  assert.equal(effectiveStatus(chart,"2026-12-21T14:29:59.999Z"),"stale");
  assert.equal(effectiveStatus(chart,"2026-12-21T14:29:59.998Z"),"available");
  const baseline=structuredClone(s);
  assert.deepEqual(openingPanel(s,"TLT",futureOpen),old.map(r=>r.id==="fx"?fx:r));
  assert.deepEqual(s,baseline);
  assert.equal(dailyPoint(s,"bond-currency","TLT","2026-12-21"),null);
  for(const other of ["SPY","QQQ","IWM","DIA","MARKET"] as const)
    assert.deepEqual(openingPanel(s,other,futureOpen),directionalPanel(s,other,futureOpen));
  assert.equal(closing(s,"2026-12-21T14:30:00.001Z").score,null);
  for(const id of [chartId,"fx-CHF"]){
    const copy=structuredClone(s);
    const source=copy.signals.find(a=>a.id===id)!;
    source.staleAfterDays=(Date.parse(futureOpen)-Date.parse(source.source.observedAt!)-2)/86_400_000;
    assert.equal(closing(copy).score,null);
  }
  assert.throws(()=>closing({...s,tltChartCurrency:{...s.tltChartCurrency!,verifiedAt:futureOpen}}));
  assert.throws(()=>closing({...s,signals:s.signals.filter(r=>r.id!=="fx-GBP")}));
});
