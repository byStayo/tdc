import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectPairs, flowProjection, oneDay, pairAvailability, pairFolder, pairPolicy,
  pairWindow, readPairs, rulesHash, securities, type FlowPacket } from "../lib/consensus/paired-flow-source.ts";
import { comparePairedFlows, eligiblePairWindows, flowDifference } from "../lib/consensus/paired-flow-study.ts";
import { privatePairs, renderPairs } from "../lib/consensus/private-pair-progress.ts";

const asOf="2026-12-15T12:45:00.000Z";
const match="2026-12-11",previous="2026-12-10";
function source(i:number) {
  const {ticker,issuer,desk,series,category}=securities[i];
  return {ticker,issuer,desk,seriesId:series,category,coverage:"daily",schemaVersion:3,asOf:match,
    cite:{publisher:"ETFIQ",class:"ETFIQ-computed",license:pairPolicy.license,as_of:match,
      methodology:pairPolicy.methodology,page:pairPolicy.page+ticker.toLowerCase(),license_text:pairPolicy.citation},
    netAssets:"issuer level",holdings:["not for delivery"],daily:[
      {d:match,flow:1000,navDate:previous,house:issuer,src:"capture",...(i%3?{countDate:previous}:{})}]};
}
function parse(i:number,fixture:unknown=source(i)){
  return flowProjection(securities[i],JSON.stringify(fixture),asOf);
}
function panel():FlowPacket{
  return {sha256:"mock",data:{series:securities.map((_,i)=>parse(i)),version:rulesHash,issuers:"issuer",
    grant:{license:"licence",at:asOf,methodology:"flow",through:asOf}}};
}
test("matched ProShares products require a signed direction, series, desk, issuer and the computed licence",()=>{
  assert.deepEqual(securities.map(s=>s.ticker),
    "SPY SSO SDS QQQ QLD QID IWM UWM TWM DIA DDM DXD TLT UBT TBT".split(" "));
  assert.equal(new Set(securities.filter(s=>s.desk==="leverage").map(s=>s.series)).size,10);
  assert.doesNotMatch(JSON.stringify(panel()),/netAssets|issuer level|holdings|not for delivery/);
  const s=source(1);
  for(const delta of [{ticker:"SDS"},{seriesId:source(2).seriesId},{issuer:"Other"},{desk:"core"},
    {schemaVersion:4},{asOf:"2026-12-12"},{daily:[...s.daily,...s.daily]},
    {cite:{...s.cite,license_text:"personal use"}},{cite:{...s.cite,page:source(2).cite.page}},
    {cite:{...s.cite,class:"issuer"}}])
    assert.throws(()=>parse(1,{...s,...delta}));
});
test("the issuer's inclusive count is shifted exactly once",()=>{
  assert.equal(oneDay(parse(2),match,previous),1000);
  assert.equal(oneDay(parse(2),previous,"2026-12-09"),null);
  for(const patch of [{countDate:undefined},{countDate:match},{countDate:"2026-12-09"},
    {house:"XYZ"},{pricing:4},{flow:0.5},{why:{raw:900}},{held:"unconfirmed"}])
    assert.throws(()=>parse(1,{...source(1),daily:[{...source(1).daily[0],...patch}]}));
  const s=source(0);
  assert.throws(()=>parse(0,{...s,daily:[{...s.daily[0],countDate:previous}]}));
});
test("held labels, deliveries spanning sessions, splits and repeated NAVs are excluded without dropping other funds",()=>{
  const s=source(2);
  for(const patch of [{held:"base",flow:null,why:"held"},{held:"unconfirmed",flow:null,why:"unconfirmed"},
      {held:true},{spanDays:2},{spans:true},{why:"review"},{flow:null},{status:"spans-sessions"},
      {split:.5},{heartbeat:true},{spansSessions:true}]){
    const sourceRow=parse(2,{...s,daily:[{...s.daily[0],...patch}]});
    assert.equal(oneDay(sourceRow,match,previous),null);
  }
  const t=parse(1);
  t.daily.push({...t.daily[0],d:"2026-12-14"});
  assert.equal(oneDay(t,match,previous),null);
  t.daily.shift();
  assert.equal(oneDay(t,match,previous),null);
});
test("a zero is a real observation and inverse redemptions increase the balance",()=>{
  assert.equal(flowDifference(0,0),0);
  assert.equal(flowDifference(120,40),.5);
  assert.equal(flowDifference(40,120),-.5);
  assert.equal(flowDifference(10,-90),1);
  assert.equal(flowDifference(-80,-20),-.6);
  assert.throws(()=>flowDifference(Number.MAX_SAFE_INTEGER,1));
  assert.throws(()=>flowDifference(1,NaN));
});
test("morning checks require each exact day with no later or shortened market substitute",()=>{
  assert.equal(pairWindow(asOf)?.count,match);
  assert.equal(pairWindow(asOf)?.nav,previous);
  for(const date of ["2026-11-27","2026-11-30","2026-12-01","2026-12-02","2026-12-12"])
    assert.equal(pairWindow(date+"T13:00:00.000Z"),null);
  assert.equal(pairWindow("2026-12-15T14:30:00.000Z"),null);
  const v=panel();
  assert.equal(pairAvailability(v,asOf).complete,5);
  v.data.series[3].daily=[];
  assert.equal(pairAvailability(v,asOf).pairs,5);
  assert.equal(pairAvailability(v,asOf).complete,4);
  v.data.series[13].daily[0].spanDays=3;
  assert.equal(pairAvailability(v,asOf).pairs,4);
  assert.equal(pairAvailability(v,asOf).complete,3);
  assert.throws(()=>pairAvailability(v,"2026-12-15T12:44:59.999Z"));
  assert.throws(()=>pairAvailability(v,"2026-12-16T12:45:00.000Z"));
  v.data.series.reverse();
  assert.throws(()=>pairAvailability(v,asOf));
});
test("no incomplete window can start a retrospective model, and no symbol can see a production label",()=>{
  assert.throws(()=>eligiblePairWindows(panel()),/coverage/);
  const row={id:"DIA:2026-11-03",engineVersion:"etfiq-pairs-prior-session-body-v1",features:[1,0],
    issuedAt:"2026-11-03T14:30:00.000Z",labelKnownAt:"2026-11-03T21:00:00.000Z",up:1 as const};
  assert.throws(()=>comparePairedFlows("DIA",Array(360).fill(row)),/Invalid history/);
});
test("a missing seal cannot be rebuilt by refetching later data and no unverified figures reach the board",async()=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-pairs-"));
  try{
    let requests=0;
    assert.equal(await privatePairs(root,asOf),null);
    assert.equal(renderPairs(null),"");
    await assert.rejects(collectPairs(root,"prelaunch",async()=>{requests++;throw Error("forbidden");}));
    assert.equal(requests,0);
    await assert.rejects(readPairs(root,"../other",asOf));
    await mkdir(pairFolder(root),{recursive:true,mode:0o700});
    await writeFile(join(pairFolder(root),"comparison.json"),JSON.stringify({report:{summary:{hits:148}}}),{mode:0o600});
    const checked=await privatePairs(root,asOf);
    assert.equal(checked,"review");
    assert.doesNotMatch(renderPairs(checked),/148|<table|script|\\.json/);
  }finally{await rm(root,{force:true,recursive:true});}
});
