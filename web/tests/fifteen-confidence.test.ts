import test from "node:test";
import assert from "node:assert/strict";
import {reliabilityPath,confidenceMetrics,scoreConfidence} from "../lib/consensus/fifteen-confidence.ts";
import {extendedResearchSessions} from "../lib/consensus/extended-research-calendar.ts";
const dates=extendedResearchSessions("2025-03-05","2025-03-24");
const forecasts=dates.map(day=>({day,joint:1,calls:Array(15).fill(.25)}));
test("joint and single-input reliability see only earlier outcomes",()=>{
  const run=(i:number)=>reliabilityPath(forecasts,d=>Number(dates.indexOf(d)<i));
  const a=run(1),b=run(2);
  assert.deepEqual(a.forecasts.slice(0,2),b.forecasts.slice(0,2));
  assert.equal(a.forecasts[0].joint,.5);
  assert.equal(a.forecasts[1].joint,.75);
  assert.equal(a.forecasts[1].equal,.5);
  assert.equal(a.forecasts[2].joint,.5);
  assert.ok(a.forecasts[3].equal<.5);
  assert.notEqual(a.forecasts[2].joint,b.forecasts[2].joint);
  assert.ok(a.forecasts.every(d=>d.joint>=.5&&d.joint<=1&&d.calls.every(p=>p>=.25&&p<=.5)));
  assert.deepEqual(a,run(1));
});
test("exact neutrality abstains on direction but keeps its full score",()=>{
  const v=confidenceMetrics([.5,.5,.25,.75],[1,0,0,1]);
  assert.deepEqual([v.calls,v.abstentions,v.hits],[2,2,2]);
  assert.equal(v.brier,(.5+.125)/4);
  assert.equal(v.brier,.25+v.confidence-v.alignment);
  assert.throws(()=>confidenceMetrics([],[]));
  assert.throws(()=>confidenceMetrics([NaN],[1]));
  assert.throws(()=>confidenceMetrics([.6],[-1]));
});
test("reject absent labels, future leakage, price holidays and partial family vectors",()=>{
  const [a,b]=forecasts;
  assert.throws(()=>reliabilityPath([a,b],()=>NaN));
  for(const rows of [[a,a],[b,a],[{...a,day:"2025-07-04"}],[{...a,calls:Array(14).fill(.25)}],
    [{...a,calls:Array(15)}],[{...a,joint:Infinity}]]){
    assert.throws(()=>reliabilityPath(rows,()=>0));
  }
});
test("an incorrect vote count or a missing comparison invalidates the full run",()=>{
  const rows=forecasts.map(r=>({...r,up:1 as const,macro:.6,twelve:.55,prevalence:.48,equal:.25,votes:0}));
  for(const update of [{votes:1},{macro:NaN},{equal:.251},{prevalence:1.01}])
    assert.throws(()=>scoreConfidence([{...rows[0],...update},...rows.slice(1)]));
  const out=scoreConfidence(rows);
  assert.equal(out.summary.families.length,15);
  assert.ok(out.summary.methods.every(m=>m.comparisons.length===8&&!m.cleared));
});
