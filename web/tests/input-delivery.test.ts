import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkInputDelivery, deliveryTable, publishedInputs, renderInputDelivery } from "../lib/consensus/input-delivery.ts";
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
