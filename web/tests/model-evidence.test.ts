import assert from "node:assert/strict";
import test from "node:test";
import { evaluatedEvidence, modelEvidence } from "../lib/consensus/model-evidence.ts";
import { missingSignals } from "../lib/consensus/registry.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const engine="consensus-rules-2.0.0",asOf="2026-11-27T18:00:00.000Z";
const issue=(issuedAt:string,engineVersion=engine):Snapshot=>({
  id:issuedAt.replace(/[:.]/g,"-"),issuedAt,cutoff:issuedAt,engineVersion,schemaVersion:1,origin:"prospective",
  signals:[],catalysts:[],sourcesAttempted:0,collectionErrors:[],
});
const approved=({id,engineVersion}:Snapshot)=>({snapshotId:id,engineVersion,horizon:"daily",instrument:"TLT"});
const old=issue("2026-11-25T11:00:00.000Z","consensus-rules-1.0.0");
const early=issue("2026-11-26T10:00:00.000Z"),latest=issue("2026-11-27T14:29:59.999Z");
const bell=issue("2026-11-27T14:30:00.000Z");
const tlt=(h:Snapshot[],identity:unknown)=>modelEvidence(h,identity,engine,asOf)
  .find(r=>r.instrument==="TLT" && r.horizon==="daily")!;

test("distinguish settlement, duplicate editions, engine version and permitted inputs",()=>{
  const rows=[old,early,latest,bell];
  assert.deepEqual(tlt(rows,rows.slice(0,3).map(approved)),{
    instrument:"TLT",horizon:"daily",elapsed:3,confirmed:3,distinct:2,current:1,permitted:1,
    fullPriceCount:1,distinctIfComplete:2,currentIfComplete:1,
  });
  const evidence=modelEvidence(rows,[],engine,asOf);
  assert.equal(evidence.length,15);
  assert.equal(evidence.filter(r=>r.horizon==="daily" && r.fullPriceCount===1).length,5);
  assert.ok(evidence.filter(r=>r.horizon!=="daily").every(r=>!r.elapsed && !r.fullPriceCount));
  assert.equal(tlt(rows,[]).permitted,0);
  assert.doesNotMatch(JSON.stringify(evidence),/snapshotId|issuedAt|\bentry\b|exitAt|close|open|returnPct|score|labelKnownAt/i);
});

test("price scenario reselects before applying input rules, even if that lowers the count",()=>{
  const signal=missingSignals(latest.issuedAt)[0];
  signal.status="available";
  signal.source={...signal.source,url:"https://fred.stlouisfed.org/series/DGS10",observedAt:latest.issuedAt};
  signal.staleAfterDays=1;
  signal.instruments=["TLT"];
  signal.scores={daily:0,weekly:null,monthly:null};
  const restricted={...latest,signals:[signal]};
  const group=tlt([early,restricted],[approved(early)]);
  assert.equal(group.permitted,1);
  assert.equal(group.fullPriceCount,0);
  assert.equal(tlt([early,restricted],[approved(early),approved(latest)]).permitted,0);
  assert.equal(modelEvidence([early,restricted],[],engine,asOf)
    .find(r=>r.instrument==="SPY"&&r.horizon==="daily")!.fullPriceCount,1);
});

test("a short session belongs to the count only after its actual close",()=>{
  assert.equal(modelEvidence([early],[],engine,"2026-11-27T17:59:59.999Z")[0].elapsed,0);
  assert.equal(modelEvidence([early],[],engine,asOf)[0].elapsed,1);
  assert.throws(()=>tlt([early,bell],[approved(bell)]),/elapsed/);
  assert.throws(()=>tlt([early],[approved(latest)]),/elapsed/);
  assert.throws(()=>tlt([early],[{...approved(early),engineVersion:old.engineVersion}]),/rules/);
  assert.throws(()=>tlt([early],[approved(early),approved(early)]),/unique/);
  assert.throws(()=>tlt([early],[{...approved(early),returnPct:1}]),/unique/);
  assert.throws(()=>tlt([latest,early],[]),/ordered/);
});

test("chronology shows the last verified issue separately from the final pre-open edition",()=>{
  const {sessions}=evaluatedEvidence([old,early,latest,bell],[approved(old),approved(early)],engine,asOf);
  assert.equal(sessions.length,2);
  assert.deepEqual(sessions.map(s=>[s.horizon,s.entry,s.exit,s.editions]),[
    ["daily","2026-11-25","2026-11-25",1],["daily","2026-11-27","2026-11-27",2],
  ]);
  assert.equal(sessions[0].funds[4].state,"earlier_engine");
  assert.equal(sessions[1].finalEdition,latest.id);
  assert.deepEqual(sessions[1].funds[4],{instrument:"TLT",state:"eligible",selected:early.id});
  assert.deepEqual(sessions[1].funds[2],{instrument:"IWM",state:"missing",selected:null});
  assert.equal(evaluatedEvidence([early],[],engine,"2026-11-27T17:59:59.999Z").sessions.length,0);
  assert.throws(()=>evaluatedEvidence([{...early,id:"../../private"}],[],engine,asOf),/ordered/);
  assert.doesNotMatch(JSON.stringify(sessions),/returnPct|score|signal|call|private|label|price|\.csv/i);
});

test("a completed window with a restricted input is separate from missing prices",()=>{
  const m=missingSignals(latest.issuedAt)[0];
  m.status="available";
  m.source={...m.source,url:"https://fred.stlouisfed.org/series/DGS10",observedAt:latest.issuedAt};
  m.staleAfterDays=1;
  m.instruments=["TLT"];
  m.scores={daily:0,weekly:null,monthly:null};
  const {sessions}=evaluatedEvidence([early,{...latest,signals:[m]}],[approved(early),approved(latest)],engine,asOf);
  assert.deepEqual(sessions[0].funds[4],{instrument:"TLT",state:"restricted",selected:latest.id});
  assert.equal(sessions[0].funds[0].state,"missing");
});

test("an unpublished session never becomes a price debt or a training observation",()=>{
  const {sessions,noIssue,evidence}=evaluatedEvidence([old,bell],[approved(old)],engine,asOf);
  assert.equal(sessions.length,1);
  assert.deepEqual(noIssue,[{entry:"2026-11-27",exit:"2026-11-27",horizon:"daily"}]);
  assert.equal(evidence.reduce((n,s)=>n+s.elapsed,0),5);
  assert.equal(evidence.reduce((n,s)=>n+s.confirmed,0),1);
  assert.equal(evidence.reduce((n,s)=>n+s.permitted,0),0);
  assert.equal(evaluatedEvidence([bell],[],engine,asOf).noIssue.length,0);
});
