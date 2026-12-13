import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {applyScoringPolicy,calculateConsensus} from "../lib/consensus/engines/v2.ts";
import {freezeConsensus} from "../lib/consensus/as-issued.ts";
import {nyFedReverseRepo,reverseRepoURL} from "../lib/consensus/fed-market-data.ts";
import {repoOriginalId,repoUseId,repoUseSignal,repoUseInput} from "../lib/consensus/repo-use.ts";
import {retainRepoOriginal,verifyRepoUseOriginal,withRepoUse} from "../lib/consensus/repo-use-source.ts";
import {dailyPoint,dailyReleaseAfter} from "../lib/consensus/daily-rule-features.ts";
import {verifyDailyPoint} from "../lib/consensus/daily-rule-trials.ts";
import {validateSnapshot} from "../lib/consensus/history.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const target="2026-12-14",prior="2026-12-11",at="2026-12-13T12:00:00.000Z";
const open="2026-12-14T14:30:00.000Z",url=reverseRepoURL("2026-12-13");
async function sample(){
  const old:Snapshot=JSON.parse(await readFile("public/consensus/2026-12-13T05-19-25-787Z.json","utf8"));
  return applyScoringPolicy({...old,cutoff:at,issuedAt:at,id:at.replace(/[:.]/g,"-"),consensus:undefined,forecasts:undefined});
}
const total=(s:Snapshot)=>s.signals.find(r=>r.id===repoOriginalId)!;
const op=(date:string,value:number,n:number)=>({
  operationDate:date,settlementDate:date,auctionStatus:"Results",operationType:"Reverse Repo",operationMethod:"Fixed Rate",
  term:"Overnight",totalAmtAccepted:value,totalAmtSubmitted:value,participatingCpty:n,acceptedCpty:n,lastUpdated:date+" 13:15:05",
  details:[{securityType:"Treasury",amtAccepted:value}],note:"",
});
function receipt(n=3){
  const first=op("2026-12-10",300_000_000,5),second=op(prior,210_000_000,n);
  const text=JSON.stringify({repo:{operations:[second,{...second,note:"Small value exercise"},first]}});
  return {text,retrievedAt:at,sha256:createHash("sha256").update(text).digest("hex")};
}
test("overnight intensity requires two matched dates, nonzero participants and separate TLT scope",async()=>{
  const b=await sample(),raw=total(b);
  for(const bad of [[0,1],[1,.2],[2,3,4],[3],[1001,1001]])assert.throws(()=>repoUseSignal(raw,bad,at));
  assert.throws(()=>repoUseSignal({...raw,directionalInstruments:["TLT"]},[4,5],at));
  const stale=structuredClone(raw);
  stale.series.at(-2)!.date="2026-12-09";
  assert.throws(()=>repoUseSignal(stale,[3,4],at));
  const s=repoUseSignal(raw,[16,2],at);
  const issued=freezeConsensus({...b,signals:[...b.signals,s]});
  validateSnapshot(issued);
  const p=dailyPoint(issued,"bond-repo-use","TLT",target)!;
  assert.equal(p.candidate,-1);
  assert.deepEqual(p.inputs,[repoOriginalId,repoUseId]);
  assert.equal(dailyPoint(issued,"bond-repo-use","SPY",target),null);
  assert.equal(dailyPoint(issued,"bond-repo-use","TLT","2026-12-15"),null);
  assert.equal(dailyReleaseAfter(issued,p,"2026-12-11T15:00:00.000Z"),false);
  assert.equal(issued.consensus?.find(c=>c.instrument==="TLT"&&c.horizon==="daily")?.score,
    calculateConsensus(b.signals,"TLT","daily",at).score);
  s.series[0].value=0;
  assert.equal(repoUseInput(issued,prior,open),null);
  assert.throws(()=>validateSnapshot(issued));
});

test("the private operation, participant counts and delivery clock must reproduce, even after a cosmetic rebuild",async()=>{
  const root=await mkdtemp(join(tmpdir(),"repo-counterparties-"));
  try{
    const base=await sample();
    const doc=receipt();
    const raw=total(base),result=nyFedReverseRepo(doc.text,at);
    raw.source.sha256=doc.sha256;raw.source.retrievedAt=at;raw.source.releasedAt=result.releasedAt;
    raw.series=result.series;
    assert.ok(!(await withRepoUse(root,base)).signals.some(s=>s.id===repoUseId));
    await assert.rejects(retainRepoOriginal(root,url+"&x=1",doc));
    await assert.rejects(retainRepoOriginal(root,url,{...doc,text:doc.text+" "}));
    await retainRepoOriginal(root,url,doc);
    const issued=await withRepoUse(root,base);
    const p=dailyPoint(issued,"bond-repo-use","TLT",target)!;
    assert.equal(p.candidate,-1);
    assert.deepEqual(issued.signals.at(-1)?.series.map(r=>r.value),[60,70]);
    await verifyDailyPoint(root,issued,p);
    await verifyRepoUseOriginal(root,issued.signals,at);
    const changed=await withRepoUse(root,issued);
    assert.deepEqual(changed,issued);
    changed.signals[changed.signals.length-1]=repoUseSignal(raw,[5,4],at);
    assert.equal(repoUseInput(changed,prior,open)?.candidate,1);
    await assert.rejects(verifyRepoUseOriginal(root,changed.signals,at));
    raw.source.retrievedAt="2026-12-13T11:59:59.999Z";
    assert.ok(!(await withRepoUse(root,issued)).signals.some(s=>s.id===repoUseId));
  }finally{await rm(root,{recursive:true,force:true});}
});
