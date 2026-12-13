import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {privateFilingStatus} from "../lib/consensus/private-filing-status.ts";
import {renderFilingTest} from "../lib/consensus/private-study-board.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { countReports, filingContrasts, filingUrl } from "../lib/consensus/sec-filing-counts.ts";
import { filingDays, filingRows } from "../lib/consensus/sec-filing-study.ts";
import { extendedResearchSession } from "../lib/consensus/extended-research-calendar.ts";

test("the study board hides unverified results and shows the four paired tests separately",async()=>{
  const root=await mkdtemp(join(tmpdir(),"sec-replay-"));
  try {
    assert.equal(renderFilingTest(await privateFilingStatus(root)),"");
    const p=join(root,".consensus/private-research/prelaunch-sec-current-reports-v1");
    await durableDirectory(p,0o700);
    await durableJSON(join(p,"comparison.json"),{comparisons:[{fund:"DIA",researchPass:true}]},true);
    const warning=renderFilingTest(await privateFilingStatus(root));
    assert.match(warning,/withheld/);
    assert.doesNotMatch(warning,/DIA/);
    const html=renderFilingTest((["SPY","QQQ","IWM","DIA"] as const).map(fund=>({
      fund,control:0.25,currentReports:0.251,improvement:-0.001,researchPass:false,
    })));
    assert.match(html,/0 of 4/);
    assert.match(html,/136 test sessions/);
    assert.equal(html.match(/-0.001000/g)?.length,4);
  } finally { await rm(root,{recursive:true,force:true}); }
});

const source="2025-12-30";
const line=(cik:number,form:string,n:number,date="20251230")=>
  [cik,"Issuer | legal name",form,date,"edgar/data/"+cik+"/0000000002-25-"+String(n).padStart(6,"0")+".txt"].join("|");
function body(lines:string[]){
  return Buffer.from(["Description: Daily Index of EDGAR Dissemination Feed","Last Data Received:    Dec 30, 2025",
    "CIK|Company Name|Form Type|Date Filed|File Name","-".repeat(80),...lines].join("\r\n"));
}

test("separate unscheduled issuers from periodic filers and ignore amendments, repeat accessions and other filing dates",()=>{
  const input=body([line(10,"8-K",1),line(11,"8-K",2),line(10,"8-K",3),line(11,"10-Q",4),line(11,"10-K",5),
    line(12,"8-K/A",6),line(13,"10-Q/A",7),line(14,"8-K",8,"20251229"),line(15,"8-K",9),
    line(15,"8-K",9),line(20,"4",10,"20251230"),line(22,"4",10)]);
  assert.deepEqual(countReports(source,input),{source,standalone:2,periodic:1,filings:9,otherDates:1});
  assert.equal(filingUrl(source),"https://www.sec.gov/Archives/edgar/daily-index/2025/QTR4/master.20251230.idx");
  assert.throws(()=>filingUrl("2025-11-31"));
  assert.throws(()=>filingUrl("2025-12-27"));
  assert.throws(()=>countReports("2025-12-31",input),/header/);
  assert.throws(()=>countReports(source,body([])));
  assert.throws(()=>countReports(source,body([line(1,"8-K",1),"invalid"])));
});

test("the median uses only eight earlier qualified same weekdays with zero totals allowed",()=>{
  const rows=Array.from({length:10},(_,n)=>({
    source:new Date(Date.UTC(2024,0,2+n*7)).toISOString().slice(0,10),
    standalone:n===8?500:n,periodic:n<8?0:1,
  }));
  const original=filingContrasts(rows);
  const other={source:"2024-01-03",standalone:400,periodic:100};
  assert.equal(original.length,2);
  assert.deepEqual(filingContrasts([rows[0],other,...rows.slice(1)]),original);
  assert.equal(original[0].standaloneMedian,3.5);
  assert.equal(original[0].periodicMedian,0);
  assert.equal(original[0].standaloneChange,Math.log(501/4.5));
  assert.equal(original[1].standaloneMedian,4.5);
  assert.equal(original[0].periodicChange,Math.log(2));
  assert.deepEqual(filingContrasts(rows.slice(0,9)),original.slice(0,1));
  assert.throws(()=>filingContrasts([...rows,rows[9]]));
  assert.throws(()=>filingContrasts([{...rows[0],standalone:-1}]));
});
test("calendar excludes short sessions and their following opens, and labels only the next own-day outcome",()=>{
  const calendar=filingDays();
  assert.equal(calendar.length,735);
  assert.ok(calendar.every(d=>d.target!=="2025-11-28" && d.target!=="2025-12-01"));
  const d=calendar.at(-1)!;
  assert.deepEqual([d.source,d.target,d.cutoff],["2025-12-30","2025-12-31","2025-12-31T12:48:00.000Z"]);
  const p={...extendedResearchSession(d.target)!,open:5,close:5};
  const point={...d,periodic:1,standalone:8,periodicMedian:2,standaloneMedian:2,periodicChange:-0.41,standaloneChange:1.10};
  const first=filingRows("SPY",[p],[point])[0];
  assert.equal(first.up,0);
  assert.equal(first.labelKnownAt,p.closeAt);
  assert.deepEqual(first.features,[-0.41,1.10]);
  assert.throws(()=>filingRows("TLT",[p],[point]));
  assert.throws(()=>filingRows("QQQ",[p],[{...point,cutoff:p.openAt}]));
  assert.throws(()=>filingRows("DIA",[p,p],[point]));
  assert.throws(()=>filingRows("IWM",[],[point]));
});
