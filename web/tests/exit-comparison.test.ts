import assert from "node:assert/strict";
import test from "node:test";
import {compareExit,exitCounts,type ExitWindow} from "../lib/consensus/exit-comparison.ts";
import {renderExitCheck} from "../lib/consensus/private-exit-review.ts";

const days=["2026-11-24","2026-11-25","2026-11-27","2026-11-30","2026-12-01"];
const first=days[0],last=days[4],prev=days[3];
const bars=(close=101)=>days.map(session=>({session,open:100,close:session===last?close:100}));
const tape=(close=101)=>({raw:bars(close),splits:bars(close)});
const auction=(price=101,prior=100)=>[{session:last,price},{session:prev,price:prior}];

test("the close before the ex date changes the adjusted direction even when both exit prices match",()=>{
  const t=tape(99.1),cash=[{session:last,amount:1}];
  const x=compareExit(days,"weekly",t,t,cash,auction(99.1,125));
  assert.equal(x.change,true);
  assert.ok(x.exactExit&&x.short&&x.cash&&x.basis&&x.within);
  assert.equal(compareExit(days,"weekly",t,t,cash,auction(99.1)).change,false);
  assert.throws(()=>compareExit(days,"weekly",t,t,cash,auction(99.1).slice(0,1)),/listing/);
  assert.deepEqual(t,tape(99.1));
});
test("entering on the ex date earns no distribution",()=>{
  const t=tape(99.9),x=compareExit([last],"daily",t,t,[{session:last,amount:1}],[{session:last,price:99.8}]);
  assert.equal(x.cash,false);
  assert.equal(x.change,false);
  assert.equal(x.within,true);
});
test("a small closing difference can flip the sign, and a share conflict remains visible",()=>{
  const native=tape(100.01);
  native.splits[2].open=110;
  const x=compareExit(days,"weekly",native,tape(100.01),[],auction(99.99));
  assert.ok(!x.basis&&!x.exactExit&&x.within&&x.change&&x.exactEntry);
  assert.equal(x.maxHundredthsBp,200);
  const y=compareExit(days,"weekly",tape(),tape(102),[],auction());
  assert.ok(!y.within&&!y.change);
});
test("missing, duplicated, off-calendar and invalid values fail closed",()=>{
  const t=tape(),bad=tape();bad.raw.splice(2,1);
  assert.throws(()=>compareExit(days,"weekly",t,bad,[],auction()),/original/);
  bad.splits.push(bad.splits[0]);
  assert.throws(()=>compareExit(days,"weekly",t,{...bad,raw:t.raw},[],auction()),/original/);
  assert.throws(()=>compareExit(days,"weekly",t,t,[],auction(NaN)),/listing/);
  assert.throws(()=>compareExit(days,"weekly",t,t,[],[...auction(),...auction()]),/listing/);
  assert.throws(()=>compareExit(days.map(day=>day===days[2]?"2026-11-26":day),"weekly",t,t,[],auction()),/holding/);
  assert.throws(()=>compareExit(days,"monthly",t,t,[],auction()),/holding/);
});
test("repeat issues share one trading window and no prices or labels enter the comparison",()=>{
  const t=tape(),row:ExitWindow={fund:"TLT",entry:first,exit:last,horizon:"weekly",editions:10,
    ...compareExit(days,"weekly",t,t,[],auction(100.9789))};
  assert.deepEqual(exitCounts([row]),{windows:1,forecasts:10,short:10,cash:0,conflictedBasis:0,
    matchedOpens:10,matchedCloses:0,within:10,changed:0});
  const html=renderExitCheck([row]);
  assert.doesNotMatch(html,/100\.9789|returnPct|bearish|bullish/);
  assert.match(html,/11\/24 – 12\/01/);
  assert.equal(renderExitCheck(null),"");
  assert.doesNotMatch(renderExitCheck("review"),/forecasts/);
});
