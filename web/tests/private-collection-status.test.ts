import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { digest } from "../lib/consensus/history.ts";
import { collectionCounts, privateCollectionStatus } from "../lib/consensus/private-collection-status.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const load = async (file:string):Promise<Snapshot> => JSON.parse(await readFile(
  new URL("../public/consensus/"+file+".json",import.meta.url),"utf8"));
const base=await load("2026-12-13T00-14-03-125Z");
const draft=await load("2026-12-13T01-42-05-980Z");
const asOf=draft.issuedAt;
const pin={draft:".consensus/last-collection.json",baseEdition:base.id,sha256:digest(draft),signals:153,available:127};

test("a real pair of issues counts eight newly available inputs once across all five ETFs",()=>{
  const r=collectionCounts(base,draft,pin,asOf);
  assert.equal(r.rows.length,15);
  assert.deepEqual([r.available,r.total,r.advanced,r.added,r.lost],[127,153,0,8,0]);
  assert.deepEqual(r.rows.filter(row=>row.added).map(row=>[row.family,row.added]),[["technicals",5],["premarket",3]]);
  assert.doesNotMatch(JSON.stringify(r),/https|sha256|metrics|summary|collectionErrors|provider/);
});

test("the board separates a missing input from a failed delivery, without printing source data",()=>{
  const row=base.signals.find(s=>s.status==="available"&&s.source.observedAt)!;
  const prior={...base,signals:[{...row,id:"dropped-input"},{...row,id:"off-exchange",family:"institutions" as const}]};
  const failed=draft.signals.find(s=>s.id==="off-exchange")!;
  prior.signals[1].family=failed.family;
  const result=collectionCounts(prior,draft,pin,asOf);
  assert.equal(result.lost,2);
  assert.deepEqual(result.losses.map(s=>[s.id,s.state]).sort(),[["dropped-input","absent"],["off-exchange","unavailable"]]);
  assert.doesNotMatch(JSON.stringify(result.losses),/https|source|sha256|metrics|summary|collectionErrors|provider/);
});

test("unreviewed drafts cannot change the base, cutoff, file, input count or digest",()=>{
  for (const changes of [{baseEdition:draft.id},{sha256:"a".repeat(64)},{draft:"../other.json"},{signals:152},{available:128}])
    assert.throws(()=>collectionCounts(base,draft,{...pin,...changes},asOf));
  for (const stamp of [base.issuedAt,new Date(Date.parse(draft.cutoff)+86_400_000).toISOString()])
    assert.throws(()=>collectionCounts(base,draft,pin,stamp));
});

test("the weekday board can read the pinned collection before its summary is committed and withholds a changed file",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-pending-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const save=async (file:string,value:unknown)=>writeFile(join(root,file),JSON.stringify(value),{mode:0o600});
  for (const folder of ["lib/consensus",".editorial",".consensus"]) await mkdir(join(root,folder),{recursive:true,mode:0o700});
  await save("lib/consensus/current.json",base);
  await save(pin.draft,draft);
  assert.equal(await privateCollectionStatus(root,base.id,asOf),null);
  const expected=collectionCounts(base,draft,pin,asOf);
  assert.deepEqual(await privateCollectionStatus(root,base.id,asOf,pin),expected);
  await save(".editorial/latest-preparation.json",{consensus:pin});
  assert.deepEqual(await privateCollectionStatus(root,base.id,asOf),expected);
  assert.equal(await privateCollectionStatus(root,draft.id,asOf),null);
  await save(pin.draft,{...draft,collectionErrors:["untrusted source"]});
  assert.deepEqual(await privateCollectionStatus(root,base.id,asOf),{status:"unverified"});
});

test("losing a verified account comparison counts even if the main series is still available",()=>{
  const prior=structuredClone(base);
  const row=prior.signals.find(s=>s.id==="cftc-13874A-asset")!;
  const week={date:"2026-12-01",sha256:"1".repeat(64),retrievedAt:base.cutoff,netBps:[1,0,0,0,-1]};
  row.futuresAccounts={previous:week,current:{...week,date:"2026-12-08",sha256:"2".repeat(64)}};
  const r=collectionCounts(prior,draft,pin,asOf);
  assert.equal(r.lost,1);
  assert.deepEqual(r.losses,[{id:row.id,family:row.family,state:"missing account breakdown"}]);
});

test("a lone current total cannot replace verified weekly interest or net positions",()=>{
  const prior=structuredClone(base);
  const row=prior.signals.find(s=>s.id==="tff-options-13874A")!;
  const expected=[{id:row.id,family:row.family,state:"missing account breakdown"}];
  row.optionInterestReports=["2026-12-01","2026-12-08"].map((date,i)=>({date,retrievedAt:base.cutoff,sha256:String(i+1).repeat(64)}));
  assert.deepEqual(collectionCounts(prior,draft,pin,asOf).losses,expected);
  delete row.optionInterestReports;
  row.optionAccountPairs={options:{previous:[0,1,-1,0,0],current:[2,-3,0,1,0]}};
  assert.deepEqual(collectionCounts(prior,draft,pin,asOf).losses,expected);
});
