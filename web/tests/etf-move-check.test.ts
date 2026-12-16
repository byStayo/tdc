import assert from "node:assert/strict";
import test from "node:test";
import {exchangeSessions} from "../lib/consensus/exchange-calendar.ts";
import {moveCheck,moveSignal,validateMoves,type OptionDay} from "../lib/consensus/etf-move-check.ts";
import {optionProfile} from "../lib/consensus/option-profile.ts";
import {regularChartSignal} from "../lib/consensus/regular-chart.ts";
import {checkReferenceRights,referenceForPublisher} from "../lib/consensus/cboe-website-access.ts";
import {collectVxCurve,validateVxCurve} from "../lib/consensus/vx-curve.ts";
import {collectMarketHistoryVolatility,validateMarketHistoryVolatility} from "../lib/consensus/market-history-volatility.ts";

const day="2026-12-11", at="2026-12-13T06:00:00.000Z";
const dates=exchangeSessions("2026-09-01",day).slice(-61);
const opt=(date:string,atmIv=.1587):OptionDay=>{
  const bound=(n:number)=>Number((atmIv*Math.sqrt(n/252)).toFixed(4));
  return {date,atmIv,expectedMove1s1d:bound(1),expectedMove1s5d:bound(5),expectedMove1s20d:bound(20),
    expectedMove1d:2*bound(1)};
};
const sample=()=>({options:dates.map(d=>opt(d)),bars:dates.slice(-21).map(session=>({session,open:100,close:100}))});

test("use the previous band on the next close, include equality and distinguish the median from extremes",()=>{
  const {options,bars}=sample();
  bars[1].close=101; // on one sigma
  bars[2].close=103.02; // exactly two sigma
  bars[3].close=100;
  options[43]=opt(dates[43],.8);
  const {series,fifth}=moveCheck(options,bars,[],day);
  assert.equal(fifth,3);
  assert.deepEqual(series.slice(0,4).map(v=>v.value),[0,1,2,0]);
  assert.deepEqual(series.map(v=>v.date),dates.slice(-20));
  options[60]=opt(day,.95);
  assert.deepEqual(moveCheck(options,bars,[],day),{series,fifth:5});
  options[60]=opt(day,.06);
  assert.deepEqual(moveCheck(options,bars,[],day),{series,fifth:1});
});

test("move bands follow the verified dividend adjustment, including the first and last closes",()=>{
  const {options,bars}=sample();
  bars[20].close=96;
  const cash=[{session:bars[0].session,amount:4},{session:day,amount:4}];
  assert.equal(moveCheck(options,bars,[],day).series[19].value,2);
  assert.ok(moveCheck(options,bars,cash,day).series.every(v=>v.value===0));
  assert.throws(()=>moveCheck(options,bars,[...cash,cash[1]],day));
  assert.throws(()=>moveCheck(options,bars,[{session:day,amount:101}],day));
});

test("four decimal checks at all three horizons and a complete, correctly aligned trading calendar are mandatory",()=>{
  const {options,bars}=sample();
  for(const field of ["expectedMove1s1d","expectedMove1s5d","expectedMove1s20d","atmIv"] as const) {
    const changed=structuredClone(options);
    changed[5][field]+=.001;
    assert.throws(()=>moveCheck(changed,bars,[],day));
  }
  for(const wrong of [options.slice(1),options.toReversed(),options.with(60,opt(dates[59])),
      options.with(40,{...options[40],expectedMove1d:0})])
    assert.throws(()=>moveCheck(wrong,bars,[],day));
  assert.throws(()=>moveCheck(options,bars.slice(1),[],day));
  assert.throws(()=>moveCheck(options,bars.with(1,bars[0]),[],day));
});

test("disclose only counts and categories for the matching fund and never introduce a score",()=>{
  const {options,bars}=sample(),{series,fifth}=moveCheck(options,bars,[],day);
  const profile=optionProfile("SPY",{turnover:3,term:3,skew:2},{session:day,retrievedAt:at,sha256:"2".repeat(64)});
  const chart=regularChartSignal("SPY",day,[1,1,2,1,1,3],at,"3".repeat(64),at);
  const row=moveSignal("SPY",profile,chart,series,fifth,at,at);
  const all=[profile,chart,row];
  validateMoves(all,at);
  assert.ok(Object.values(row.scores).every(s=>s===null));
  assert.equal(row.directionalInstruments?.length,0);
  assert.deepEqual(row.metrics.map(m=>m.value),[3,20,0,0]);
  assert.throws(()=>moveSignal("QQQ",profile,chart,series,fifth,at,at));
  assert.throws(()=>moveSignal("SPY",profile,chart,series,fifth,"2026-12-14T12:00:00.000Z",at));
  const withClose={...series[5],close:101};
  const mutations=[
    {...row,metrics:row.metrics.slice(1)}, {...row,series:series.toReversed()}, {...row,summary:"Different"},
    {...row,scores:{...row.scores,daily:.5}}, {...row,series:series.with(1,{...series[1],value:4})},
    {...row,series:series.with(5,withClose)},
  ];
  for(const changed of mutations)assert.throws(()=>validateMoves([profile,chart,changed],at));
  assert.throws(()=>validateMoves([profile,row],at));
  assert.throws(()=>validateMoves([...all,row],at));
  assert.throws(()=>validateMoves(all,"2026-12-15T11:00:00.000Z"));
});

test("unlicensed exchange validation cannot read the network or revive a previous index on a new release",async()=>{
  let requests=0;
  const fake=async()=>{requests++;return new Response("unused")};
  const indices=await collectMarketHistoryVolatility(referenceForPublisher("index-history",fake));
  const curve=await collectVxCurve(referenceForPublisher("settlements",fake),undefined,undefined,()=>at);
  assert.equal(requests,0);
  assert.equal(indices.length,6);
  indices.forEach(validateMarketHistoryVolatility);
  validateVxCurve(curve,at);
  const all=[...indices,curve];
  checkReferenceRights(all,at);
  for(const s of all) {
    assert.equal(s.status,"unavailable");
    assert.throws(()=>checkReferenceRights([{...s,status:"available"}],at),/not cleared/);
  }
});
