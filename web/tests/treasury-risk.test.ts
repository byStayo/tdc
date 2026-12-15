import {strict as assert} from "node:assert";
import {test} from "node:test";
import {readFile,mkdtemp,writeFile,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {privateStudyPacket} from "../lib/consensus/private-study-packet.ts";
import {renderRateReview} from "../lib/consensus/private-treasury-risk.ts";
import {alignNominalYields,issuedYieldMovement,measureYieldMovement,type NominalCurve} from "../lib/consensus/treasury-rate-risk.ts";
import {largeMove,riskInputs,riskFolds,scoreRisk,priorCurves,riskBound} from "../lib/consensus/treasury-risk-study.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

function ramp(){
  return Array.from({length:81},(_,i):NominalCurve=>{
    const date=new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10);
    const delta=i<=60?i:60-2*(i-60);
    return [date,100+delta,200+delta,300+delta];
  });
}

test("adjacent rate windows share one level, no change, and use all three maturities equally",()=>{
  const sample=ramp();
  const metric=measureYieldMovement(sample);
  assert.equal(metric.recentBp,2);
  assert.equal(metric.priorBp,1);
  assert.equal(metric.logRatio,Math.log(2));
  assert.equal(metric.tenChange,-2);
  sample[80][3]+=2;
  assert.equal(measureYieldMovement(sample).recentBp,Math.sqrt(236/60));
  assert.throws(()=>priorCurves(sample));
});

test("misaligned Treasury series and incomplete or constant windows are rejected",()=>{
  const points=ramp().map(([date,v])=>({date,value:v/100}));
  const good=alignNominalYields({DGS2:points,DGS10:points,DGS30:points});
  assert.equal(good.length,81);
  assert.throws(()=>alignNominalYields({DGS2:points,DGS10:points.slice(1),DGS30:points}));
  assert.throws(()=>alignNominalYields({DGS2:points,DGS10:points.toReversed(),DGS30:points}));
  assert.throws(()=>alignNominalYields({DGS2:points,DGS10:points.map(p=>({...p,value:.123})),DGS30:points}));
  assert.throws(()=>measureYieldMovement(good.slice(1)));
  assert.throws(()=>measureYieldMovement(good.map(row=>[row[0],1,2,3])));
  good[60][0]=good[59][0];
  assert.throws(()=>measureYieldMovement(good));
});

test("the issued calculation rejects stale, mixed, late, missing or redirected deliveries",async()=>{
  const issue:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-15T12-53-18-971Z.json",import.meta.url),"utf8"));
  assert.equal(issuedYieldMovement(issue).through,"2026-12-14");
  const copy=()=>structuredClone(issue);
  for(const patch of [
    {retrievedAt:issue.issuedAt},{url:"https://example.org/"},{sha256:"0".repeat(64)},
    {observedAt:"2026-12-11"}
  ]) {
    const s=copy();
    Object.assign(s.signals.find(r=>r.id==="fred-DGS2")!.source,patch);
    assert.throws(()=>issuedYieldMovement(s));
  }
  const gap=copy();
  for(const r of gap.signals.filter(r=>/^fred-DGS/.test(r.id)))r.series.splice(-5,1);
  assert.throws(()=>issuedYieldMovement(gap));
  const late=copy();
  late.issuedAt="2026-12-15T14:30:00.000Z";
  assert.throws(()=>issuedYieldMovement(late));
});

test("outcomes include both exact 1% boundaries and ignore decimal noise",()=>{
  assert.ok(largeMove(19.8,19.602));
  assert.ok(largeMove(19.8,19.998));
  assert.ok(!largeMove(19.8,19.60200001));
  assert.ok(!largeMove(19.8,19.99799999));
  assert.ok(!largeMove(200,200));
  assert.throws(()=>largeMove(0,1));
  assert.throws(()=>largeMove(10,NaN));
});

test("control inputs end two ETF sessions before entry and never use the target",()=>{
  const prices=Array.from({length:23},(_,i)=>({open:100,close:i%2?99:101}));
  const v=riskInputs(21,prices,-4,.1);
  assert.equal(v[0],.5); assert.ok(Math.abs(v[1]-1)<1e-10);
  assert.deepEqual(v.slice(2),[-4,4,.1]);
  for(const i of [20,21,22])prices[i].close=200;
  assert.deepEqual(riskInputs(21,prices,-4,.1),v);
  prices[19].close=200;
  assert.notDeepEqual(riskInputs(21,prices,-4,.1),v);
  assert.throws(()=>riskInputs(20,prices,-4,.1));
});

test("all 36 fits retain one full gap and each date is forecast exactly once",()=>{
  const windows=riskFolds();
  assert.equal(windows.length,36);
  assert.equal(windows[0].train,400);
  assert.ok(windows.every(w=>w.start===w.train+1&&w.end===w.start+20));
  const dates=windows.flatMap(w=>Array.from({length:20},(_,i)=>w.start+i));
  assert.deepEqual(dates,Array.from({length:720},(_,i)=>i+401));
});

test("identical predictions tie, withhold a pass and reject mismatched controls",()=>{
  const a=new Array(720).fill(.5),actual=a.map((_,i)=>i%2);
  const row={fund:"TLT" as const,predictions:{actual,control:a,extended:a,frequency:a}};
  const result=scoreRisk([row]);
  assert.equal(result.passed,false);
  assert.equal(result.brier,.25);
  assert.equal(result.correct,360);
  assert.ok(result.comparisons.every(r=>r.lower===0&&r.gain===0));
  assert.throws(()=>scoreRisk([row,row]));
  assert.throws(()=>riskBound(a.slice(1)));
  row.predictions.extended=[...a,NaN];
  assert.throws(()=>scoreRisk([row]));
});
test("a pinned private report displays only the selected original and verifies all dependencies",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-rate-window-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const pins:Record<string,string>={};
  for (const file of ["comparison.json","score.json"]) {
    const bytes=JSON.stringify({file});
    await writeFile(join(root,file),bytes,{mode:0o600});
    pins[file]=createHash("sha256").update(bytes).digest("hex");
  }
  assert.deepEqual(await privateStudyPacket(root,pins),{file:"comparison.json"});
  assert.deepEqual(await privateStudyPacket(root,pins,"score.json"),{file:"score.json"});
  assert.equal(await privateStudyPacket(root,pins,"other.json"),"review");
  await writeFile(join(root,"comparison.json"),"{}");
  assert.equal(await privateStudyPacket(root,pins,"score.json"),"review");
  assert.equal(renderRateReview({current:null,study:null}),"");
  const html=renderRateReview({current:null,study:"review"});
  assert.match(html,/Verify the saved historical comparison/);
  assert.doesNotMatch(html,/<table|class="rate-pair"/);
});
