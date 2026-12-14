import { strict as assert } from "node:assert";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { ADJUSTED_REVIEWED as now } from "../lib/consensus/issuer-adjusted-review.ts";
import { issuerAdjusted, isAdjusted } from "../lib/consensus/issuer-adjusted.ts";
import { issuerMargin, replaceIssuerMargin, validateIssuerMargin } from "../lib/consensus/issuer-margin.ts";
import { loadAdjustedPanel, verifyIssuerMargin } from "../lib/consensus/issuer-margin-source.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { directionalPanel } from "../lib/consensus/directional-panel.ts";
import { effectiveStatus } from "../lib/consensus/engines/v2.ts";
import { INSTRUMENTS, type Signal, type Snapshot } from "../lib/consensus/types.ts";

async function base():Promise<Snapshot> {
  const original = JSON.parse(await readFile(
    new URL("../public/consensus/2026-12-14T13-27-52-107Z.json",import.meta.url),"utf8"));
  return {...original,cutoff:now,issuedAt:now};
}
const gap = (s:Snapshot) => s.signals.find(x=>x.id==="earnings-expectations")!.instruments;

test("adjusted EPS stays separate from GAAP, period ends, previews, filing dates and collection",()=>{
  const spy=issuerAdjusted("SPY",now)!;
  const dia=issuerAdjusted("DIA",now)!;
  assert.deepEqual(spy.issuerAdjusted!.results.map(q=>[q.symbol,q.weightBp,q.estimateCents,q.adjustedCents,q.gaapCents]),
    [["V",93,344,348,319],["MDT",17,133,134,220],["KR",5,116,123,111]]);
  assert.deepEqual(spy.series,[{date:"2026-09-30",value:4},{date:"2026-10-30",value:1},{date:"2026-11-07",value:7}]);
  assert.deepEqual(dia.issuerAdjusted!.results.map(q=>[q.symbol,q.weightBp]),[["V",414]]);
  assert.equal(dia.issuerAdjusted!.holdingsDate,"2026-07-31");
  assert.equal(spy.issuerAdjusted!.holdingsDate,"2026-09-30");
  assert.notEqual(spy.source.sha256,dia.source.sha256);
  assert.equal(spy.source.releasedAt,"2026-12-03T12:04:21.000Z");
  for(const s of [spy,dia]){
    assert.match(s.source.attribution,/World Money Roadmap.*CC BY 4\.0/);
    validateSourceCitation(s.source.url);
    assert.throws(()=>validateSourceCitation(s.source.url+"?ticker=V"));
    assert.throws(()=>validateSourceCitation(s.source.url.replace("/en/","/kr/")));
    assert.deepEqual(s.directionalInstruments,[]);
    assert.deepEqual(s.scores,{daily:null,weekly:null,monthly:null});
    assert.ok(s.source.vintageAt!<=s.source.retrievedAt && s.source.retrievedAt<now);
    for(const r of s.issuerAdjusted!.results){
      assert.ok(r.periodEnd<r.previewDate && r.previewDate<=r.filed && r.filed<r.acceptedAt);
      assert.match(r.release,/^https:\/\/www\.sec\.gov\/Archives\//);
      assert.match(r.preview,/^https:\/\/www\.investing\.com\/news\//);
    }
    const fund=s.issuerAdjusted!.fund;
    assert.equal(issuerAdjusted(fund,new Date(Date.parse(now)-1).toISOString()),null);
    const after=new Date(Date.parse(s.source.observedAt!)+s.staleAfterDays*86_400_000+1).toISOString();
    assert.equal(effectiveStatus(s,after),"stale");
    assert.equal(issuerAdjusted(fund,after),null);
  }
  assert.equal(issuerAdjusted("DIA","2027-01-03T00:00:00.000Z"),null);
  assert.ok(issuerAdjusted("SPY","2027-01-03T00:00:00.000Z"));
});

test("independent source failure, no extra directional influence, and exact scope restoration",async()=>{
  const b=await base(), tsla=issuerMargin(now)!, spy=issuerAdjusted("SPY",now)!, dia=issuerAdjusted("DIA",now)!;
  const full=replaceIssuerMargin(b,tsla,[spy,dia]);
  assert.deepEqual(gap(full),["MARKET","IWM","TLT"]);
  assert.deepEqual(gap(b),["MARKET","IWM","DIA","TLT"]);
  assert.deepEqual(gap(replaceIssuerMargin(full,tsla,[spy])),gap(b));
  assert.deepEqual(gap(replaceIssuerMargin(full,null,[spy,dia])),["MARKET","QQQ","IWM","TLT"]);
  assert.deepEqual(gap(replaceIssuerMargin(full,null,[dia])),["MARKET","SPY","QQQ","IWM","TLT"]);
  const removed=replaceIssuerMargin(full,null);
  assert.deepEqual(gap(removed),INSTRUMENTS);
  assert.equal(removed.signals.filter(isAdjusted).length,0);
  for (const f of INSTRUMENTS) assert.deepEqual(directionalPanel(full,f),directionalPanel(b,f));
  assert.throws(()=>replaceIssuerMargin(b,null,[spy,spy]));
  assert.throws(()=>replaceIssuerMargin(b,null,[tsla]));
  assert.throws(()=>validateIssuerMargin(full.signals.filter(s=>s.id!==dia.id),now));
  assert.throws(()=>validateIssuerMargin(full.signals,"2026-12-14T13:27:52.107Z"));
  for (const change of [
    (s:Signal)=>{s.id="unrelated";},
    (s:Signal)=>{s.issuerAdjusted=undefined;},
    (s:Signal)=>{s.scores.weekly=1;},
    (s:Signal)=>{s.directionalInstruments=["SPY"];},
    (s:Signal)=>{s.instruments.push("IWM");},
    (s:Signal)=>{s.source.sha256=dia.source.sha256;},
    (s:Signal)=>{s.source.retrievedAt=now;},
    (s:Signal)=>{s.series[0].value=-25;},
    (s:Signal)=>{Object.assign(s.issuerAdjusted!.results[0],{estimateCents:343});},
    (s:Signal)=>{Object.assign(s.issuerAdjusted!.results[0],{release:"https://example.com"});},
  ]) {
    const rows=structuredClone(full.signals);
    change(rows.find(s=>s.id===spy.id)!);
    assert.throws(()=>validateIssuerMargin(rows,now));
  }
});

test("without the private WMR, N-PORT and 8-K archives no adjusted result can issue",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-eps-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const missed:string[]=[];
  assert.deepEqual(await loadAdjustedPanel(root,now,f=>missed.push(f)),[]);
  assert.deepEqual(missed,["SPY","DIA"]);
  const panel=replaceIssuerMargin(await base(),null,[issuerAdjusted("DIA",now)!]);
  await assert.rejects(verifyIssuerMargin(root,panel.signals,now));
  await verifyIssuerMargin(root,replaceIssuerMargin(panel,null).signals,now);
});
