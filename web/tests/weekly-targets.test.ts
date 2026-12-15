import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {asIssuedConsensus} from "../lib/consensus/as-issued.ts";
import {inputReceipts} from "../lib/consensus/input-receipts.ts";
import {observationDigest} from "../lib/consensus/history.ts";
import {ANALYST_NAMES} from "../lib/consensus/issuer-analyst.ts";
import {attachWeeklyTargets,compareWeeklyTargets,verifyWeeklyTargetSources,weeklyGaps} from "../lib/consensus/weekly-target-source.ts";
import {validateWeeklyTargets,weeklyTargetWindow,weeklyTargetReading,weeklyTargetScore} from "../lib/consensus/weekly-targets.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const cutoff="2026-12-15T18:00:00.000Z";
const base:Snapshot=JSON.parse(readFileSync(new URL("../public/consensus/2026-12-15T12-53-18-971Z.json",import.meta.url),"utf8"));
const daily:Snapshot={...base,signals:base.signals.filter(s=>s.family==="analysts"),cutoff,issuedAt:cutoff,tltChartCurrency:undefined};
const gap={...daily,signals:daily.signals.filter(s=>s.instruments.includes("TLT"))};
const w=weeklyTargetWindow(cutoff)!;
const copies=w.days.map((day,i)=>({edition:day+"T12-30-00-000Z",confirmedAt:day+"T12:35:00.000Z",
  retrievedAt:day+"T12:00:00.000Z",sha256:(i ? "a" : "b").repeat(64)}));
const point=(snapshotDate:string,targetMean:number,numberOfAnalysts:number)=>({snapshotDate,numberOfAnalysts,
  observedAt:snapshotDate+"T13:00:00Z",targetMean,targetLow:20,targetHigh:200});
function sample(i:number) {
  return {copy:copies[i],ends:ANALYST_NAMES.map((ticker,j)=>({ticker,first:point(w.from,100,6),
    last:point(w.through, j===3 ? 99 : 101,j===4 ? 8 : 6)}))};
}
const result=compareWeeklyTargets("shared",w,sample(0),sample(1));
const snapshot={...gap,weeklyTargets:[result]};

test("requires the two opening witnesses and expires at the last trading close, including holiday weeks",()=>{
  assert.deepEqual(w,{from:"2026-12-04",through:"2026-12-11",days:["2026-12-14","2026-12-15"],expires:"2026-12-18T21:00:00.000Z"});
  assert.equal(weeklyTargetWindow("2026-12-15T14:29:59.999Z"),null);
  assert.equal(weeklyTargetWindow(w.expires),null);
  assert.equal(weeklyTargetReading(snapshot,"SPY",w.expires),null);
  assert.equal(weeklyTargetWindow("2026-11-25T16:00:00.000Z")!.expires,"2026-11-27T18:00:00.000Z");
  assert.equal(weeklyTargetWindow("2026-12-24T15:00:00.000Z")!.expires,"2026-12-24T18:00:00.000Z");
  assert.equal(weeklyTargetWindow("2026-12-30T12:00:00.000Z")!.through,"2026-12-24");
  assert.equal(weeklyTargetWindow("2099-12-21T10:00:00.000Z"),null);
});

test("equal headcounts still need an unambiguous lead in both receipts",()=>{
  assert.deepEqual([result.higher,result.lower,result.unchanged,result.uncertain],[3,1,0,1]);
  assert.equal(weeklyTargetScore(result),1);
  assert.equal(weeklyTargetScore({...result,higher:1,lower:3}),-1);
  assert.equal(weeklyTargetScore({...result,higher:2,unchanged:1}),0);
  const changed=sample(1);
  changed.ends[1].last.targetMean+=0.001;
  assert.throws(()=>compareWeeklyTargets("shared",w,sample(0),changed),/Revised/);
  const sparse=sample(0);
  sparse.ends[0].first.numberOfAnalysts=4;
  sparse.ends[1].first.numberOfAnalysts=3;
  assert.throws(()=>compareWeeklyTargets("shared",w,sparse,sparse),/three comparable/);
  const wrong=sample(0);
  wrong.ends.reverse();
  assert.throws(()=>compareWeeklyTargets("shared",w,wrong,wrong),/Invalid weekly/);
});

test("closed field list, dates, receipt identity and source clocks are mandatory",()=>{
  validateWeeklyTargets(snapshot);
  const bad=[{...result,higher:7},{...result,observedAt:cutoff},{...result,extra:2},{...result,from:"2026-12-03"},
    {...result,copies:[copies[0],copies[0]]},{...result,copies:[copies[0],{...copies[1],retrievedAt:cutoff}]},
    {...result,copies:[copies[0],{...copies[1],confirmedAt:cutoff}]},
    {...result,copies:[copies[0],{...copies[1],sha256:copies[0].sha256}]}];
  for(const row of bad) assert.throws(()=>validateWeeklyTargets({...gap,weeklyTargets:[row]}));
  assert.throws(()=>validateWeeklyTargets({...gap,weeklyTargets:[result,result]}));
  assert.throws(()=>validateWeeklyTargets({...snapshot,issuedAt:w.expires}));
  const repin={...result,copies:[copies[0],{...copies[1],sha256:"c".repeat(64)}]};
  assert.equal(observationDigest(snapshot),observationDigest({...snapshot,weeklyTargets:[repin]}));
  assert.notEqual(observationDigest(snapshot),observationDigest(gap));
  assert.doesNotMatch(JSON.stringify(result),/targetMean|targetHigh|targetLow|numberOfAnalysts|raw|ticker/);
});

test("fill only matching gaps. Preserve daily priority, dealer and market scope and all scores",()=>{
  assert.deepEqual(weeklyGaps(daily),[]);
  assert.deepEqual(weeklyGaps(gap),["shared","IWM","DIA"]);
  const rows=directionalPanel(snapshot,"SPY");
  assert.equal(rows.find(r=>r.id==="analysts")!.rule,"weekly-target-breadth");
  for (const fund of ["SPY","QQQ","IWM","DIA","MARKET","TLT"] as const) {
    assert.deepEqual(asIssuedConsensus(snapshot,fund,"daily"),asIssuedConsensus(gap,fund,"daily"));
    assert.deepEqual(directionalPanel({...daily,weeklyTargets:[result]},fund),directionalPanel(daily,fund));
    if (fund!=="SPY"&&fund!=="QQQ") assert.equal(weeklyTargetReading(snapshot,fund),null);
  }
  const book=inputReceipts(snapshot);
  const cell=book.rows.find(f=>f.fund==="SPY")!.cells.find(f=>f.id==="analysts")!;
  assert.ok(cell.fallback);
  assert.equal(cell.sources[0].observed,result.observedAt);
  assert.equal(cell.sources[0].retrieved,copies[1].retrievedAt);
  assert.equal(cell.trials.length,0);
});

test("missing native history drops new observations and forbids approving a recorded result",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-weekly-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal((await attachWeeklyTargets(root,snapshot)).weeklyTargets,undefined);
  await assert.rejects(verifyWeeklyTargetSources(root,snapshot));
  await assert.rejects(verifyWeeklyTargetSources(root,{...daily,weeklyTargets:[result]}),/differs from/);
  assert.equal((await attachWeeklyTargets(root,{...daily,weeklyTargets:[result]})).weeklyTargets,undefined);
});
