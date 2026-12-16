import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, chmod } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test, {type TestContext} from "node:test";
import { durableJSON } from "../lib/publication-storage.ts";
import { directionalPanel } from "../lib/consensus/directional-panel.ts";
import { trailingExchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { targetBreadth } from "../lib/consensus/issuer-analyst.ts";
import { OCC_VOLUME_SYMBOLS as funds } from "../lib/consensus/occ-volume.ts";
import { hasProfiles, profileId, replaceOptionProfiles, validateOptionProfiles, type ProfileFund } from "../lib/consensus/option-profile.ts";
import { dailyOptionFile, dailyOptionReport, optionHistoryRoute, optionProfiles, profileBands, retainOptionWindow,
  verifyOptionOriginals, type OptionDelivery } from "../lib/consensus/option-profile-source.ts";
import { optionVisitStatus, resumeOptionVisit, stageOptionVisit } from "../lib/consensus/option-visit.ts";
import { archivedOptionUpdates, reviewOptionUpdates } from "../lib/consensus/option-revisions.ts";
import { renderOptionRevisions } from "../lib/consensus/private-study-board.ts";
import { optionPressureInput, optionPressureStudy } from "../lib/consensus/option-pressure-study.ts";
import { publisherSecondaryStudies } from "../lib/consensus/secondary-studies.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const day="2026-12-11", target="2026-12-14", before="2026-12-13T07:25:00.000Z";
const at="2026-12-13T07:30:00.000Z", opened="2026-12-14T14:30:00.000Z";
const dates=trailingExchangeSessions("2026-08-01",day).slice(-65);
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const rows=()=>dates.map(date=>({date,putVol:40,callVol:60,putOi:300,callOi:700,iv25p:0.24,iv25c:0.2,
  skew25d:0.04,atmIv:0.2,atmIv60:0.22,atmIv90:0.25}));
function delivered(symbol:ProfileFund, series=rows()):OptionDelivery {
  const text=JSON.stringify({isPreview:false,previewReason:null,data:{ticker:symbol,window:"1y",series}});
  return {symbol,text,route:optionHistoryRoute(symbol),retrievedAt:at,sha256:hash(text)};
}
async function example(t:TestContext) {
  const root=await mkdtemp(join(tmpdir(),"tdc-profiles-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const originals=funds.map((symbol,i)=>{
    const series=rows();
    Object.assign(series[64],{putVol:i%2 ? 45:10,iv25p:0.25,skew25d:0.05});
    return delivered(symbol,series);
  });
  const reports=originals.map((doc,i)=>dailyOptionReport(doc,funds[i],day,at));
  await durableJSON(dailyOptionFile(root,day),{schemaVersion:1,reportDate:day,startedAt:before,capturedAt:at,reports},true);
  const profiles=await retainOptionWindow(root,originals,at);
  const s:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T05-19-25-787Z.json",import.meta.url),"utf8"));
  const snapshot=replaceOptionProfiles({...s,cutoff:at,issuedAt:at},profiles);
  return {root,originals,profiles,snapshot};
}

test("exact ranks handle equal ratios, exclude the four recent dates and reject partial sessions or legs",()=>{
  const a=rows();
  assert.deepEqual(profileBands(a,day),{turnover:3,skew:3,term:3});
  Object.assign(a[64],{putVol:80,callVol:120,iv25c:0.4,iv25p:0.48,skew25d:0.08,atmIv:0.4,atmIv90:0.5});
  assert.deepEqual(profileBands(a,day),{turnover:3,skew:3,term:3});
  for (let i=0;i<12;i++) a[i].putVol=15;
  for (let i=12;i<64;i++) a[i].putVol=99;
  assert.equal(profileBands(a,day).turnover,2);
  for(let i=60;i<64;i++) a[i].putVol=15;
  assert.equal(profileBands(a,day).turnover,2);
  for(const change of [{date:day},{skew25d:0.06},{putOi:-1},{putVol:0},{callVol:2.5},{atmIv:0},{iv25c:NaN}]){
    const altered=rows();
    Object.assign(altered[9],change);
    assert.throws(()=>profileBands(altered,day));
  }
  assert.throws(()=>profileBands(a.slice(1),day));
  const doc=delivered("QQQ");
  const preview=doc.text.replace('"isPreview":false','"isPreview":true');
  assert.throws(()=>dailyOptionReport({...doc,text:preview,sha256:hash(preview)},"QQQ",day,at));
  for (const patch of [{symbol:"SPY" as const},{route:"something"},{text:doc.text+" "},{retrievedAt:opened}])
    assert.throws(()=>dailyOptionReport({...doc,...patch},"QQQ",day,at));
});

test("all five windows are immutable, private, relative to their own history and expire on the next trading date",async t=>{
  const {root,profiles,originals,snapshot}=await example(t);
  assert.equal(profiles.length,5);
  for (const [i,s] of profiles.entries()) {
    assert.equal(s.id,profileId(funds[i]));
    validateSourceCitation(s.source.url);
    assert.deepEqual(s.series,[{date:day,value:i%2?5:1}]);
    assert.deepEqual(s.scores,{daily:null,weekly:null,monthly:null});
    assert.deepEqual(s.directionalInstruments,[]);
    assert.doesNotMatch(JSON.stringify(s),/putVol|skew25d|api_key|iv25c|\.json/);
  }
  await verifyOptionOriginals(root,snapshot.signals,at);
  assert.deepEqual(await optionProfiles(root,before),[]);
  assert.deepEqual(await optionProfiles(root,opened),profiles);
  assert.deepEqual(await optionProfiles(root,"2026-12-15T13:00:00.000Z"),[]);
  assert.throws(()=>validateOptionProfiles(profiles.slice(1),at));
  assert.throws(()=>validateOptionProfiles(profiles,before));
  assert.throws(()=>validateOptionProfiles(profiles,"2026-12-15T13:00:00.000Z"));
  await assert.rejects(retainOptionWindow(root,originals,at),/EEXIST/);
  const changed=rows();changed[64].putVol=99;
  await assert.rejects(retainOptionWindow(root,[delivered("SPY",changed),...originals.slice(1)],at),/original session/);
  const forged=structuredClone(profiles);
  forged[0].scores.daily=1;
  assert.throws(()=>validateOptionProfiles(forged,at));
  const resealed=profiles.map(s=>({...s,source:{...s.source,sha256:"a".repeat(64)}}));
  await assert.rejects(verifyOptionOriginals(root,resealed,at),/original delivery/);
  const cleared=replaceOptionProfiles(snapshot,[]);
  assert.ok(!cleared.signals.some(hasProfiles));
  assert.equal(cleared.signals.filter(r=>r.id==="options-chain").length,1);
  const file=join(root,".consensus/private-sentisense/option-windows-v1",day+".json");
  assert.equal((await stat(file)).mode & 0o777,0o600);
  await chmod(file,0o644);
  await assert.rejects(optionProfiles(root,at),/owner-only/);
});

test("four preregistered contrasts require a new sealed window and a real morning witness",async t=>{
  const {root,snapshot}=await example(t);
  assert.equal(publisherSecondaryStudies.find(s=>s.name==="option-pressure")?.study,optionPressureStudy);
  assert.equal((await optionPressureInput(root,snapshot,target,at)).reason,"clock");
  assert.equal((await optionPressureInput(root,snapshot,"2026-12-15",before)).reason,"clock");
  assert.equal((await optionPressureInput(root,snapshot,"2026-12-13",before)).reason,"calendar");
  assert.equal((await optionPressureInput(root,{...snapshot,signals:[]},target,before)).reason,"missing");
  const panel=await optionPressureInput(root,snapshot,target,before);
  assert.equal(panel.reason,null);
  assert.deepEqual(panel.points.map(p=>[p.instrument,p.candidate,p.control]),
    [["QQQ",-2,-2],["IWM",2,-2],["DIA",-2,-2],["TLT",2,-2]]);
  assert.ok(panel.points.every(p=>p.observedThrough===at && p.sourceSeal.length===64));
  assert.equal(await optionPressureStudy.registration(root),null);
  t.mock.timers.enable({apis:["Date"],now:Date.parse(before)});
  await optionPressureStudy.register(root);
  assert.equal((await optionPressureStudy.status(root,false)).cohorts.length,4);
  assert.deepEqual(await optionPressureStudy.enroll(root,target,snapshot.id),{status:"outside_preopen",enrolled:0});
});

test("new comparisons only fill missing cells and never replace original OPRA pairs, term spreads or votes",async t=>{
  const {snapshot}=await example(t);
  snapshot.signals.push(targetBreadth([3,1,0],"2026-12-11T19:00:00.000Z",{sha256:"b".repeat(64),retrievedAt:at}));
  const panel=(fund:ProfileFund,at?:string)=>directionalPanel(snapshot,fund,at);
  assert.deepEqual(funds.map(f=>panel(f).find(r=>r.id==="options")?.rule),
    ["spx-term-band","matched-options-volume","matched-options-volume","relative-option-turnover","relative-option-turnover"]);
  for(const sym of ["DIA","TLT"] as const){
    const result=panel(sym,opened).find(r=>r.id==="options")!;
    assert.equal(result.kind,"observed");
    assert.equal(result.score,sym==="TLT"?1:-1);
    assert.equal(panel(sym,"2026-12-15T14:30:00.000Z").find(r=>r.id==="options")?.score,null);
  }
  for(const fund of funds) {
    const analyst=panel(fund,opened).find(r=>r.id==="analysts")!;
    assert.equal(analyst.score,fund==="SPY"||fund==="QQQ" ? 1 : null);
    assert.equal(panel(fund,"2026-12-15T14:30:00.000Z").find(r=>r.id==="analysts")?.score,null);
  }
});

test("four aligned fund profiles preserve a market comparison if its term source is absent",async t=>{
  const {withDailyBreadth}=await import("../lib/consensus/daily-rule-breadth.ts");
  const {snapshot}=await example(t);
  const noIndex={...snapshot,signals:snapshot.signals.filter(r=>r.id!=="market-history-iv-spx-term")};
  const market=(s:Snapshot,when?:string)=>directionalPanel(s,"MARKET",when).find(r=>r.id==="options")!;
  assert.equal(market(noIndex).score,null);
  const checked=withDailyBreadth(noIndex);
  const item=market(checked);
  assert.equal(item.rule,"equity-option-turnover");
  assert.equal(item.kind,"observed");
  assert.equal(item.score,0);
  assert.equal(market(checked,opened).score,0);
  assert.equal(market(checked,"2026-12-15T14:30:00.000Z").score,null);
  assert.equal(market({...checked,signals:checked.signals.filter(s=>s.id!==profileId("QQQ"))}).score,null);
  const forged=structuredClone(checked);
  forged.signals.find(s=>s.id==="daily-option-equity-breadth")!.series[0].value++;
  assert.equal(market(forged).score,null);
  assert.equal(market(withDailyBreadth(snapshot)).rule,"spx-term-band");
});

async function saveRevisionBatch(root:string,stamp:string,series:(fund:ProfileFund)=>ReturnType<typeof rows>,full=true) {
  const original=funds.map(symbol=>({...delivered(symbol,series(symbol)),retrievedAt:stamp}));
  const date=series("SPY").at(-1)!.date;
  const reports=original.map((doc,i)=>dailyOptionReport(doc,funds[i],date,stamp));
  await durableJSON(dailyOptionFile(root,date),{schemaVersion:1,reportDate:date,startedAt:stamp,capturedAt:stamp,reports},true);
  if (full) await retainOptionWindow(root,original,stamp);
}

test("option revisions preserve the issued history, report incomplete comparisons, and exclude the four intervening sessions",async t=>{
  const {root,snapshot}=await example(t);
  const empty=await archivedOptionUpdates(root,snapshot);
  assert.equal(empty?.checked,0);
  assert.match(renderOptionRevisions(empty),/No earlier captures/);
  assert.equal(await reviewOptionUpdates(root,before),null);
  const clock=day+"T12:00:00.000Z";
  await saveRevisionBatch(root,clock,f=>{
    const a=rows().slice(0,-1);
    if(f==="TLT") a[63].putVol++;
    return a;
  },false);
  const earlier=await readFile(dailyOptionFile(root,dates[63]),"utf8");
  const r=await archivedOptionUpdates(root,snapshot);
  assert.equal(r?.checked,5);
  assert.equal(r?.referenceSessions,0);
  assert.equal(r?.unavailable,1);
  assert.deepEqual(r?.changes,[{fund:"TLT",date:dates[63],fields:["putVol"],reference:false,
    basis:"unavailable",bandsChanged:null,turnoverSideChanged:null}]);
  assert.deepEqual(r?.latestBandChanges,[]);
  assert.equal(r?.marketSideChanged,false);
  assert.match(renderOptionRevisions(r),/Earlier rank unavailable/);
  assert.equal(await readFile(dailyOptionFile(root,dates[63]),"utf8"),earlier);
  assert.deepEqual(await optionProfiles(root,at),snapshot.signals.filter(hasProfiles));
  const forged=structuredClone(snapshot);
  for (const signal of forged.signals.filter(hasProfiles)) signal.source.sha256="1".repeat(64);
  await assert.rejects(archivedOptionUpdates(root,forged),/original delivery/);
});

test("a retained prior window catches a changed benchmark even when the latest observation itself did not change",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-prior-window-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const all=trailingExchangeSessions("2026-08-01",day).slice(-66).map(date=>({...rows()[0],date}));
  const clock=day+"T12:00:00.000Z";
  await saveRevisionBatch(root,clock,f=>all.slice(0,-1).map((r,i)=>f==="SPY" && i<60?{...r,putVol:80}:r));
  await saveRevisionBatch(root,at,()=>all);
  const r=await reviewOptionUpdates(root,at);
  assert.equal(r?.fullWindows,5);
  assert.deepEqual(r?.changes,[{fund:"SPY",date:dates[63],fields:[],reference:false,
    basis:"original window",bandsChanged:["turnover"],turnoverSideChanged:true}]);
  assert.equal(r?.marketSideChanged,false);
  assert.match(renderOptionRevisions(r),/Compared both complete histories/);
  await rm(dailyOptionFile(root,dates[63]));
  await assert.rejects(reviewOptionUpdates(root,at),/original daily/);
});

test("restoring a first reading can flip the latest side, with TLT excluded from the market rule",async t=>{
  for (const fund of ["SPY","TLT"]) {
    const root=await mkdtemp(join(tmpdir(),"tdc-option-impact-"));
    t.after(()=>rm(root,{force:true,recursive:true}));
    const all=trailingExchangeSessions("2026-04-01",day).slice(-129).map(date=>({...rows()[0],date}));
    for(let i=0;i<60;i++) all[i+64].putVol=i<23?10:i===23?40:50;
    const first=dates[24]+"T12:00:00.000Z";
    await saveRevisionBatch(root,first,f=>all.slice(0,88).map((r,i)=>f!==fund?{...r,putVol:40}:i===87?{...r,putVol:10}:r),false);
    await saveRevisionBatch(root,at,f=>all.map(r=>f===fund?r:{...r,putVol:40}));
    const r=await reviewOptionUpdates(root,at);
    assert.equal(r?.referenceSessions,1);
    assert.equal(r?.fullWindows,0);
    assert.equal(r?.changes.length,1);
    assert.equal(r?.changes.find(c=>c.fund===fund)?.basis,"later benchmark");
    assert.deepEqual(r?.latestBandChanges,[{fund,bands:["turnover"]}]);
    assert.deepEqual(r?.latestSideChanges,[fund]);
    assert.equal(r?.marketSideChanged,fund==="SPY");
    assert.doesNotMatch(JSON.stringify(r),/("putVol":|capturedAt|sha256|callVol":)/);
  }
});

async function visitRoot(t:TestContext) {
  const root=await mkdtemp(join(tmpdir(),"tdc-option-restart-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const base=join(root,".consensus/private-sentisense");
  const daily=dailyOptionFile(root,day), window=join(base,"option-windows-v1",day+".json");
  const pending=join(base,"option-recovery-v1",day+".json");
  const originals=funds.map(symbol=>delivered(symbol));
  const summary={schemaVersion:1,reportDate:day,startedAt:before,capturedAt:at,
    reports:originals.map((doc,i)=>dailyOptionReport(doc,funds[i],day,at))};
  const restart="2026-12-14T12:48:00.000Z";
  return {root,originals,summary,daily,window,pending,restart};
}

for(const point of ["before summary","between receipts","before cleanup"] as const)
  test("options restart "+point+" keeps all five original acquisition times and never reissues a request",async t=>{
    const fixture=await visitRoot(t);
    const {root,originals,summary,daily,window,pending,restart}=fixture;
    const network=t.mock.method(globalThis,"fetch",async()=>{throw Error("No network");});
    assert.equal((await optionVisitStatus(root,at)).status,"missing");
    await stageOptionVisit(root,before,originals,at);
    assert.equal((await stat(pending)).mode&0o777,0o600);
    await assert.rejects(stageOptionVisit(root,before,originals,at),{code:"EEXIST"});
    if (point!=="before summary") await durableJSON(daily,summary,true);
    if (point==="before cleanup") await retainOptionWindow(root,originals,at);
    const previous=await readFile(pending,"utf8");
    assert.equal((await optionVisitStatus(root,restart)).status,"recovery_pending");
    assert.equal(await readFile(pending,"utf8"),previous);
    assert.equal(await resumeOptionVisit(root,restart),true);
    assert.equal(await resumeOptionVisit(root,restart),false);
    assert.deepEqual(await optionVisitStatus(root,restart),
      {reportDate:day,symbols:funds,status:"retained",capturedAt:at,profiles:5,verifiedAt:at});
    assert.deepEqual(JSON.parse(await readFile(daily,"utf8")),summary);
    assert.deepEqual(JSON.parse(await readFile(window,"utf8")).packet.originals,originals);
    assert.equal((await stat(window)).mode&0o777,0o600);
    await assert.rejects(stat(pending),{code:"ENOENT"});
    assert.equal(network.mock.callCount(),0);
  });

test("a partial or inconsistent set cannot publish either half",async t=>{
  const {root,originals,summary,daily,window,pending,restart}=await visitRoot(t);
  const bad=rows();
  bad[6].iv25c=1;
  for(const examples of [
    originals.slice(1),[originals[1],...originals.slice(1)],[delivered(funds[0],bad),...originals.slice(1)],
    [{...originals[0],unexpected:"private"},...originals.slice(1)],
    [{...originals[0],sha256:"0".repeat(64)},...originals.slice(1)],
  ]) await assert.rejects(stageOptionVisit(root,before,examples,at));
  await assert.rejects(stageOptionVisit(root,"2026-12-13T07:24:59.999Z",originals,at));
  await assert.rejects(stat(pending),{code:"ENOENT"});
  await assert.rejects(stat(daily),{code:"ENOENT"});
  await stageOptionVisit(root,before,originals,at);
  const journal=JSON.parse(await readFile(pending,"utf8"));
  await durableJSON(pending,{...journal,sha256:"0".repeat(64)});
  await assert.rejects(resumeOptionVisit(root,restart),/Damaged/);
  await durableJSON(pending,journal);
  await durableJSON(daily,{...summary,startedAt:at},true);
  await assert.rejects(resumeOptionVisit(root,restart),/Conflicting/);
  await assert.rejects(stat(window),{code:"ENOENT"});
  assert.deepEqual(JSON.parse(await readFile(pending,"utf8")),journal);
});

test("legacy daily-only data cannot pass or be silently replaced by a resumed supplemental visit",async t=>{
  const {root,originals,summary,daily,restart}=await visitRoot(t);
  await durableJSON(daily,summary,true);
  const first=await readFile(daily);
  assert.equal(await resumeOptionVisit(root,restart),false);
  assert.equal((await optionVisitStatus(root,restart)).status,"summary_only");
  const later="2026-12-14T05:05:00.000Z";
  const updated=originals.map(doc=>({...doc,retrievedAt:later}));
  await stageOptionVisit(root,"2026-12-14T05:04:10.000Z",updated,later);
  await rm(daily);
  await assert.rejects(resumeOptionVisit(root,restart),/missing or changed/);
  await durableJSON(daily,summary,true);
  assert.equal(await resumeOptionVisit(root,restart),true);
  assert.deepEqual(await readFile(daily),first);
  assert.deepEqual(await optionVisitStatus(root,restart),
    {reportDate:day,symbols:funds,status:"retained",capturedAt:at,profiles:5,verifiedAt:later});
});
