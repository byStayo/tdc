import {strict as assert} from "node:assert";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {EPS_REVIEWED as now} from "../lib/consensus/issuer-eps-review.ts";
import {EPS_ID,issuerEps} from "../lib/consensus/issuer-eps.ts";
import {issuerMargin, replaceIssuerMargin, validateIssuerMargin} from "../lib/consensus/issuer-margin.ts";
import {loadIssuerEps, verifyIssuerMargin} from "../lib/consensus/issuer-margin-source.ts";
import {validateSourceCitation} from "../lib/consensus/source-citation.ts";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {INSTRUMENTS,type Signal,type Snapshot} from "../lib/consensus/types.ts";

const prior=async ():Promise<Snapshot>=>JSON.parse(await readFile(
  new URL("../public/consensus/2026-12-14T13-27-52-107Z.json",import.meta.url),"utf8"));
const gap=(rows:Signal[])=>rows.find(s=>s.id==="earnings-expectations")!.instruments;

test("GAAP and non-GAAP keep separate estimates, counts and actuals",()=>{
  const row=issuerEps(now)!;
  assert.equal(issuerEps(new Date(Date.parse(now)-1).toISOString()),null);
  assert.equal(issuerEps("2027-03-01T00:00:00.000Z"),null);
  const quarters=row.issuerEps!.quarters;
  assert.deepEqual(row.series.map(q=>q.value),[-3,-4,-1]);
  assert.deepEqual(quarters.map(q=>q.nonGaap.actualCents-q.nonGaap.meanCents),[8,-22,3]);
  assert.deepEqual(quarters.map(q=>[q.gaap.inputs,q.nonGaap.inputs]),[[20,19],[23,21],[23,23]]);
  for (const q of quarters) {
    assert(q.periodEnd < q.estimateDate && q.estimateDate < q.announced);
    assert(q.exhibit.startsWith("https://www.sec.gov/Archives/edgar/data/1318605/"));
  }
  assert.deepEqual(row.instruments,["SPY","QQQ"]);
  assert.deepEqual(row.scores,{daily:null,weekly:null,monthly:null});
  assert.deepEqual(row.directionalInstruments,[]);
  validateSourceCitation(row.source.url);
});

test("one issuer with two comparisons still has two fund scopes and no extra vote",async()=>{
  const old=await prior(), base={...old,cutoff:now,issuedAt:now};
  const enriched=replaceIssuerMargin(base,issuerMargin(now),[],issuerEps(now));
  assert.deepEqual(gap(enriched.signals),["MARKET","IWM","DIA","TLT"]);
  for (const f of INSTRUMENTS) assert.deepEqual(directionalPanel(enriched,f),directionalPanel(base,f));
  const epsOnly=replaceIssuerMargin(enriched,null,[],issuerEps(now));
  assert.deepEqual(gap(enriched.signals),gap(epsOnly.signals));
  assert.deepEqual(gap(replaceIssuerMargin(epsOnly,null).signals),INSTRUMENTS);
  assert.deepEqual(gap(replaceIssuerMargin(enriched,issuerMargin(now)).signals),gap(enriched.signals));
  assert.throws(()=>replaceIssuerMargin(old,null,[],issuerEps(now)));
  assert.throws(()=>replaceIssuerMargin(base,null,[],issuerMargin(now)));
  assert.throws(()=>validateIssuerMargin([...enriched.signals,issuerEps(now)!],now));
  for(const change of [
    (s:Signal)=>{s.scores.daily=-1;},
    (s:Signal)=>{s.id="other";},
    (s:Signal)=>{s.instruments.push("DIA");},
    (s:Signal)=>{s.source.approvedAt=s.source.retrievedAt;},
    (s:Signal)=>{s.issuerEps=undefined;},
    (s:Signal)=>{Object.assign(s.issuerEps!.quarters[0].gaap,{actualCents:41});},
    (s:Signal)=>{Object.assign(s.issuerEps!.quarters[1],{survey:s.source.url});},
    (s:Signal)=>{Object.assign(s.issuerEps!.holdings.QQQ,{weightBp:999});},
  ]) {
    const copy=structuredClone(enriched.signals);
    change(copy.find(s=>s.id===EPS_ID)!);
    assert.throws(()=>validateIssuerMargin(copy,now));
  }
});

test("no new issue can rely solely on a checked-in EPS comparison",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-eps-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const base={...await prior(),cutoff:now,issuedAt:now};
  await assert.rejects(loadIssuerEps(root,now));
  await assert.rejects(verifyIssuerMargin(root,replaceIssuerMargin(base,null,[],issuerEps(now)).signals,now));
});
