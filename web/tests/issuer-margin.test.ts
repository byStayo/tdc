import {strict as assert} from "node:assert";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {MARGIN_REVIEWED as now} from "../lib/consensus/issuer-margin-review.ts";
import {MARGIN_ID, issuerMargin, replaceIssuerMargin, validateIssuerMargin} from "../lib/consensus/issuer-margin.ts";
import {loadIssuerMargin, verifyIssuerMargin} from "../lib/consensus/issuer-margin-source.ts";
import {validateSourceCitation} from "../lib/consensus/source-citation.ts";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {INSTRUMENTS,type Signal,type Snapshot} from "../lib/consensus/types.ts";

const original=async ():Promise<Snapshot>=>JSON.parse(await readFile(
  new URL("../public/consensus/2026-12-13T17-02-56-152Z.json",import.meta.url),"utf8"));
const gap=(rows:Signal[])=>rows.find(s=>s.id==="earnings-expectations")!.instruments;

test("quarterly margin uses the pre-result mean to displayed precision and never backdates a holding",()=>{
  const row=issuerMargin(now)!;
  assert.equal(issuerMargin(new Date(Date.parse(now)-1).toISOString()),null);
  assert.equal(issuerMargin("2027-03-01T00:00:00.000Z"),null);
  assert.equal(row.source.vintageAt,"2026-11-30T20:51:13.000Z");
  assert.deepEqual(row.series.map(m=>m.value),[170,-400,10]);
  assert.deepEqual(row.instruments,["SPY","QQQ"]);
  assert.deepEqual(row.scores,{daily:null,weekly:null,monthly:null});
  assert.deepEqual(row.directionalInstruments,[]);
  for (const q of row.issuerMargin!.quarters) {
    assert.ok(q.estimateDate>q.periodEnd && q.estimateDate<q.announced.filed);
    assert.ok(q.announced.acceptedAt<q.reported.acceptedAt && q.reported.acceptedAt<row.source.vintageAt!);
  }
  validateSourceCitation(row.source.url);
  assert.throws(()=>validateSourceCitation(row.source.url+"?extra=1"));
  assert.throws(()=>validateSourceCitation(row.source.url.replace("third","fourth")));
});

test("only the two holding scopes gain a comparison, with no change to existing directional inputs",async()=>{
  const old=await original(), base={...old,cutoff:now,issuedAt:now};
  const enriched=replaceIssuerMargin(base,issuerMargin(now));
  assert.deepEqual(gap(enriched.signals),["MARKET","IWM","DIA","TLT"]);
  assert.deepEqual(gap(old.signals),INSTRUMENTS);
  for (const f of INSTRUMENTS) assert.deepEqual(directionalPanel(enriched,f),directionalPanel(base,f));
  const removed=replaceIssuerMargin(enriched,null);
  assert.deepEqual(gap(removed.signals),INSTRUMENTS);
  assert.equal(removed.signals.some(s=>s.id===MARGIN_ID),false);
  assert.throws(()=>replaceIssuerMargin(old,issuerMargin(now)));
  assert.throws(()=>validateIssuerMargin(enriched.signals.filter(s=>s.id!==MARGIN_ID),now));
  assert.throws(()=>validateIssuerMargin([...enriched.signals,issuerMargin(now)!],now));
  for(const change of [
    (r:Signal)=>{r.summary="Unaudited";},
    (r:Signal)=>{r.scores.daily=1;},
    (r:Signal)=>{r.series[1].value=-300;},
    (r:Signal)=>{r.source.observedAt=now;},
    (r:Signal)=>{r.instruments.push("IWM");},
    (r:Signal)=>{r.issuerMargin=undefined;},
    (r:Signal)=>{Object.assign(r.issuerMargin!.quarters[0],{expectedTenths:23});},
  ]) {
    const signals=structuredClone(enriched.signals);
    change(signals.find(s=>s.id===MARGIN_ID)!);
    assert.throws(()=>validateIssuerMargin(signals,now));
  }
});

test("a pin without the private expectation and SEC originals cannot be issued",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-margin-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const base={...await original(),cutoff:now,issuedAt:now};
  await assert.rejects(loadIssuerMargin(root,now));
  await assert.rejects(verifyIssuerMargin(root,replaceIssuerMargin(base,issuerMargin(now)).signals,now));
  await verifyIssuerMargin(root,base.signals,now);
});
