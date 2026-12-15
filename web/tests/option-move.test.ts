import {test} from "node:test";
import assert from "node:assert/strict";
import {exposureSign, optionMoveInputs, optionMoveHash} from "../lib/consensus/option-move-inputs.ts";
import {checkOptionInputs, scorePeriod, settleDirection} from "../lib/consensus/option-move-test.ts";

test("Do not turn a rounding difference into a call", () => {
  assert.deepEqual([-3,-2,-1,0,1,2,3].map(exposureSign),[-1,0,0,0,0,0,1]);
  for (const n of [NaN, Infinity, 2.01, -0.5]) assert.throws(()=>exposureSign(n));
});
test("One abstention contributes no gain on the original date, and a tied price counts as no rise",()=>{
  const calls = [
    settleDirection(3, 1,100,101), settleDirection(-3,0,100,100), settleDirection(2,-1,100,101),
  ];
  const r=scorePeriod(Array.from({length:13},()=>calls).flat(),true);
  assert.equal(r.calls,26); assert.equal(r.correct,26); assert.equal(r.ties,13); assert.equal(r.abstentions,13);
  assert.deepEqual(r.controls.map(x=>x.hits),[13,13,19.5]);
  assert.deepEqual(r.controls.map(x=>x.gain),[13/39,13/39,6.5/39]);
  assert.ok(r.controls.every(x=>x.lower!==null&&x.lower>0));
  assert.throws(()=>scorePeriod(calls,true));
  assert.throws(()=>settleDirection(1, 1,0,10));
  assert.throws(()=>settleDirection(1, 2,5,10));
});
test("A losing sign cannot be inverted, a flat comparator and a missing signal cannot pass",()=>{
  const all=(n:number)=>Array.from({length:39},()=>settleDirection(n,-1,5,6));
  for(const n of [-3,0,3])assert.equal(scorePeriod(all(n),true).pass,false);
  assert.ok(scorePeriod(all(-3),true).controls[0].gain<0);
  assert.equal(scorePeriod(all(0),true).controls[0].gain,0);
  assert.equal(scorePeriod(all(3),false).pass,null);
});
test("Only original dated inputs are eligible to pair with prices",()=>{
  const panel: Awaited<ReturnType<typeof optionMoveInputs>> = {method:"other",base:"x",inputs:[]};
  assert.throws(()=>checkOptionInputs(panel));
  assert.notEqual(optionMoveHash(panel),optionMoveHash({...panel,base:"changed"}));
});

import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {privateOptionMove, renderOptionMove} from "../lib/consensus/private-option-move.ts";
import {optionMoveDirectory} from "../lib/consensus/option-move-test.ts";

test("Omit missing comparisons, reject partial or changed files before rendering",async()=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-option-move-"));
  try {
    const dir=join(root,optionMoveDirectory);
    assert.equal(renderOptionMove(await privateOptionMove(root)),"");
    await mkdir(dir,{recursive:true,mode:0o700});
    assert.equal(await privateOptionMove(root),"review");
    await writeFile(join(dir,"comparison.json"),'{"results":[{"fund":"unverified"}]}',{mode:0o600});
    const chart=renderOptionMove(await privateOptionMove(root));
    assert.match(chart,/independent reconstruction/);
    assert.doesNotMatch(chart,/unverified|<details|Passed/);
  } finally {await rm(root,{recursive:true,force:true});}
});
test("Show each paired control and the actual abstentions in a failed comparison",()=>{
  const rows=Array.from({length:39},(_,i)=>settleDirection(i===0?0:8,1,2,3));
  const html=renderOptionMove([{fund:"SPY",test:scorePeriod(rows,true)}]);
  assert.match(html,/38 \/ 38/);
  assert.match(html,/0 \/ 1/);
  assert.match(html,/Always up/);
  assert.match(html,/Futures/);
  assert.match(html,/Chance/);
  assert.match(html,/Did not pass/);
});
