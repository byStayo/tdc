import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {renderUpcomingReleases} from "../lib/consensus/private-study-board.ts";
import {revenueReleasePanel,revenueReviewPolicy} from "../lib/consensus/revenue-release-panel.ts";
import {captureReleaseEstimates,inspectReleaseEstimate,verifyRevenueCommitment} from "../lib/consensus/revenue-release-source.ts";

const company=revenueReleasePanel[0];
const planHash="aecf2933112da7ae5de559cf0d5757b3cc9d7fd402d67fdc0ce8469e8b55cca9";
const hash=(t:string)=>createHash("sha256").update(t).digest("hex");
const at="2026-12-13T00:00:00.000Z";
const synthetic={periodType:"CURRENT_QUARTER",periodLabel:company.event,fiscalPeriodEnd:"2026-10-31",
  fiscalQuarter:company.period,numberOfAnalystsRevenue:3,revenueLow:123400,revenueMean:123456,revenueHigh:123500};
function doc(q:object={},patch:object={},fields:object={}){
  const text=JSON.stringify({data:{ticker:company.ticker,estimates:[{...synthetic,...q}],...fields},
    isPreview:true,previewReason:"PRO_REQUIRED",totalCount:4,...patch});
  return {text,route:"analyst/ABM/estimates",retrievedAt:at,sha256:hash(text)};
}
const run=(q:object={},patch:object={},f:object={})=>inspectReleaseEstimate(company,doc(q,patch,f),at);
test("the pre-announcement plan remains intact and the response cannot escape the review",()=>{
  assert.equal(hash(JSON.stringify(revenueReviewPolicy)),planHash);
  assert.equal(revenueReleasePanel.reduce((n,x)=>n+x.funds.length,0),6);
  assert.deepEqual(run(),{status:"captured",end:"2026-10-31"});
  assert.deepEqual(run({},{isPreview:false,previewReason:null}),run());
  assert.throws(()=>run({},{previewReason:null}));
  assert.throws(()=>run({},{},{ticker:"MU"}));
  assert.throws(()=>run({},{totalCount:0}));
});
test("wrong date, absent quarter, upstream rollover and inconsistent bounds stay out",()=>{
  assert.equal(run({periodLabel:"2026-12-17"}).status,"report_date_differs");
  assert.equal(run({periodType:"NEXT_QUARTER"}).status,"quarter_missing");
  assert.equal(run({},{},{estimates:[synthetic,synthetic]}).status,"quarter_missing");
  for(const q of [{fiscalQuarter:"Q3 2026"},{fiscalPeriodEnd:"2026-11-31"},{fiscalPeriodEnd:"2026-12-13"},
    {fiscalPeriodEnd:"2026-06-30"}])assert.equal(run(q).status,"period_differs");
  for(const n of [null,2,"3",4.2])assert.equal(run({numberOfAnalystsRevenue:n}).status,"thin");
  for(const q of [{revenueLow:0},{revenueMean:null},{revenueMean:"123456"},{revenueHigh:123455},
    {revenueLow:123457}])assert.equal(run(q).status,"range_unavailable");
});
test("response timestamps, digest, size, route and extra attributes are checked before use",()=>{
  const d=doc();
  for(const patch of [{text:d.text+" "},{sha256:"bad"},{route:"analyst/MU/estimates"},
    {retrievedAt:"2026-12-13T00:00:00.001Z"},{unexpected:true},doc({x:"p".repeat(110000)})]){
    assert.throws(()=>inspectReleaseEstimate(company,{...d,...patch},at),/original/);
  }
  const late="2026-12-16T05:00:00.000Z";
  assert.throws(()=>inspectReleaseEstimate(company,{...d,retrievedAt:late},late));
});
test("missing and replaced documents cannot trigger recapture or a false pass",async()=>{
  assert.throws(()=>verifyRevenueCommitment([]),/sealed originals/);
  assert.throws(()=>verifyRevenueCommitment(revenueReleasePanel.map(c=>({ticker:c.ticker,at,proof:hash(c.ticker)}))),/sealed originals/);
  let calls=0;
  await assert.rejects(captureReleaseEstimates("/no_such_consensus_receipts",{scheduled:false,
    receive:async()=>{calls++;throw Error("unexpected provider request");}}),/original/);
  assert.equal(calls,0);
});
test("only the company announcements and status appear on the private board",()=>{
  const rows=revenueReleasePanel.map(c=>({...c,status:"captured" as const,at,end:"2026-10-31",
    text:doc().text,proof:"private-value"}));
  const rendered=renderUpcomingReleases({rows,verified:4,sealed:true});
  assert.match(rendered,/4 of 4/);
  assert.equal(rendered.split('rel="noreferrer"').length-1,4);
  for(const row of rows)assert.ok(rendered.includes(row.notice));
  assert.doesNotMatch(rendered,/123456|private-value|fiscalPeriodEnd|2026-10-31|2026-12-13T/);
  assert.doesNotMatch(renderUpcomingReleases("review"),/href|Estimate sealed/);
  assert.doesNotMatch(renderUpcomingReleases({rows,verified:4,sealed:false}),/href|Estimate sealed/);
});
