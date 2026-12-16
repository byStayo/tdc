import test from "node:test";
import assert from "node:assert/strict";
import {iexClock,iexHash,iexRequest,parseIex} from "../lib/consensus/iex-hours.ts";
import {eligibleVenue,captureIex} from "../lib/consensus/iex-source.ts";
import {lower,scoreIex} from "../lib/consensus/iex-study.ts";
import {renderIex} from "../lib/consensus/private-iex.ts";

const day="2026-12-14", asOf="2026-12-15T12:00:00.000Z";
const packet=(exclude=-1)=>{
  const rows=iexClock(day).times.filter((t,i)=>i!==exclude).map(timestamp=>JSON.stringify({symbol:"SPY",symbol_id:8022,
    timestamp,open:102,high:103,low:99,close:101,trade_count:10,volume:500,is_gap:false,gap_fill_method:0,vwap:100}));
  const text=rows.join("\n");
  return {source:iexRequest("SPY",day).source,text,sha256:iexHash(text),status:200,receivedAt:asOf,headers:{
    "x-row-count":String(rows.length),"x-bars-remaining":"2000","x-bars-charged":"100","x-bars-paid-remaining":"0",
    "x-session":"exchange America/New_York 00:00","x-data-through":"2026-12-14T20:59:59Z","x-feed":"iex",
    date:new Date(asOf).toUTCString(),"x-hours":"regular","content-type":"application/x-ndjson"}};
};
test("closing bucket uses scheduled market hours and observes DST and half days",()=>{
  assert.equal(iexClock("2024-06-03").times.at(-1),"2024-06-03T19:00:00Z");
  assert.equal(iexClock("2024-11-29").times.at(-1),"2024-11-29T17:00:00Z");
  assert.equal(iexClock("2024-07-03").times.length,4);
  assert.equal(iexRequest("SPY","history").dates.length,236);
  assert.throws(()=>iexRequest("SPY","2026-12-13"));
  assert.equal(parseIex(packet(),"SPY",day,asOf).sessions[0].value,Math.log(1.01));
});
test("record earlier gaps and abstain on an absent, invalid or filled closing hour",()=>{
  const early=parseIex(packet(1),"SPY",day,asOf).sessions[0];
  assert.deepEqual([early.missing,early.value],[1,Math.log(1.01)]);
  assert.equal(parseIex(packet(6),"SPY",day,asOf).sessions[0].value,null);
  for(const patch of [{vwap:130},{volume:0},{trade_count:0},{is_gap:true},{gap_fill_method:2}]){
    const p=packet(),a=p.text.split("\n");
    a[6]=JSON.stringify({...JSON.parse(a[6]),...patch});p.text=a.join("\n");p.sha256=iexHash(p.text);
    assert.equal(parseIex(p,"SPY",day,asOf).sessions[0].value,null);
  }
});
test("mixed accounts, wrong venue, partial pages, changed dates and invalid originals fail closed",()=>{
  for(const change of [{"x-feed":"consolidated"},{"x-bars-paid-remaining":"1"},{"x-next-cursor":"a"},
    {"x-row-count":"8"},{"x-hours":"extended"},{"x-bars-charged":"200"},{"x-data-through":"2026-12-14T19:59:59Z"}]){
    const p=packet();
    Object.assign(p.headers,change);
    assert.throws(()=>parseIex(p,"SPY",day,asOf));
  }
  assert.throws(()=>parseIex(packet(),"QQQ",day,asOf));
  assert.throws(()=>parseIex(packet(),"SPY",day,"2026-12-15T11:00:00.000Z"));
  const p=packet();
  assert.throws(()=>parseIex({...p,text:p.text+" "},"SPY",day,asOf));
  p.text=p.text.replace("T20:00","T19:00");p.sha256=iexHash(p.text);
  assert.throws(()=>parseIex(p,"SPY",day,asOf));
});
test("the free catalogue requires the correct fund, venue and completed session before collection",()=>{
  const row={timeframe:"1s",feed:"iex",venue:"IEX",last:"2026-12-14T20:59:59Z",updated:"2026-12-15T03:17:01Z"};
  const source={ticker:"DIA",dataset:"stocks/us",bars:{timeframes:[row]}};
  assert.ok(eligibleVenue(source,"DIA",day,asOf));
  assert.ok(!eligibleVenue(source,"SPY",day,asOf));
  assert.ok(!eligibleVenue(source,"DIA","2026-12-15",asOf));
  assert.ok(!eligibleVenue(source,"DIA",day,"2026-12-14T21:02:00.000Z"));
  assert.ok(!eligibleVenue({...source,bars:{timeframes:[{...row,feed:"consolidated"}]}},"DIA",day,asOf));
});
test("offline mode makes no network requests for missing packets",async()=>{
  const result=await captureIex("/does-not-exist-iex-test",day,{live:false,fetcher:async()=>{throw Error("unexpected access")}});
  assert.equal(result.status,"incomplete");
  assert.equal(result.charged,0);
  assert.equal(result.rows.length,5);
});
test("compare the same dates and reject partial pooled predictions",()=>{
  const fill=(x:number)=>new Array(100).fill(x);
  const data={fund:"IWM",actual:fill(1),three:fill(.5),technical:fill(.6),coin:fill(.5),frequency:fill(.51),venue:fill(.7)};
  assert.equal(scoreIex([data]).passed,true);
  assert.equal(scoreIex([{...data,venue:data.three}]).passed,false);
  assert.throws(()=>scoreIex([{...data,actual:[0]}]));
  assert.throws(()=>lower(fill(NaN)));
  assert.equal(renderIex(null),"");
  assert.doesNotMatch(renderIex("review"),/forecasts out/);
});
