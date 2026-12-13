import test from "node:test";
import assert from "node:assert/strict";
import { eligibleMonths, replaceWholesale, validateWholesale, wholesaleSignal,
  WHOLESALE_ID, WHOLESALE_URL, type WholesaleActivity } from "../lib/consensus/wholesale-activity.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { verifyWholesale } from "../lib/consensus/wholesale-source.ts";
import type { Snapshot } from "../lib/consensus/types.ts";
import { mkdtemp,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cutoff="2026-12-13T13:00:00.000Z";
const input:WholesaleActivity={
  method:"hrtf-market-orders-v1",prior:"2026-09-30",session:"2026-10-31",
  retrievedAt:"2026-12-13T12:15:00.000Z",sha256:"a".repeat(64),priorRows:44,rows:50,
  changes:{SPY:210,QQQ:100,IWM:705,DIA:370,TLT:-67},
};

test("wholesale volume is a dated median of five fund changes and never a direction",()=>{
  const signal=wholesaleSignal(input,cutoff);
  assert.deepEqual(signal.series,[{date:input.session,value:2.1}]);
  assert.deepEqual(signal.scores,{daily:null,weekly:null,monthly:null});
  assert.deepEqual(signal.directionalInstruments,[]);
  assert.equal(signal.source.releasedAt,null);
  assert.equal(signal.source.retrievedAt,input.retrievedAt);
  assert.equal(signal.source.observedAt,input.session);
  assert.match(signal.summary,/rose for four ETFs and fell for one ETF/);
  assert.deepEqual(signal.metrics.slice(0,5).map(r=>[r.label,r.value]),[
    ["SPY",2.1],["QQQ",1],["IWM",7.05],["DIA",3.7],["TLT",-0.67]]);
  validateWholesale([signal],cutoff);
  validateSourceCitation(WHOLESALE_URL);
  assert.throws(()=>validateSourceCitation(WHOLESALE_URL+"HRTF202610.zip"));
  assert.throws(()=>validateSourceCitation(WHOLESALE_URL+"?file=review"));
});

test("only two most recently closed New York reporting months qualify",()=>{
  assert.deepEqual(eligibleMonths("2027-01-01T04:59:59.000Z"),["2026-11-30","2026-10-31"]);
  assert.deepEqual(eligibleMonths("2027-01-01T05:00:00.000Z"),["2026-12-31","2026-11-30"]);
  for(const x of [{prior:"2026-09-29"},{session:"2026-10-30"},{prior:"2026-08-31",session:"2026-09-30"},
    {retrievedAt:"2026-11-01T03:00:00.000Z"},{retrievedAt:"2026-12-13T13:00:01.000Z"},
    {sha256:"111"},{rows:39},{priorRows:121},{changes:{...input.changes,TLT:10001}},
    {changes:{...input.changes,TLT:-0.1}},{changes:{...input.changes,EXTRA:5}}])
    assert.throws(()=>wholesaleSignal({...input,...x},cutoff));
  assert.throws(()=>wholesaleSignal(input,"2027-01-03T12:00:00.000Z"));
  const partial=structuredClone(input);
  Reflect.deleteProperty(partial.changes,"TLT");
  assert.throws(()=>wholesaleSignal(partial,cutoff));
});

test("withdrawal restores exactly one unresolved slot and history rejects altered evidence",async()=>{
  const s=wholesaleSignal(input,cutoff);
  const empty={cutoff,signals:[],collectionErrors:["other: retained"]} as unknown as Snapshot;
  const draft=replaceWholesale(empty,s);
  const missing=replaceWholesale(draft,null);
  assert.deepEqual(missing.signals.map(r=>r.id),["off-exchange"]);
  assert.equal(missing.collectionErrors.length,2);
  assert.deepEqual(replaceWholesale(missing,s),draft);
  assert.deepEqual(replaceWholesale(draft,s),draft);
  assert.equal(draft.signals[0].id,WHOLESALE_ID);
  assert.throws(()=>validateWholesale([s,s],cutoff));
  assert.throws(()=>validateWholesale([s,...missing.signals],cutoff));
  for(const altered of [{...s,summary:"Buy"},{...s,scores:{...s.scores,daily:1}},
    {...s,source:{...s.source,url:WHOLESALE_URL+"else/"}},{...s,series:[{date:input.session,value:7.05}]},
    {...s,metrics:s.metrics.slice(1)},{...s,metrics:s.metrics.map((r,i)=>i===0?{...r,value:6.23}:r)}])
    assert.throws(()=>validateWholesale([altered],cutoff));
  const root=await mkdtemp(join(tmpdir(),"test-wholesale-"));
  try {
    await assert.rejects(verifyWholesale(root,[s],cutoff),/Unmatched/);
    await verifyWholesale(root,missing.signals,cutoff);
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});
