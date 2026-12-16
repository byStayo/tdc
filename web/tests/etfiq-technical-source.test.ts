import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,chmod,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {digest} from "../lib/consensus/history.ts";
import {etfiqLicenseSha} from "../lib/consensus/paired-flow-source.ts";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";
import {technicalSources,checkTrendReceipt,loadTechnicals,verifyTechnicalOriginals,collectTechnicals,
  type TechnicalReceipt,technicalMethodHash,technicalFile} from "../lib/consensus/etfiq-technical-source.ts";

const session="2026-12-14",day="2026-12-15",at=day+"T12:45:00.000Z",cutoff=day+"T12:49:00.000Z";
function receipt():TechnicalReceipt{
  const data={version:"etfiq-daily-technical-v1" as const,session,license:etfiqLicenseSha,policy:technicalMethodHash,
    sources:technicalSources.map((url,i)=>({url,sha256:digest(url),at:new Date(Date.parse(at)+1000*i).toISOString()})),
    readings:RANGE_FUNDS.map(fund=>({row:{fund,bullish:12,neutral:2,bearish:3,short:1,intermediate:1,long:0,rsi:63.14},
      rsi:Array(252).fill(63.14)}))};
  return {data,sha256:digest(data)};
}
async function fixture(t:TestContext){
  t.mock.timers.enable({apis:["Date"],now:Date.parse(cutoff)});
  const root=await mkdtemp(join(tmpdir(),"tdc-daily-technical-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=technicalFile(root,session);
  await durableDirectory(join(file,".."),0o700);
  return {root,file};
}

test("suspicious readings and sources fail closed even after recalculating the checksum",()=>{
  const clean=receipt();
  assert.equal(checkTrendReceipt(clean,session,cutoff).sha256,clean.sha256);
  assert.throws(()=>checkTrendReceipt(clean,session,at));
  assert.throws(()=>checkTrendReceipt(clean,"2026-12-11",cutoff));
  assert.throws(()=>checkTrendReceipt({...clean,sha256:"b".repeat(64)},session,cutoff));
  type Input=TechnicalReceipt["data"];
  for(const change of [
    (v:Input)=>v.readings.pop(),(v:Input)=>v.readings[0].row.fund="QQQ",
    (v:Input)=>v.readings[0].row.short=-2,(v:Input)=>v.readings[2].row.bearish=2,
    (v:Input)=>v.readings[3].rsi.pop(),(v:Input)=>v.readings[2].rsi[251]=60.1,
    (v:Input)=>v.readings[4].rsi[0]=102,(v:Input)=>v.sources.reverse(),
    (v:Input)=>v.sources[2].at=v.sources[0].at,(v:Input)=>v.sources[11].at=cutoff,
    (v:Input)=>v.sources[2].url+="?request=invalid",(v:Input)=>v.sources[3].sha256=v.sources[2].sha256,
    (v:Input)=>v.policy=digest("edited"),(v:Input)=>v.license=digest("changed"),
    (v:Input)=>Object.assign(v.readings[0],{prices:[]}), (v:Input)=>Object.assign(v.sources[0],{raw:"changed"}),
    (v:Input)=>Object.assign(v,{secretField:true})]){
    const r=receipt();
    change(r.data);
    r.sha256=digest(r.data);
    assert.throws(()=>checkTrendReceipt(r,session,cutoff),String(change));
  }
});

test("capture fails before requesting ETF data under a changed licence and never writes a partial bundle",async t=>{
  const {root,file}=await fixture(t);
  const calls:string[]=[];
  await assert.rejects(()=>collectTechnicals(root,async url=>{
    calls.push(url);return new Response("<main>Updated conditions</main>");
  }),/licence/);
  assert.deepEqual(calls,[technicalSources[0]]);
  assert.deepEqual(await loadTechnicals(root,cutoff),[]);
  await assert.rejects(()=>readFile(file),{code:"ENOENT"});
});

test("verified capture replays offline once, expires at the next close and pins every fund through release",async t=>{
  const {root,file}=await fixture(t);
  const r=receipt();
  await durableJSON(file,r);
  let calls=0;
  const offline=async()=>{calls++;throw Error("offline");};
  assert.deepEqual(await collectTechnicals(root,offline),r);
  const list=await loadTechnicals(root,cutoff);
  assert.equal(list.length,6);
  await verifyTechnicalOriginals(root,list,cutoff);
  assert.deepEqual(await loadTechnicals(root,day+"T21:00:00.000Z"),[]);
  const tampered=list.map(s=>({...s,source:{...s.source,sha256:"b".repeat(64)}}));
  await assert.rejects(()=>verifyTechnicalOriginals(root,tampered,cutoff));
  await assert.rejects(()=>verifyTechnicalOriginals(root,list.slice(1),cutoff));
  await chmod(file,0o644);
  await assert.rejects(()=>collectTechnicals(root,offline));
  await assert.rejects(()=>verifyTechnicalOriginals(root,list,cutoff));
  assert.equal(calls,0);
});
