import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {eligibleFundReports,replaceFundReports,validateFundReports} from "../lib/consensus/fund-reports.ts";
import {FUND_REPORT_CHECKED} from "../lib/consensus/fund-report-review.ts";
import {loadFundReports,verifyFundReportOriginals} from "../lib/consensus/fund-report-source.ts";
import {validateSourceCitation} from "../lib/consensus/source-citation.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const now=FUND_REPORT_CHECKED;
const rows=()=>eligibleFundReports(now);
test("issued coverage cannot predate last approval, outlive the reporting window or lose a peer",()=>{
  assert.deepEqual(eligibleFundReports(new Date(Date.parse(FUND_REPORT_CHECKED)-1).toISOString()),[]);
  assert.equal(eligibleFundReports(FUND_REPORT_CHECKED).length,3);
  assert.deepEqual(eligibleFundReports("2027-03-01T12:30:00.000Z").map(r=>r.instruments[0]),["TLT"]);
  assert.equal(eligibleFundReports("2027-05-15T12:30:00.000Z").length,0);
  validateFundReports(rows(),now);
  validateFundReports(rows().slice(0,2),now);
  validateFundReports(rows().slice(2),now);
  for(const r of [rows().slice(1), [rows()[0],rows()[0]], [...rows(),rows()[2]]])
    assert.throws(()=>validateFundReports(r,now));
});
test("the period, weight, verification dates, dollars, cents, next guidance and scopes are bound",()=>{
  const signals=rows();
  assert.deepEqual(signals.map(r=>r.series[0].value),[13.17,0.549,2]);
  assert.deepEqual(signals[0].metrics.map(m=>m.value),[164,166,179.17,0.307,0.3554,183,185]);
  assert.deepEqual(signals[1].metrics.map(m=>m.value),[185.5,187.5,188.049,0.1548,0.2255,191,193]);
  assert.deepEqual(signals[2].metrics.map(m=>m.value),[1.97,1.95,-6.31,90.74,82.48,990035507,959885554,-3137979753]);
  for(const row of signals) {
    assert.ok(row.source.observedAt!<row.source.releasedAt! && row.source.releasedAt!<row.source.retrievedAt &&
      row.source.retrievedAt<row.source.approvedAt!);
    validateSourceCitation(row.source.url);
    assert.deepEqual(row.directionalInstruments,[]);
    assert.deepEqual(Object.values(row.scores),[null,null,null]);
  }
  for(const change of [
    ()=>{const r=rows();r[2].scores.daily=1;return r;},
    ()=>{const r=rows();r[1].instruments=["QQQ"];return r;},
    ()=>{const r=rows();r[0].metrics[1].value=400;return r;},
    ()=>{const r=rows();r[2].source.vintageAt=now;return r;},
    ()=>{const r=rows();r[0].summary+=" Unverified inference";return r;},
  ])assert.throws(()=>validateFundReports(change(),now));
});
test("only referenced ETF comparison cells change and the historical issue stays intact",async()=>{
  const old:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T05-19-25-787Z.json",import.meta.url),"utf8"));
  const base={...old,cutoff:now,issuedAt:now};
  const enriched=replaceFundReports(base,rows());
  assert.throws(()=>replaceFundReports(old,rows()));
  for(const fund of ["MARKET","SPY","QQQ","DIA"] as const)
    assert.deepEqual(directionalPanel(enriched,fund),directionalPanel(base,fund));
  for(const fund of ["IWM","TLT"] as const){
    const earnings=directionalPanel(enriched,fund).find(s=>s.id==="earnings")!;
    assert.equal(earnings.kind,"observed");
    assert.equal(earnings.score,1);
    assert.equal(earnings.sources.length,fund==="TLT"?1:2);
    assert.match(earnings.reason,fund==="TLT"?/6\.31/:/0\.58%/);
    assert.equal(directionalPanel(base,fund).find(s=>s.id==="earnings")?.score,null);
    assert.equal(directionalPanel(enriched,fund,"2027-06-14T13:30:00.000Z").find(s=>s.id==="earnings")?.score,null);
  }
});
test("missing SEC originals cannot issue a new signal with only reviewed metadata",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-reports-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.deepEqual(await loadFundReports(root,now),[]);
  await assert.rejects(verifyFundReportOriginals(root,rows(),now),/matching original/);
});
