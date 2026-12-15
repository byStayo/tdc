import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquirePublicationLock } from "../lib/publication-lock.ts";
import { digest } from "../lib/consensus/history.ts";
import { draftInputSummary, previewCollectionInputs } from "../lib/consensus/collection-inputs.ts";
import { checkInputDelivery, deliveryTable, publishedInputs, renderInputDelivery } from "../lib/consensus/input-delivery.ts";
import { inputReceipts } from "../lib/consensus/input-receipts.ts";
import { familyMonitor } from "../lib/consensus/family-monitor.ts";
import { FAMILIES } from "../lib/consensus/registry.ts";
import { INSTRUMENTS, type Snapshot } from "../lib/consensus/types.ts";

const snapshot:Snapshot = JSON.parse(readFileSync(new URL(
  "../public/consensus/2026-12-14T13-27-52-107Z.json",import.meta.url),"utf8"));
const monitor=publishedInputs(snapshot);
const funds=INSTRUMENTS.filter(t=>t!=="MARKET");
const asOf="2026-12-14T14:11:00.000Z";
const synthetic=()=>({
  cutoff:"2026-12-14T12:45:00.000Z",verifiedAt:"2026-12-14T12:46:00.000Z",
  expiresAt:"2026-12-15T12:45:00.000Z",
  rows:funds.map(fund=>({fund,limit:"480 posts",sample:"138",financial:"77",tags:"39",paired:"24"})),
});

test("filed timestamps follow each actual calculation, including OPRA, revised ETFIQ and unhedged TLT",()=>{
  const book=inputReceipts(snapshot);
  assert.equal(book.rows.length,5);
  assert.equal(book.rows.flatMap(r=>r.cells).length,70);
  assert.ok(book.rows.every(r=>r.cells.every(c=>c.id!=="social")));
  const spy=book.rows.find(r=>r.fund==="SPY")!;
  const qqq=book.rows.find(r=>r.fund==="QQQ")!;
  const tlt=book.rows.find(r=>r.fund==="TLT")!;
  const dates=qqq.cells.find(c=>c.id==="capital")!.sources[0];
  const original=snapshot.signals.find(s=>s.id==="etfiq-flow-QQQ")!;
  assert.notEqual(dates.observed,original.source.observedAt);
  assert.equal(dates.observed,original.etfFlowUpdate!.date);
  assert.equal(dates.retrieved,original.etfFlowUpdate!.retrievedAt);
  const pair=spy.cells.find(c=>c.id==="options")!.sources[0];
  assert.equal(pair.name,"Market History · OPRA");
  const match=snapshot.optionActivity!.rows.find(r=>r.symbol==="SPY");
  assert(match?.status==="observed");
  assert.equal(pair.retrieved,match.capturedAt);
  assert.ok(tlt.cells.find(c=>c.id==="fx")!.sources.some(s=>s.name.includes("Market History")));
  const board=checkInputDelivery(monitor,synthetic(),asOf);
  const html=renderInputDelivery(board,book);
  assert.equal((html.match(/class="input-proof"/g)??[]).length,75);
  assert.equal((html.match(/class="source-entry"/g)??[]).length,97);
  assert.doesNotMatch(html,/138 posts|480 posts|\b77 authors\b|<script|https?:|sha256|post text/);
  assert.match(html,/proof-TLT-analysts/);
  const mismatch=structuredClone(book);
  mismatch.rows[0].cells[0].kind="issued";
  assert.throws(()=>renderInputDelivery(board,mismatch),/delivered stage/);
  assert.throws(()=>renderInputDelivery(board,{...book,cutoff:asOf}),/differs from the delivery/);
  assert.throws(()=>renderInputDelivery(board,{...book,asOf:snapshot.issuedAt}),/differs from the delivery/);
  const special=structuredClone(book);
  special.rows[0].cells[0].sources[0].name='A & B <source>';
  assert.match(renderInputDelivery(board,special),/A &amp; B &lt;source&gt;/);
});

test("issued data and private delivery are separate, with no social mark in the issued score",()=>{
  const prior=structuredClone(snapshot);
  const missing=checkInputDelivery(monitor,null,asOf);
  const actual=familyMonitor(snapshot,funds.flatMap(instrument=>FAMILIES.map(({id:family})=>
    ({family,instrument,paired:0,directional:0,correct:0,neutral:0,abstained:0}))));
  assert.deepEqual(checkInputDelivery(actual,null,asOf),missing);
  assert.deepEqual(missing.rows.map(r=>r.votes),[3,3,3,3,1]);
  assert.equal(missing.publicCells,70);
  assert.equal(missing.completeFamilies,14);
  assert.equal(missing.available,70);
  assert.equal(missing.allBeforeOpen,false);
  const checked=checkInputDelivery(monitor,synthetic(),asOf);
  assert.equal(checked.allBeforeOpen,true);
  assert.equal(checked.available,75);
  assert.equal(checked.completeFamilies,15);
  assert.equal(checked.votes,missing.votes);
  assert.deepEqual(checked.rows.map(r=>r.votes),missing.rows.map(r=>r.votes));
  assert.ok(checked.rows.every(r=>r.cells.find(c=>c.id==="social")!.delivery==="language"));
  const output=deliveryTable(checked)+renderInputDelivery(checked);
  assert.match(output,/75\/75 inputs/);
  assert.match(output,/13\/75 votes/);
  assert.doesNotMatch(output,/138|\b77\b|upward|downward|<script|src=|https?:/i);
  assert.deepEqual(prior,snapshot);
});

test("a visit that finishes late cannot fill the old issue, even when its observations all predate the cutoff",()=>{
  const sample=synthetic();
  sample.verifiedAt=new Date(Date.parse(monitor.cutoff)+1).toISOString();
  const late=checkInputDelivery(monitor,sample,asOf);
  assert.equal(late.available,70);
  assert.equal(late.timing,"later");
  assert.equal(late.privateFunds,5);
  assert.equal(late.allBeforeOpen,false);
  assert.match(deliveryTable(late),/finished after/);
  sample.verifiedAt=monitor.cutoff;
  assert.equal(checkInputDelivery(monitor,sample,asOf).allBeforeOpen,true);
  assert.equal(checkInputDelivery(monitor,sample,"2026-12-15T11:30:00.000Z").allBeforeOpen,false);
  const expired=checkInputDelivery(monitor,sample,sample.expiresAt);
  assert.equal(expired.available,70);
  assert.equal(expired.privateFunds,0);
  assert.equal(expired.verifiedAt,null);
  for(const verifiedAt of [undefined,"",sample.expiresAt,"2026-12-14T10:00:00.000Z"]) {
    const early=checkInputDelivery(monitor,{...sample,verifiedAt},asOf);
    assert.equal(early.available,70);
    assert.equal(early.timing,"unverified");
  }
  const after=checkInputDelivery(monitor,{...sample,cutoff:"2026-12-14T13:45:00.000Z",verifiedAt:undefined,
    expiresAt:"2026-12-15T13:45:00.000Z"},asOf);
  assert.equal(after.timing,"later-window");
  assert.equal(after.available,70);
});

test("no substitution between ticker, sample size, venue, family or timing",()=>{
  for(const financial of ["Below minimum","Unchecked","9","188","11.0","11e0","<script>"]){
    const sample=synthetic();
    sample.rows[4].financial=financial;
    const result=checkInputDelivery(monitor,sample,asOf);
    assert.equal(result.available,74);
    assert.equal(result.rows[4].received,14);
    assert.ok(!result.allBeforeOpen);
    assert.equal(result.completeFamilies,14);
    assert.ok(!renderInputDelivery(result).includes("<script>"));
  }
  const sample=synthetic();
  for(const rows of [sample.rows.slice(1),sample.rows.map(()=>sample.rows[0]),[...sample.rows].reverse()]) {
    assert.equal(checkInputDelivery(monitor,{...sample,rows},asOf).available,70);
  }
  const before=structuredClone(monitor);
  before.rows.find(r=>r.family==="news")!.cells.find(c=>c.instrument==="SPY")!.stage="input";
  const result=checkInputDelivery(before,sample,asOf);
  assert.equal(result.completeFamilies,14);
  assert.equal(result.available,74);
  const social=before.rows.find(r=>r.family==="social")!;
  social.cells[2].stage="vote";
  assert.throws(()=>checkInputDelivery(before,sample,asOf));
  assert.throws(()=>checkInputDelivery({...monitor,rows:monitor.rows.slice(1)},sample,asOf));
  assert.throws(()=>checkInputDelivery(monitor,sample,monitor.cutoff));
  const issuedAt="2026-12-14T14:30:00.000Z";
  assert.equal(checkInputDelivery({...monitor,issuedAt,edition:issuedAt.replace(/[:.]/g,"-")},sample,issuedAt).allBeforeOpen,false);
});

test("preview identifies an input without a comparison and a missing source by fund, without scores",()=>{
  const receipt=synthetic();
  const before=structuredClone(monitor);
  const ok=draftInputSummary(before,receipt,asOf);
  assert.equal(ok.status,"preview");
  assert.equal(ok.completeBeforeOpen,true);
  assert.equal(ok.received,75);
  assert.equal(ok.projectedVotes,13);
  assert.equal(ok.publicComparisonsAndVotes,70);
  assert.deepEqual(ok.funds.map(r=>r.received),[15,15,15,15,15]);
  assert.doesNotMatch(JSON.stringify(ok),/138|\b77\b|paired|sample:|checked-in|stance|financial|sha256|Bullish/);
  before.rows.find(row=>row.family==="news")!.cells.find(c=>c.instrument==="QQQ")!.stage="input";
  before.rows.find(row=>row.family==="news")!.cells.find(c=>c.instrument==="IWM")!.stage="absent";
  receipt.rows[4].financial="Below minimum";
  const report=draftInputSummary(before,receipt,asOf);
  assert.deepEqual(report.funds.flatMap(r=>r.missing.map(m=>[r.fund,m.family,m.reason])),[
    ["QQQ","news","no-fund-comparison"],["IWM","news","no-current-input"],["TLT","social","author-minimum"],
  ]);
  assert.equal(report.completeBeforeOpen,false);
  assert.equal(report.received,72);
  assert.equal(report.completeFamilies,13);
  assert.deepEqual(before.rows.find(r=>r.family==="social"),monitor.rows.find(r=>r.family==="social"));
});

test("a late private collection, replacement, expiry or opening bell cannot clear a draft check",()=>{
  for(const [key,value] of [["verifiedAt","finished-after-cutoff"],["cutoff","window-after-cutoff"]] as const){
    const receipt=synthetic();
    receipt[key]=new Date(Date.parse(monitor.cutoff)+1).toISOString();
    if(key==="cutoff")receipt.expiresAt=new Date(Date.parse(receipt.cutoff)+86400000).toISOString();
    const report=draftInputSummary(monitor,receipt,asOf);
    assert.equal(report.completeBeforeOpen,false);
    assert.equal(report.received,70);
    assert.ok(report.funds.every(r=>r.missing.length===1 && r.missing[0].reason===value));
  }
  const after=draftInputSummary(monitor,synthetic(),"2026-12-14T14:30:00.000Z");
  assert.equal(after.received,75);
  assert.equal(after.completeBeforeOpen,false);
  assert.equal(after.preopen,false);
  assert.equal(draftInputSummary(monitor,synthetic(),synthetic().expiresAt).received,70);
});

test("input preview reopens the exact base and draft under the digest lock and withholds a damaged sample",async t=>{
  const root=await mkdtemp(join(tmpdir(),"draft-inputs-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const folder of [".editorial","lib/consensus",".consensus","public/consensus"])
    await mkdir(join(root,folder),{recursive:true});
  const save=(file:string,value:unknown)=>writeFile(join(root,file),JSON.stringify(value),{mode:0o600});
  const base:Snapshot=JSON.parse(readFileSync(new URL(
    "../public/consensus/2026-12-14T01-30-27-433Z.json",import.meta.url),"utf8"));
  const path=".consensus/last-collection.json",sample=".editorial/stocktwits-sample.json";
  await save(path,snapshot);
  await save("public/consensus/index.json",[{id:base.id,sha256:digest(base)}]);
  await save("lib/consensus/current.json",base);
  const inspect=()=>previewCollectionInputs(root,snapshot,digest(snapshot),base.id,()=>asOf);
  const release=await acquirePublicationLock(root,"test","following-digest.lock");
  try {await assert.rejects(inspect(),/busy/);} finally {await release();}
  const missing=await inspect();
  assert.equal(missing.socialTiming,"not-collected");
  assert.equal(missing.received,70);
  await save(sample,{expiresAt:asOf});
  assert.equal((await inspect()).socialTiming,"expired");
  await writeFile(join(root,sample),"{private test");
  const unreadable=await inspect();
  assert.equal(unreadable.socialTiming,"unverified");
  assert.equal(unreadable.received,70);
  assert.doesNotMatch(JSON.stringify(unreadable),/private test/);
  await save(path,{...snapshot,signals:[]});
  await assert.rejects(inspect(),/changed/);
  await save(path,snapshot);
  await save("lib/consensus/current.json",{...base,signals:[]});
  await assert.rejects(inspect(),/changed/);
  await assert.rejects(previewCollectionInputs(root,snapshot,digest(base),base.id),/Unpinned/);
});
