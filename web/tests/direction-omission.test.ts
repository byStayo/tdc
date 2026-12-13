import assert from "node:assert/strict";
import test from "node:test";
import {omissionReplay} from "../lib/consensus/direction-omission.ts";
import {renderOmission} from "../lib/consensus/private-study-board.ts";
import {FAMILIES} from "../lib/consensus/registry.ts";
import type {Family} from "../lib/consensus/types.ts";

const panel=(points:Partial<Record<Family,number>>)=>
  new Map(FAMILIES.map(({id})=>[id,points[id]??null]));
const conflict=panel({rates:1,fx:-1});
const day="2026-11-19";
test("a family is removed from the same rows and each date has equal influence",()=>{
  const r=omissionReplay();
  r.observe(day,"SPY",conflict,1);
  r.observe(day,"QQQ",conflict,1);
  r.observe(day,"IWM",conflict,1);
  r.observe("2026-11-20","TLT",conflict,0);
  const report=r.report();
  assert.equal(report.eligibleSessions,2);
  assert.equal(report.eligibleFundSessions,4);
  assert.equal(report.rows.length,15);
  assert.deepEqual(report.rows.find(r=>r.family==="rates"),{family:"rates",sessions:2,pairs:4,
    withFamily:1,withoutFamily:2,reduction:1,lower:1,higher:1,equal:0});
  assert.deepEqual(report.rows.find(r=>r.family==="social"),{family:"social",sessions:0,pairs:0,
    withFamily:null,withoutFamily:null,reduction:null,lower:0,higher:0,equal:0});
  const html=renderOmission(report);
  assert.match(html,/4 ETF outcomes across 2 trading dates/);
  assert.match(html,/\+1.0000/);
  assert.match(html,/Current sample only/);
  assert.doesNotMatch(JSON.stringify(report)+html,/2026-|SPY|QQQ|TLT|IWM|private-labels|labelCommitment/);
});
test("a neutral reading has weight, an absent reading has none, a lone reading has no comparison",()=>{
  const r=omissionReplay();
  r.observe(day,"SPY",panel({rates:0,fx:1}),1);
  r.observe(day,"QQQ",panel({rates:-1}),0);
  r.observe(day,"TLT",panel({}),0);
  r.observe(day,"IWM",panel({rates:0,fx:1}),0);
  const rows=r.report().rows;
  assert.deepEqual(rows.find(r=>r.family==="rates"),{family:"rates",sessions:1,pairs:2,lower:1,higher:0,
    equal:0,withoutFamily:2,withFamily:1.25,reduction:.75});
  assert.equal(rows.find(r=>r.family==="fx")?.reduction,-.25);
  assert.equal(rows.find(r=>r.family==="news")?.sessions,0);
  const flat=omissionReplay();
  flat.observe(day,"IWM",panel({rates:-1,fx:-1}),1);
  assert.equal(flat.report().rows.find(r=>r.family==="rates")?.equal,1);
});
test("duplicate, social, malformed and non-ETF comparisons fail before tallying",()=>{
  const r=omissionReplay();
  assert.throws(()=>r.observe(day,"MARKET",conflict,0));
  assert.throws(()=>r.observe(day,"DIA",panel({social:-1}),0));
  assert.throws(()=>r.observe(day,"DIA",panel({rates:NaN}),0));
  assert.throws(()=>r.observe(day,"DIA",new Map(),0));
  r.observe(day,"DIA",conflict,0);
  assert.throws(()=>r.observe(day,"DIA",conflict,1));
  assert.equal(r.report().eligibleFundSessions,1);
});
