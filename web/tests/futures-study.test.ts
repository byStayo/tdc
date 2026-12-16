import test from "node:test";
import assert from "node:assert/strict";
import { compareFutures, supportsIncrement, weeklyBound } from "../lib/consensus/futures-study.ts";
import type { TrainingRow } from "../lib/consensus/learning.ts";

test("a positive incremental result requires all three gains, bounds and the prespecified sign",()=>{
  const rows=Array.from({length:3},()=>({gain:.012,lower:.001}));
  assert.equal(supportsIncrement(.3,rows),true);
  for (const sign of [-.2,0,NaN,Infinity])assert.equal(supportsIncrement(sign,rows),false);
  for (const set of [rows.slice(1),[...rows,rows[0]],[...rows.slice(1),{gain:.01,lower:.001}],
      [{gain:.012,lower:0},...rows.slice(1)]]) assert.equal(supportsIncrement(.1,set),false);
});

test("the paired bound is deterministic and rejects partial or impossible scores",()=>{
  const all=Array(39).fill(.125);
  assert.equal(weeklyBound(all),.125);
  for(const missing of [[],all.slice(1),Array(39),[NaN,...all.slice(1)],[1.1,...all.slice(1)]])
    assert.throws(()=>weeklyBound(missing));
});

test("the weekly model compares exactly the same final 39 dates with all controls",()=>{
  const rows=Array.from({length:195},(_,i):TrainingRow=>{
    const at=Date.parse("2022-01-03T13:00:00.000Z")+7*i*86400000;
    return {id:String(i),engineVersion:"fixture",issuedAt:new Date(at).toISOString(),
      labelKnownAt:new Date(at+8*3600000).toISOString(),features:[1,0,i%2],up:i%2?1:0};
  });
  const {result}=compareFutures("SPY",rows,0);
  assert.equal(result.hits,39);
  assert.equal(result.testUp,19);
  assert.equal(result.split.testStarts,rows[156].issuedAt);
  assert.ok(result.pass);
  const inverse=compareFutures("SPY",rows.map(r=>({...r,up:r.up?0:1})),0);
  assert.equal(inverse.result.hits,39);
  assert.equal(inverse.result.pass,false);
  assert.throws(()=>compareFutures("SPY",rows.slice(1),0));
  rows[155].labelKnownAt=rows[156].issuedAt;
  assert.throws(()=>compareFutures("SPY",rows,0));
});

import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateFuturesStatus, renderFutures } from "../lib/consensus/private-futures-status.ts";

test("the progress chart withholds missing, unverified or edited evidence",async()=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-paired-futures-"));
  try{
    assert.equal(renderFutures(await privateFuturesStatus(root)),"");
    const dir=join(root,".consensus/private-tff-accounts");
    await mkdir(dir,{recursive:true,mode:0o700});
    assert.equal(await privateFuturesStatus(root),"review");
    await writeFile(join(dir,"comparison.json"),'{"results":["<b>unchecked</b>"]}',{mode:0o600});
    const view=renderFutures(await privateFuturesStatus(root));
    assert.match(view,/independent replay/);
    assert.doesNotMatch(view,/<table|<b>|unchecked|Passed/);
  } finally {await rm(root,{force:true,recursive:true});}
});
