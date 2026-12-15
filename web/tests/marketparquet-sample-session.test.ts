import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {ETF_CASH_SOURCES} from "../lib/consensus/corporate-adjustment.ts";
import {evaluateOutcome} from "../lib/consensus/evaluation.ts";
import {outcomeAvailability} from "../lib/consensus/outcome-availability.ts";
import {ETF_SYMBOLS,marketParquetEvidence,MARKETPARQUET_SOURCE,type MarketParquetDay} from "../lib/consensus/marketparquet.ts";
import {compareSampleDay,type SampleEvaluation,type FreeLedger,type Control} from "../lib/consensus/marketparquet-sample-session.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const day="2026-12-14", issuedAt=day+"T12:44:00.000Z", capturedAt=day+"T22:00:00.000Z", now=day+"T22:15:00.000Z";
const issue:Snapshot={schemaVersion:1,id:issuedAt.replace(/[:.]/g,"-"),issuedAt,cutoff:issuedAt,
  engineVersion:"consensus-rules-2.0.0",origin:"prospective",signals:[],catalysts:[],sourcesAttempted:0,collectionErrors:[]};
const cash=[{session:day,amount:1.4}];
const amount=Buffer.alloc(8);
amount.writeDoubleBE(1.4);
const actionsSha256=createHash("sha256").update(day).update(amount).digest("hex");

function setup(){
  const file:MarketParquetDay={session:day,sha256:"a".repeat(64),
    bars:Object.fromEntries(ETF_SYMBOLS.map(f=>[f,{open:100,close:100.01}])) as MarketParquetDay["bars"]};
  const sample:FreeLedger={schemaVersion:1,capturedAt,bars:[file],distributions:ETF_SYMBOLS.map(symbol=>({
    symbol,source:ETF_CASH_SOURCES[symbol],responseUrl:ETF_CASH_SOURCES[symbol],sha256:"b".repeat(64),
    actionsSha256,cash:structuredClone(cash),capturedAt}))};
  const controls=Object.fromEntries(ETF_SYMBOLS.map(f=>[f,{...file.bars[f],cash:structuredClone(cash)}])) as
    Record<typeof ETF_SYMBOLS[number],Control>;
  const prices=marketParquetEvidence([day],[file],{SPY:cash,QQQ:cash,IWM:cash,DIA:cash,TLT:cash});
  const outcomes=prices.map(p=>evaluateOutcome(issue,p,"daily",now)!);
  const evaluation:SampleEvaluation={schemaVersion:1,source:MARKETPARQUET_SOURCE,through:day,evaluatedAt:now,
    engineVersion:issue.engineVersion,trainingPerformed:false,availability:outcomeAvailability(outcomes,outcomes.map(()=>capturedAt)),
    outcomes,inputs:{mode:"sample",sameRunSessions:[day],files:[{session:day,sha256:file.sha256}],
      issuers:sample.distributions.map(({symbol,sha256})=>({symbol,sha256}))}};
  const check=()=>compareSampleDay(day,issue,sample,evaluation,controls,now);
  return {file,sample,controls,evaluation,check};
}

test("five private sample labels, no ex-date credit, published price or vote",()=>{
  const {check,evaluation}=setup();
  const r=check();
  assert.equal(r.matched,5);
  assert.equal(r.settlements+r.modelVotes,0);
  assert.equal(r.scope,"private_sample_only");
  assert.ok(r.funds.every(x=>x.exDate&&x.openExact&&x.closeExact&&x.sameDirection));
  assert.ok(evaluation.outcomes.every(o=>Math.abs(o.returnPct-.01)<1e-9));
  assert.doesNotMatch(JSON.stringify(r),/100\.01|returnPct|"entry"|predictedScore/);
});

test("a direction reversal inside tolerance or a boundary outside tolerance fails independently",()=>{
  const t=setup();
  t.controls.QQQ.close=99.99;
  t.controls.IWM.open=99.95;
  t.controls.TLT.close=101;
  const r=t.check();
  assert.equal(r.matched,2);
  assert.equal(r.funds.find(f=>f.fund==="QQQ")?.sameDirection,false);
});

test("no cached substitute, missing fund, early availability, other issuer or changed private outcome",()=>{
  const paths:((t:ReturnType<typeof setup>)=>void)[]=[
    t=>{t.evaluation.inputs.sameRunSessions=[];},
    t=>{t.evaluation.inputs.files[0].sha256="c".repeat(64);},
    t=>{t.evaluation.availability.knownAt[0]=issuedAt;},
    t=>{t.evaluation.outcomes[0].exit+=1;},
    t=>{t.file.bars.SPY.open+=1;},
    t=>{t.sample.distributions[0].responseUrl="https://example.org/";},
    t=>{t.sample.distributions[0].cash[0].amount=1;},
    t=>{t.sample.distributions[0].capturedAt=issuedAt;},
    t=>{t.sample.distributions.pop();},
    t=>{t.controls.DIA.cash[0].amount=2;},
    t=>{Object.assign(t.sample,{licensedCapture:{}});},
    t=>{Object.assign(t.evaluation.inputs,{mode:"licensed"});},
  ];
  for(const mutate of paths){
    const t=setup();mutate(t);assert.throws(t.check,String(mutate));
  }
});
