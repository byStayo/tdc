import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {chmod,mkdir,mkdtemp,readFile,rm,stat,symlink,unlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {renderCloseHtml,saveClosingPage,savedClosingCardAt} from "../lib/consensus/close-scorecard-report.ts";
import {privateScorecard,readingResult,withPublishedDays,type ScorecardInputs} from "../lib/consensus/close-scorecard.ts";
import {dailySessionOutcomes} from "../lib/consensus/outcome-coverage-audit.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const asOf="2026-12-15T22:10:00.000Z";
const day="2026-12-14",latest="2026-12-15";
const load=(id:string):Snapshot=>JSON.parse(readFileSync("public/consensus/"+id+".json","utf8"));
function study(){
  const calls:string[]=[];
  const snapshots=[load("2026-12-14T13-27-52-107Z"),load("2026-12-15T12-53-18-971Z")];
  const source:ScorecardInputs={asOf,snapshots,reservations:[],checkedDates:[day],
    witness:async({session,edition})=>{
      calls.push("witness-"+session);
      return {observedAt:edition.issuedAt,check:session===latest?undefined:{
        checkedAt:"2026-12-15T11:00:00.000Z",verified:["SPY"],eligible:["SPY"]}};
    },
    replay:async({session,edition})=>{
      calls.push("read-"+session);
      const result=dailySessionOutcomes(snapshots,[],session,edition.engineVersion,{asOf,ledgerObservedAt:asOf});
      result.eligibleOutcomes=1;
      const sample=result.funds[0];
      Object.assign(sample,{actualDirection:"up",status:"resolved",returnPct:3.1415926535});
      return result;
    }};
  return {source,calls};
}

test("partial close is scored only against verified originals and the pending date gets no outcomes",async()=>{
  const {source,calls}=study();
  const result=await privateScorecard(source);
  assert.deepEqual(calls,["witness-"+latest,"witness-"+day,"read-"+day]);
  assert.equal(result.verified,1);
  assert.deepEqual(result.dates.map(d=>[d.session,d.verified]),[[latest,0],[day,1]]);
  assert.equal(result.families.length,15);
  assert.equal(result.families.find(f=>f.id==="social")!.paired,0);
  const row=result.dates[1].rows[0];
  assert.equal(row.call,"withheld");assert.equal(row.publishedMatch,null);
  assert.equal(row.actual,"up");assert.equal(row.matches,row.balance.positive);
  assert.equal(row.paired,row.balance.positive+row.balance.negative);
  assert.equal(row.paired,row.baseline);
  assert.equal(result.dates.flatMap(d=>d.rows).filter(r=>r.paired).length,1);
  for(const day of result.dates)for(const fund of day.rows) {
    assert.equal(fund.cells.length,15);
    assert.equal(fund.cells.find(c=>c.id==="social")?.result,"missing");
    if(!fund.actual)assert.ok(fund.cells.every(c=>!["match","miss"].includes(c.result)));
  }
  assert.doesNotMatch(JSON.stringify(result),/returnPct|3\.14159|\.consensus|proofDigest|author|participant/i);
});

test("score uses the same eligible rows for signs and always-up, and no implied tie rule for published calls",()=>{
  assert.deepEqual([readingResult(null,null),readingResult(0,"up"),readingResult(1,null)],["missing","neutral","pending"]);
  assert.equal(readingResult(-1,"up"),"miss");
  assert.equal(readingResult(-1,"flat"),"match");
  assert.equal(readingResult(1,"down"),"miss");
  assert.equal(readingResult(1,"flat"),"miss");
});

test("a protected interval on any fund vetoes reading the day, including a missing ETF",async()=>{
  for(const consumed of [true,false]){
    const {source,calls}=study();
    source.reservations=[{instrument:"TLT",horizon:"monthly",consumedThrough:consumed?asOf:"2026-11-01T00:00:00.000Z",
      testWindows:consumed?[]:[{issuedAt:source.snapshots[0].issuedAt,labelKnownAt:asOf}]}] as ScorecardInputs["reservations"];
    await assert.rejects(privateScorecard(source),/protected/);
    assert.equal(calls.filter(c=>c.startsWith("read-")).length,0);
  }
  const {source,calls}=study();
  source.snapshots.unshift(...Array.from({length:298},(_,i)=>{
    const stamp=new Date(Date.parse("2026-11-01T12:00:00Z")+i*1000).toISOString();
    return {...source.snapshots[0],issuedAt:stamp,id:stamp.replace(/[:.]/g,"-")};
  }));
  await assert.rejects(privateScorecard(source),/protected/);
  assert.ok(calls.every(c=>!c.startsWith("read-")));
});

test("late, absent, duplicate, future, wrong-engine or ineligible certificates cannot open any outcome",async()=>{
  for (const change of [
    (s:ScorecardInputs)=>{s.checkedDates.push(day);},
    (s:ScorecardInputs)=>{s.checkedDates.push("2026-11-27");},
    (s:ScorecardInputs)=>{s.asOf="2026-12-14T21:00:00.000Z";},
    (s:ScorecardInputs)=>{s.snapshots[0].engineVersion="ineligible";},
    (s:ScorecardInputs)=>{s.witness=async()=>null;},
    (s:ScorecardInputs)=>{const load=s.witness;s.witness=async d=>({...((await load(d))!),observedAt:d.session+"T14:30:00.000Z"});},
    (s:ScorecardInputs)=>{const load=s.witness;s.witness=async d=>{
      const value=await load(d);if(value?.check)value.check.eligible=[];return value;
    };},
  ]){
    const {source,calls}=study();change(source);
    await assert.rejects(privateScorecard(source));
    assert.ok(calls.every(c=>!c.startsWith("read-")));
  }
});

test("a contradictory move, extra result, changed edition, wrong eligibility or post-check revision fails closed",async()=>{
  for(const mutate of [
    {actualDirection:"down"},{returnPct:NaN},{returnPct:-100},{status:"pending"},
    {asIssuedCall:"down"},{directionCorrect:true},{inputEligible:false},{instrument:"DIA"},
  ]){
    const {source}=study(),load=source.replay;
    source.replay=async d=>{const r=await load(d);Object.assign(r.funds[0],mutate);return r;};
    await assert.rejects(privateScorecard(source));
  }
  for(const mutate of [{edition:"other"},{eligibleOutcomes:2},{asOf:"2026-12-15T23:00:00.000Z"}]){
    const {source}=study(),load=source.replay;
    source.replay=async d=>Object.assign(await load(d),mutate);
    await assert.rejects(privateScorecard(source));
  }
});

test("the published identity index adds status without supplying or replacing private results",async()=>{
  const {source}=study();
  const report=await privateScorecard(source);
  const original=structuredClone(report);
  const item={snapshotId:report.dates[1].edition,horizon:"daily",instrument:"QQQ",engineVersion:source.snapshots[0].engineVersion};
  const output=withPublishedDays(report,[item,{...item,horizon:"weekly",instrument:"SPY"}]);
  assert.deepEqual(report,original);
  assert.deepEqual(output.settlements,[{session:latest,settled:[]},{session:day,settled:["QQQ"]}]);
  assert.deepEqual(output.dates,original.dates);
  assert.deepEqual(output.families,original.families);
  assert.throws(()=>withPublishedDays(report,[item,item]));
  assert.throws(()=>withPublishedDays(report,[{...item,engineVersion:"consensus-rules-0.0.1"}]));
  assert.throws(()=>withPublishedDays(report,[{...item,returnPct:.1}]));
});

const template=readFileSync("lib/consensus/close-scorecard.html","utf8");
test("the offline comparison embeds only approved fields and escapes HTML",async()=>{
  const data=await privateScorecard(study().source);
  const label="</script><script>$&";
  data.families[0]={...data.families[0],label};
  const html=renderCloseHtml(template,data);
  assert.equal(html.split("<script>").length,2);
  assert(!html.includes(label));
  assert.match(html,/script-src 'sha256-[a-zA-Z0-9+/]+=*'/);
  assert(!html.includes("3.1415926535"));
  assert.deepEqual(JSON.parse(html.split('id="evidence">')[1].split("</script>")[0]),data);
  Object.assign(data.dates[0].rows[0],{returnPct:0});
  assert.throws(()=>renderCloseHtml(template,data),/Unexpected field/);
});

test("verify replays without writing and rejects stale, changed or unsafe private pages",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-close-check-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,".consensus/private-research"),{recursive:true,mode:0o700});
  const data=await privateScorecard(study().source);
  const {file}=await saveClosingPage(root,template,data,false);
  const original=await readFile(file,"utf8");
  await mkdir(join(root,"lib/consensus"),{recursive:true});
  await writeFile(join(root,"lib/consensus/close-scorecard.html"),template);
  assert.equal(await savedClosingCardAt(root,asOf),asOf);
  assert.equal(await savedClosingCardAt(root,"2026-12-15T22:05:00.000Z"),null);
  const metadata=await stat(file);
  assert.equal(metadata.mode&0o777,0o600);
  const later={...data,asOf:"2026-12-15T22:20:00.000Z"};
  assert.deepEqual((await saveClosingPage(root,template,later,true)).data,data);
  assert.equal((await stat(file)).mtimeMs,metadata.mtimeMs);
  await assert.rejects(saveClosingPage(root,template,{...later,verified:0},true),/Stale/);
  await assert.rejects(saveClosingPage(root,template,{...later,asOf:"2026-12-15T22:05:00.000Z"},true),/Stale/);
  await writeFile(file,original+"oops");
  assert.equal(await savedClosingCardAt(root,asOf),null);
  await assert.rejects(saveClosingPage(root,template,later,true),/Stale/);
  await writeFile(file,"other page");
  await assert.rejects(saveClosingPage(root,template,later,false),/Unrecognized/);
  await chmod(file,0o644);
  await assert.rejects(saveClosingPage(root,template,later,false),/Unsafe/);
  await unlink(file);
  await symlink(join(root,"elsewhere"),file);
  await assert.rejects(saveClosingPage(root,template,later,false),/Unsafe/);
});
