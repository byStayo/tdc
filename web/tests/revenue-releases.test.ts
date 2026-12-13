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
  const rows=revenueReleasePanel.map(c=>({...c,status:"captured" as const,filing:{state:"scheduled" as const},at,end:"2026-10-31",
    text:doc().text,proof:"private-value"}));
  const rendered=renderUpcomingReleases({rows,verified:4,sealed:true});
  assert.match(rendered,/4 of 4/);
  assert.equal(rendered.split('rel="noreferrer"').length-1,4);
  for(const row of rows)assert.ok(rendered.includes(row.notice));
  assert.doesNotMatch(rendered,/123456|private-value|fiscalPeriodEnd|2026-10-31|2026-12-13T/);
  assert.doesNotMatch(renderUpcomingReleases("review"),/href|Estimate sealed/);
  assert.doesNotMatch(renderUpcomingReleases({rows,verified:4,sealed:false}),/href|Estimate sealed/);
});

import {compareFiling} from "../lib/consensus/revenue-filing.ts";

test("a prospective comparison excludes wrong report, time or currency precision and never returns amounts",()=>{
  const c=revenueReleasePanel[2];
  const q={at,end:"2026-11-30",mean:10_300_000_000};
  const asOf="2026-12-29T23:00:00.000Z";
  const identity={ticker:c.ticker,event:c.event,cik:"0000320187",period:c.period,end:q.end};
  const row={...identity,status:"checked" as const,lowerUsd:10_399_500_000,upperUsd:10_400_500_000,basis:"exact" as const,
    evidence:"f".repeat(64),verifiedAt:"2026-12-29T22:59:59Z",
    accepted:["2026-12-17T22:00:00Z","2026-12-29T18:00:00Z"] as [string,string]};
  assert.deepEqual(compareFiling(c,q,row,asOf),{state:"above",basis:"exact"});
  for(const mean of [row.lowerUsd,10_400_000_000,row.upperUsd])
    assert.deepEqual(compareFiling(c,{...q,mean},row,asOf),{state:"within_precision",basis:"exact"});
  assert.deepEqual(compareFiling(c,{...q,mean:row.upperUsd+1},row,asOf),{state:"below",basis:"exact"});
  for(const change of [{ticker:"DRI"},{period:"Q3 2027"},{cik:"0000000000"},{end:"2026-11-29"},
    {evidence:""},{event:"2026-12-16"},{verifiedAt:"2026-12-29T23:00:01Z"},{lowerUsd:row.lowerUsd-1},
    {upperUsd:row.upperUsd+1},{basis:"rounding_overlap" as const},
    {accepted:["2026-12-16T18:00:00Z",row.accepted[1]] as [string,string]}])
    assert.deepEqual(compareFiling(c,q,{...row,...change},asOf),{state:"review"});
  assert.deepEqual(compareFiling(c,q,row,at),{state:"review"});
  assert.deepEqual(compareFiling(c,{...q,at:"2026-12-17T05:00:00Z"},row,asOf),{state:"review"});
  assert.equal(compareFiling(c,q,{...identity,status:"scheduled"},at).state,"scheduled");
  assert.equal(compareFiling(c,q,{...identity,status:"awaiting_statement"},asOf).state,"awaiting_statement");
});

test("only the Q4 comparison uses an intersection of compatible rounded values",()=>{
  const q={at,end:"2026-10-31",mean:2_000_000_001};
  const asOf="2026-12-24T19:18:01.000Z";
  const row={ticker:company.ticker,period:company.period,cik:"0000771497",event:company.event,end:q.end,
    status:"checked" as const,basis:"rounding_overlap" as const,lowerUsd:2_000_000_000,upperUsd:2_000_050_000,
    evidence:"b".repeat(64),accepted:["2026-12-16T13:00:00Z","2026-12-21T15:00:00Z"] as [string,string],
    verifiedAt:"2026-12-21T15:00:01Z"};
  assert.deepEqual(compareFiling(company,q,row,asOf),{state:"within_precision",basis:"rounding_overlap"});
  assert.equal(compareFiling(company,q,{...row,basis:"exact"},asOf).state,"review");
  assert.equal(compareFiling(company,q,{...row,upperUsd:2_000_100_000},asOf).state,"review");
  assert.equal(compareFiling(company,q,{...row,lowerUsd:1_999_950_000,upperUsd:2_000_000_000},asOf).state,"below");
});
