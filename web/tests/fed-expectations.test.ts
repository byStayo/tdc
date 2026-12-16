import assert from "node:assert/strict";
import test from "node:test";
import {fedObservation,policyPair,researchDays,type FedCase} from "../lib/consensus/fed-expectations-research.ts";
import {fedBound,fedFeatures,fedFolds,scoreFed} from "../lib/consensus/fed-expectations-study.ts";

const day="2025-11-26",contract="KXFED-26JAN";
const raw=[day,contract,"17.25",...Array.from({length:28},(_,i)=>i===12?"40":i===13?"60":"NA")];
const moments=[day,contract,day,"17.25","3.275","3","3","NA","NA","0"];
const reading=fedObservation(raw,moments);
test("wide pivot, fractional volume and +0.125 midpoint reproduce the reported mean without terminal fields",()=>{
  assert.equal(reading.contract,contract);
  assert.equal(reading.month,"2026-01");
  assert.equal(reading.volume,17.25);
  assert.equal(reading.mean,3.275);
  assert.deepEqual(fedObservation(raw,moments.with(2,"2099-12-31")),reading);
  const negative=[day,contract,"17.25",...Array.from({length:28},(_,i)=>i===27?"100":"NA")];
  assert.equal(fedObservation(negative,moments.with(4,"-0.125")).mean,-.125);
});
test("incomplete distributions and date, name, volume and mean disagreements fail closed",()=>{
  for(const invoice of [raw.with(0,"2025-02-30"),raw.with(1,"KXFED-26ABC"),raw.with(2,""),
    raw.with(15,"41"),raw.with(16,"-9"),raw.with(3,""),raw.with(3,"NaN"),raw.slice(0,-1)])
    assert.throws(()=>fedObservation(invoice,moments));
  for(const row of [moments.with(0,"2025-11-25"),moments.with(1,"FED-26JAN"),moments.with(3,"17"),
    moments.with(4,"3.15"),moments.with(4,"NA")])assert.throws(()=>fedObservation(raw,row));
});
test("select an unambiguous later month on day one, never switch around missing or stale data",()=>{
  const month={...reading,contract:"KXFED-25DEC",month:"2025-12"};
  const next={...reading,contract:"KXFED-26MAR",month:"2026-03"};
  const target="2025-12-02",today={...reading,mean:reading.mean-.25};
  assert.deepEqual(policyPair(target,[month,next,reading],[today,next]),{contract,easing:25});
  assert.deepEqual(policyPair(target,[reading],[reading]),{contract,easing:0});
  assert.equal(policyPair(target,[month],[month]),null);
  assert.equal(policyPair(target,[reading,{...reading,contract:"FED-26JAN"}],[reading]),null);
  assert.equal(policyPair(target,[reading,next],[next]),null);
  assert.equal(policyPair(target,[{...reading,volume:0},next],[today,next]),null);
  assert.equal(policyPair(target,[reading,next],[{...today,volume:0},next]),null);
});
test("all controls end two exchange sessions before the target including around closures",()=>{
  const i=researchDays.indexOf("2024-07-08");
  const row:FedCase={i,target:"2024-07-08",earlier:"2024-07-02",later:"2024-07-03",contract,yieldChange:-3,easing:2};
  const bars=Array.from({length:i+1},(_,j)=>({open:100,close:j%2?101:99}));
  const values=fedFeatures(bars,row);
  assert.equal(values[0],.5);
  assert(Math.abs(values[1]-1)<1e-12);
  assert.deepEqual(values.slice(2),[-3,3,2]);
  bars[i].close=10000;bars[i-1].open=25;bars[i-22].open=123;
  assert.deepEqual(fedFeatures(bars,row),values);
  bars[i-2].open=25;
  assert.notDeepEqual(fedFeatures(bars,row),values);
  assert.throws(()=>fedFeatures(bars,{...row,later:"2024-07-05"}));
});
test("33 groups of 20 new dates with a case omitted at each fit",()=>{
  const v=fedFolds();
  assert.equal(v.length,33);
  assert.deepEqual(v[0],{train:424,first:425,end:445});
  assert.deepEqual(v.at(-1),{train:1064,first:1065,end:1085});
  assert(v.every((t,i)=>t.first===t.train+1&&t.end===t.first+20&&(i===0||t.first===v[i-1].end)));
});
test("incomplete comparisons and zero improvement cannot pass",()=>{
  assert.throws(()=>fedBound([0]));
  const actual=Array.from({length:660},(_,i)=>i%2),fixed=actual.map(()=>.5);
  const predictions={actual,frequency:fixed,control:fixed,extended:fixed};
  assert.throws(()=>scoreFed([]));
  assert.throws(()=>scoreFed([{fund:"SPY",predictions:{...predictions,actual:actual.slice(1)}}]));
  const r=scoreFed([{fund:"QQQ",predictions}]);
  assert.equal(r.brier,.25);assert.equal(r.correct,330);assert.equal(r.passed,false);
  assert.deepEqual(r.comparisons.map(v=>v.lower),[0,0]);
});
