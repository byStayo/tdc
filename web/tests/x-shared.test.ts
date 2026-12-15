import assert from "node:assert/strict";
import test from "node:test";
import { scoreAddition } from "../lib/consensus/prelaunch-addition.ts";
import { dailyShares, sourceDates, method, type Day } from "../lib/consensus/x-shared-study.ts";
import type { TrainingRow } from "../lib/consensus/learning.ts";

function day(date: string): Day {
  return [date, [11,11,10,10,10], [10,10,10,10,10], [150,150,120,120,120],11,11,2,true];
}

test("each post contributes once across the five measured funds", () => {
  const result = dailyShares(day("2024-01-01"));
  assert.deepEqual(result[0], [Math.log(11/52), Math.log(.2), Math.log(52), 2, Math.log(150/660)-Math.log(11/52)]);
  assert.ok(result[4][4] < 0);
  const single = day("2024-01-03");
  single[3] = single[1].map(n=>60*n);
  single[4] = 52;
  single[5] = 0;
  assert.deepEqual(dailyShares(single).map(r=>r[4]),[0,0,0,0,0]);
});

test("refuse incomplete or suppressed inputs before checking any outcome", () => {
  for (const mutate of [
    (r:Day)=>--r[2][3], (r:Day)=>++r[3][0], (r:Day)=>r[2].pop(),
    (r:Day)=>r[5]=0, (r:Day)=>r[6]=7, (r:Day)=>r[1][2]=NaN,
    (r:Day)=>{r[3][1]=0; r[3][0]=300;},
  ]) {
    const row = day("2024-01-02");
    mutate(row);
    assert.throws(()=>sourceDates([row]),/totals/);
  }
  assert.throws(()=>sourceDates([day("2024-01-04"),day("2024-01-04")]),/Repeated/);
});

test("Monday uses Sunday's counts and Friday's prior open and close", () => {
  const result = sourceDates([day("2024-01-05"),day("2024-01-07")]);
  assert.equal(result.length,1);
  const {features,...dates} = result[0];
  assert.deepEqual(dates,{target:"2024-01-08", previous:"2024-01-05", observed:"2024-01-07"});
  assert.equal(features.length,5);
});

test("exclude missing cashtag search, shortened days and the trading day directly after each", () => {
  const absent = day("2024-01-07");
  absent[7]=false;
  assert.deepEqual(sourceDates([absent,day("2024-07-02"),day("2024-07-04")]),[]);
});

test("no shorter fit, shuffled outcomes, or post-launch data", () => {
  const design = {method,plan:"test",control:"raw",train:330,testStart:430,width:6} as const;
  const rows: TrainingRow[] = Array.from({length:530},(_,i)=>{
    const t = new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10);
    return {id:"SPY:"+t, issuedAt:t+"T14:30:00.000Z",labelKnownAt:t+"T21:00:00.000Z", engineVersion:method,
      up:i%2?1:0,features:[i%3-1,i%4,i%5,i%6,i%7,i%8]};
  });
  assert.throws(()=>scoreAddition("SPY",rows.slice(1),design),/Invalid history/);
  assert.throws(()=>scoreAddition("SPY",rows.toReversed(),design),/Invalid history/);
  rows[529].labelKnownAt="2026-11-03T06:28:30.460Z";
  assert.throws(()=>scoreAddition("SPY",rows,design),/Invalid history/);
});
