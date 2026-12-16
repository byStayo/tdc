import assert from "node:assert/strict";
import test from "node:test";
import {intakeProblems,renderIntakeReceipts,renderPrelaunch} from "../lib/consensus/private-study-board.ts";
import type {StudyIntakeSummary} from "../lib/consensus/study-intake-receipt.ts";

const empty:StudyIntakeSummary={status:"missing",recordedAt:null,session:null,edition:null,accepted:0,
  unavailable:0,failures:0,issues:[],lastPartialAt:null};

test("an independent study intake failure remains visible when its peer completes",()=>{
  const report={preopen:{...empty,status:"partial" as const,accepted:3,unavailable:1,failures:2,
    session:"2026-12-11",edition:"2026-12-11T11-25-30-800Z",recordedAt:"2026-12-11T12:48:10.000Z",
    issues:[{study:"news" as const,reason:"proof_mismatch" as const,count:2},
      {study:"options" as const,reason:"outside_scope" as const,count:1}]},
    settlement:{...empty,status:"complete" as const,accepted:4,lastPartialAt:"2026-12-10T22:05:00.000Z",
      recordedAt:"2026-12-11T22:05:00.000Z"}};
  assert.equal(intakeProblems(report),2);
  const view=renderIntakeReceipts(report);
  assert.match(view,/3 accepted · 1 excluded · 2 failed/);
  assert.match(view,/Receipt mismatch \(2\)/);
  assert.match(view,/Previous failure · Dec 10, 2026/);
  assert.match(view,/4 accepted · 0 excluded · 0 failed/);
  assert.doesNotMatch(view,/sha256|transaction|\.json|proof_mismatch|outside_scope/);
});

test("distinguish a damaged status and a missing first check from a completed study",()=>{
  const report={preopen:{...empty,status:"unverified" as const},settlement:empty};
  const view=renderIntakeReceipts(report);
  assert.equal(intakeProblems(report),1);
  assert.match(view,/Receipt needs review/);
  assert.match(view,/Awaiting first check/);
  assert.doesNotMatch(view,/0 accepted/);
  assert.equal(intakeProblems({preopen:empty,settlement:empty}),0);
});

test("the historical panel displays frozen controls and keeps an absent or altered comparison out",()=>{
  const receipt={fund:"IWM" as const,label:"Hiring alongside job openings" as const,status:"verified" as const,
    candidate:0.28,control:0.27,coin:0.25,trainingBase:0.26,train:84,validation:28,test:29,
    samples:141,researchPass:false};
  const html=renderPrelaunch([receipt]);
  assert.match(html,/0\.270000.*0\.280000/);
  assert.match(html,/0\.260000.*0\.250000/);
  assert.match(html,/141 sessions.*84 training.*28 validation.*29 test/);
  assert.match(html,/Failed the historical test/);
  const missing={fund:receipt.fund,label:receipt.label,status:"missing" as const};
  assert.equal(renderPrelaunch([missing]),"");
  const review=renderPrelaunch([{...missing,status:"review"}]);
  assert.match(review,/Recheck the original/);
  assert.doesNotMatch(review,/0\.280000/);
});

test("the five-fund exposure comparison only displays aggregate scores for an intact study",async t=>{
  const {renderDeltaTest}=await import("../lib/consensus/private-study-board.ts");
  const {privateDeltaStatus}=await import("../lib/consensus/private-prelaunch-status.ts");
  const {mkdtemp,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const {durableDirectory,durableJSON}=await import("../lib/publication-storage.ts");
  const root=await mkdtemp(join(tmpdir(),"tdc-option-delta-status-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal(renderDeltaTest(await privateDeltaStatus(root)),"");
  const comparisons=["SPY","QQQ","IWM","DIA","TLT"].map(fund=>({fund,train:119,validation:40,test:40,
    combined:.251,control:.26,trainingBase:.25,coin:.25,passed:false}));
  const folder=join(root,".consensus/private-fund-option-delta/v1");
  await durableDirectory(folder,0o700);
  await durableJSON(join(folder,"comparison.json"),{comparisons},true);
  const missing=renderDeltaTest(await privateDeltaStatus(root));
  assert.match(missing,/Scores are withheld/);
  assert.doesNotMatch(missing,/0\.251000/);
  const example=renderDeltaTest(comparisons);
  assert.match(example,/0 of 5 passed/);
  assert.equal(example.match(/scope="row"/g)?.length,5);
  assert.match(example,/0\.260000.*0\.251000/);
  assert.match(example,/119 training and 40 validation/);
});
