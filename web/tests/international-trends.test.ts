import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {chmod,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {digest} from "../lib/consensus/history.ts";
import {INTERNATIONAL_FUNDS,INTERNATIONAL_TREND} from "../lib/consensus/international-identity.ts";
import {internationalSignal,regionalTrend,replaceInternationalFunds,validateInternationalFunds}
  from "../lib/consensus/international-equity.ts";
import {internationalFile} from "../lib/consensus/international-equity-source.ts";
import {checkRegionalRecord,collectRegionalTrends,loadInternationalForIssue,loadRegionalTrends,
  regionalFile,verifyRegionalOriginals,type RegionalRecord} from "../lib/consensus/international-trend-source.ts";
import {etfiqLicenseSha} from "../lib/consensus/paired-flow-source.ts";
import {technicalMethodHash,trendURLs} from "../lib/consensus/etfiq-technical-source.ts";
import {missingSignals} from "../lib/consensus/registry.ts";
import {INSTRUMENTS,type Snapshot} from "../lib/consensus/types.ts";

const session="2026-12-14", cutoff="2026-12-15T12:55:00.000Z", at="2026-12-15T12:51:00.000Z";
const close="2026-12-15T21:00:00.000Z",sha="b".repeat(64);
function receipt():RegionalRecord{
  const data={version:"regional-trends-v1" as const,session,license:etfiqLicenseSha,policy:technicalMethodHash,
    sources:trendURLs(INTERNATIONAL_FUNDS).map((url,i)=>({url,at:new Date(Date.parse(at)+i*1000).toISOString(),sha256:digest(url)})),
    rows:INTERNATIONAL_FUNDS.map((fund,i)=>({fund,bullish:8+i,bearish:8-i,neutral:1,rsi:50,short:0,intermediate:0,long:0}))};
  return {data,sha256:digest(data)};
}
async function setup(t:TestContext){
  t.mock.timers.enable({apis:["Date"], now:Date.parse(cutoff)});
  const root=await mkdtemp(join(tmpdir(),"tdc-regions-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=regionalFile(root,session);
  await durableDirectory(dirname(file),0o700);
  return {root,file};
}

test("four regions once plus the broad fund in a single non-voting slot",()=>{
  const scores=[-17,1,0,-4,11], s=regionalTrend(session,scores,at,sha);
  assert.equal(s.id,INTERNATIONAL_TREND);
  assert.deepEqual(s.metrics.map(m=>m.value),scores);
  assert.equal(s.series[0].value,1);
  assert.deepEqual(regionalTrend(session,[17,...scores.slice(1)],at,sha).series,s.series);
  assert.deepEqual(s.instruments,INSTRUMENTS);
  assert.deepEqual(s.directionalInstruments,[]);
  assert.deepEqual(s.scores,{daily:null,weekly:null,monthly:null});
  const original=internationalSignal(session,[1,1,0,0,0],at,sha);
  const snapshot={cutoff,signals:missingSignals(cutoff),collectionErrors:["global-equities: none"],sourcesAttempted:1} as Snapshot;
  const update=replaceInternationalFunds(replaceInternationalFunds(snapshot,original),s);
  assert.equal(update.signals.length,snapshot.signals.length);
  assert.deepEqual(update.collectionErrors,[]);
  assert.throws(()=>validateInternationalFunds([s,original],cutoff));
  assert.throws(()=>validateInternationalFunds([s,...snapshot.signals],cutoff));
  assert.throws(()=>validateInternationalFunds([{...s,directionalInstruments:["SPY"]}],cutoff));
  assert.deepEqual(replaceInternationalFunds(update,null).signals,snapshot.signals);
});

test("invalid breadth and sources, late retrieval, next close and early closes are blocked",()=>{
  const s=checkRegionalRecord(receipt(),cutoff);
  validateInternationalFunds([s],cutoff,"2026-12-15T20:59:59.999Z");
  assert.throws(()=>validateInternationalFunds([s],cutoff,close));
  assert.throws(()=>checkRegionalRecord(receipt(),close));
  assert.throws(()=>checkRegionalRecord(receipt(),at));
  for(const sample of [[1],[1,1,-18,0,0],[1,.5,0,0,0],[0,0,0,0,NaN],[1,2,3,4,-0]])
    assert.throws(()=>regionalTrend(session,sample,at,sha));
  assert.throws(()=>regionalTrend(session,[0,0,0,0,0],close,sha));
  const short=regionalTrend("2026-11-25",[1,2,3,4,5],"2026-11-27T13:00:00.000Z",sha);
  validateInternationalFunds([short],"2026-11-27T17:59:59.000Z");
  assert.throws(()=>validateInternationalFunds([short],"2026-11-27T17:59:59.000Z","2026-11-27T18:00:00.000Z"));
});

test("re-signing partial, malformed, mixed or expanded records cannot make them usable",()=>{
  const mutations:((data:RegionalRecord["data"])=>unknown)[]=[
    d=>d.sources.pop(),d=>d.rows.shift(),d=>d.rows.reverse(),d=>d.sources.reverse(),
    d=>d.rows[1].bullish++,d=>d.rows[2].short=2,d=>d.rows[3].rsi=101,d=>d.license=sha,d=>d.policy=sha,
    d=>d.session="2026-12-11",d=>d.sources[2].url=d.sources[3].url,d=>d.sources[3].sha256=d.sources[5].sha256,
    d=>d.sources.at(-1)!.at="2026-12-15T12:52:00.001Z",d=>d.sources[5].at=at,
    d=>Object.assign(d.rows[0],{close:100}),d=>Object.assign(d,{closes:[]}),
    d=>Object.assign(d.sources[2],{body:"excess data"}),
  ];
  for(const mutate of mutations){
    const {data}=receipt();
    mutate(data);
    assert.throws(()=>checkRegionalRecord({data,sha256:digest(data)},cutoff));
  }
  assert.throws(()=>checkRegionalRecord({...receipt(),sha256:sha},cutoff));
});

test("replay checks the original, is private, and cannot make a malformed primary disappear",async t=>{
  const {root,file}=await setup(t);
  await assert.rejects(loadRegionalTrends(root,cutoff));
  await durableJSON(file,receipt(),true);
  const s=await loadInternationalForIssue(root,cutoff);
  assert.equal(s.id,INTERNATIONAL_TREND);
  assert.deepEqual(await collectRegionalTrends(root,async()=>assert.fail("refetched")),s);
  await verifyRegionalOriginals(root,[s],cutoff);
  await assert.rejects(verifyRegionalOriginals(root,[{...s,summary:"changed"}],cutoff));
  const path=internationalFile(root,session);
  await durableDirectory(dirname(path),0o700);
  await writeFile(path,"null",{mode:0o600});
  await assert.rejects(loadInternationalForIssue(root,cutoff));
  await chmod(file,0o644);
  await assert.rejects(loadRegionalTrends(root,cutoff));
});
