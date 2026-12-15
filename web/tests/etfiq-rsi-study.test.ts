import assert from "node:assert/strict";
import test from "node:test";
import {extendedResearchSession,extendedResearchSessions} from "../lib/consensus/extended-research-calendar.ts";
import {rsiCases,rsiEvidence,rsiDirection} from "../lib/consensus/etfiq-rsi-study.ts";

function data(){
  const values=Array(252).fill(50);
  const bars=extendedResearchSessions("2025-12-15","2026-11-02").map((day,i)=>
    ({...extendedResearchSession(day)!,open:100,close:i%2===0?101:99}));
  return {values,bars};
}
test("one prior reading, identical test dates, ties down, neutral excluded and no post-launch label",()=>{
  const {values,bars}=data();
  assert.deepEqual([44,45,45.01,54.99,55,56].map(rsiDirection),[-1,-1,0,0,1,1]);
  values[100]=55;
  values[101]=45;
  values[221]=35;
  values[222]=67;
  bars[221].close=100;
  const rows=rsiCases(values,bars);
  assert.equal(rows.length,222);
  assert.equal(rows[0].target,"2025-12-15");
  assert.equal(rows.at(-1)!.target,"2026-11-02");
  assert.equal(rows.at(-1)!.up,false);
  const summary=rsiEvidence(rows);
  assert.equal(summary.trainingRises,50);
  assert.equal(summary.decided,3);
  assert.equal(summary.correct,3);
  assert.equal(summary.higherCorrect,1);
  assert.equal(summary.lowerCorrect,2);
  assert.equal(summary.ties,1);
  assert.equal(summary.skipped,119);
  assert.equal(summary.fixedCorrect,2);
  assert.equal(summary.upCorrect,1);
  assert.equal(summary.researchPass,false);
});

test("the same baseline direction for every day cannot show lift, even with perfect accuracy",()=>{
  const {values,bars}=data();
  for(const b of bars)b.close=101;
  const r=rsiEvidence(rsiCases(values.fill(55),bars));
  assert.equal(r.correct,122);
  assert.equal(r.lowerBounds.fixed,0);
  assert.equal(r.lowerBounds.alwaysUp,0);
  assert.equal(r.researchPass,false);
  const neutral=rsiEvidence(rsiCases(values.fill(50),bars));
  assert.equal(neutral.skipped,122);
  assert.equal(neutral.lowerBounds.fixed,-1);
});

test("both controls must lose on the identical decided subset",()=>{
  const {values,bars}=data();
  for(const [i,b] of bars.entries())values[i]=b.close>b.open?90:12;
  const result=rsiEvidence(rsiCases(values,bars));
  assert.equal(result.correct,122);
  assert.ok(result.lowerBounds.fixed>0.4&&result.lowerBounds.alwaysUp>0.4);
  assert.equal(result.researchPass,true);
});

test("a missing, repeated, late or changed price observation never shifts the pairing",()=>{
  for(const k of ["absent","duplicate","clock","date","price","rsi","window"]){
    const {values,bars}=data();
    if(k==="absent")bars.splice(2,1);
    if(k==="duplicate")bars.push(bars[13]);
    if(k==="clock")bars[4].closeAt=bars[6].closeAt;
    if(k==="date")bars[6].session="2026-11-03";
    if(k==="price")bars[5].open=0;
    if(k==="rsi")values[0]=NaN;
    if(k==="window")values.pop();
    assert.throws(()=>rsiCases(values,bars),k);
  }
});
