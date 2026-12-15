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

test("a verified ex-date needs the prior full day from this sample, independently checked on both sides",()=>{
  const prior="2026-12-11";
  function withPrior(){
    const t=setup();
    const file=structuredClone(t.file);
    file.session=prior;
    file.sha256="9".repeat(64);
    for(const symbol of ETF_SYMBOLS){
      file.bars[symbol]={open:99,close:100};
      t.controls[symbol].prior={session:prior,open:99,close:100};
    }
    t.sample.bars.unshift(file);
    t.evaluation.inputs.sameRunSessions.unshift(prior);
    t.evaluation.inputs.files.unshift({session:prior,sha256:file.sha256});
    return {...t,prior:file};
  }
  const original=setup().check();
  assert.equal(original.matched,5);
  assert.equal(original.boundariesVerified,0);
  assert.equal(original.boundariesDue,5);
  const t=withPrior();
  const matched=t.check();
  assert.equal(matched.boundariesVerified,5);
  assert.ok(matched.funds.every(row=>row.boundary==="verified"));
  assert.equal(matched.modelVotes+matched.settlements,0);
  t.controls.DIA.prior!.open=98;
  t.controls.TLT.prior!.close=99.50;
  delete t.controls.IWM.prior;
  const partial=t.check();
  assert.equal(partial.matched,5);
  assert.equal(partial.boundariesVerified,2);
  assert.equal(partial.funds.find(r=>r.fund==="IWM")?.boundary,"prior-session-missing");
  assert.equal(partial.funds.find(r=>r.fund==="DIA")?.boundary,"unresolved");
  // Six cents still passes the daily tolerance. It is more than half a
  // ten-cent payout and would mask a pre-adjusted previous close.
  const small=withPrior();
  const event=small.sample.distributions.find(d=>d.symbol==="DIA")!;
  event.cash[0].amount=small.controls.DIA.cash[0].amount=0.1;
  const bytes=Buffer.alloc(8);
  bytes.writeDoubleBE(0.1);
  event.actionsSha256=createHash("sha256").update(day).update(bytes).digest("hex");
  small.controls.DIA.prior!.close=99.94;
  assert.equal(small.check().boundariesVerified,4);
  small.controls.DIA.prior!.close=99.96;
  assert.equal(small.check().boundariesVerified,5);
  const old=withPrior();
  old.evaluation.inputs.sameRunSessions.shift();
  assert.equal(old.check().boundariesVerified,0);
  const wrong=withPrior();
  wrong.prior.sha256="c".repeat(64);
  assert.throws(wrong.check,/prior/i);
  const wrongDay=withPrior();
  wrongDay.controls.QQQ.prior!.session="2026-12-10";
  assert.throws(wrongDay.check,/prior/i);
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
