import assert from "node:assert/strict";
import test from "node:test";
import {intakeProblems,renderIntakeReceipts} from "../lib/consensus/private-study-board.ts";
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
