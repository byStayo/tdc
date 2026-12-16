import assert from "node:assert/strict";
import test from "node:test";
import {execFileSync} from "node:child_process";
import {mkdtemp,mkdir,rm,writeFile,appendFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {observedFirstRate,replaceObservedFirstRate,validateObservedFirstRate,verifyObservedFirstRate}
  from "../lib/consensus/observed-firstrate.ts";
import {sessionSignal} from "../lib/consensus/session-signals.ts";
import {replaceFirstRatePremarket} from "../lib/consensus/firstrate-premarket.ts";
import {missingSignals} from "../lib/consensus/registry.ts";

const day="2026-12-11", at="2026-12-14T12:50:00.000Z", expiry="2026-12-14T14:30:00.000Z";
const facts={vintageAt:"2026-12-12T17:00:00.000Z",retrievedAt:"2026-12-13T02:15:00.000Z",
  sha256:"a".repeat(64),values:[0.4,247,569,107]};
const row=observedFirstRate("DIA",day,facts,at);
const primary=sessionSignal("premarket","DIA",day,at,"b".repeat(64),at,facts.values);

test("sparse premarket states its real interval and leaves the full-window gap intact",()=>{
  validateObservedFirstRate([row],at,at);
  assert.match(row.summary,/4:07 to 9:29/);
  assert.match(row.summary,/107 of 330/);
  assert.equal(row.source.name,"FirstRate Data");
  assert.deepEqual(row.scores,{daily:null,weekly:null,monthly:null});
  assert.deepEqual(row.directionalInstruments,[]);
  const signals=replaceFirstRatePremarket([...missingSignals(at),row],[],at);
  assert.ok(signals.find(r=>r.id==="previous-premarket-bars")?.instruments.includes("DIA"));
  assert.equal(signals.filter(s=>s.id===row.id).length,1);
});

test("reject exact opening, missing final minute, impossible clocks and conflicting original",()=>{
  for(const values of [[0.4,240,569,107],[0.4,247,568,107],[0.4,565,569,3],
    [0.4,247,569,325],[0.41,247,569,107],[0.4,247,569,1]]) {
    assert.throws(()=>observedFirstRate("DIA",day,{...facts,values},at));
  }
  assert.throws(()=>observedFirstRate("DIA",day,{...facts,vintageAt:at},at));
  assert.throws(()=>observedFirstRate("DIA",day,{...facts,vintageAt:day+"T18:00:00.000Z"},at));
  assert.throws(()=>observedFirstRate("DIA",day,facts,expiry));
  for (const rows of [[row,primary],[row,row],[{...row,summary:"4:00"}],[{...row,source:primary.source}],
    [{...row,scores:{...row.scores,daily:1}}]]) assert.throws(()=>validateObservedFirstRate(rows,at,at));
  assert.throws(()=>validateObservedFirstRate([row],at,expiry));
});

test("a primary response, an expired window or damaged originals cannot preserve a fallback",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-morning-check-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,".consensus/private-firstrate/captures",day);
  await mkdir(dir,{recursive:true,mode:0o700});
  const warnings:string[]=[];
  const warn=(fund:string)=>{warnings.push(fund);};
  assert.deepEqual(await replaceObservedFirstRate(root,[row],at,false,warn),[]);
  await assert.rejects(verifyObservedFirstRate(root,[row],at),/original/);
  await writeFile(join(dir,"sample-DIA.json"),"{}",{mode:0o600});
  assert.deepEqual(await replaceObservedFirstRate(root,[row,primary],at,true,warn),[primary]);
  assert.deepEqual(await replaceObservedFirstRate(root,[row],expiry,true,warn),[]);
  assert.deepEqual(warnings,[]);
  assert.deepEqual(await replaceObservedFirstRate(root,[row],at,true,warn),[]);
  assert.deepEqual(warnings,["DIA"]);
});

test("a sealed ZIP adds one interval and the locked replay checks its original bytes", async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-recorded-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,".consensus/private-firstrate/captures",day);
  await mkdir(dir,{recursive:true,mode:0o700});
  execFileSync("python3",["-B","-c",String.raw`
from zipfile import ZipFile
from hashlib import sha256
from pathlib import Path
import json
header="timestamp,open,high,low,close,volume\n"
z=Path("sample-DIA.bin")
with ZipFile(z,"x") as a:
    a.writestr("_readme_documentation.txt","two weeks of split-adjusted sample data, timezone is US Eastern Time, times with zero volume are omitted, timestamps run from the start of the period https://firstratedata.com/about/license")
    a.writestr("DIA_1day_sample.csv",header+"2026-12-11,25,26,23,24,10200\n")
    for m,first,last in [(1,"04:07","09:29"),(5,"04:05","09:25")]:
        a.writestr(f"DIA_{m}min_sample.csv",header+
            f"2026-12-11 {first}:00,25,26,23,24,40\n2026-12-11 {last}:00,24,26,22,25.5,100\n")
r=Path("sample-DIA.json")
r.write_text(json.dumps(dict(url="https://x01.frd-data.com/frd_sample_etf_DIA.zip",
    sha256=sha256(z.read_bytes()).hexdigest(),capturedAt="2026-12-12T19:00:00.000+00:00",
    lastModified="Sat, 12 Dec 2026 18:59:12 GMT")))
for p in (z,r): p.chmod(0o600)
`],{cwd:dir});
  const warnings:string[]=[];
  const signals=await replaceObservedFirstRate(root,[],at,true,s=>warnings.push(s));
  assert.equal(warnings.length,0);
  assert.deepEqual(signals.map(r=>r.metrics.map(m=>m.value)),[[2,247,569,2]]);
  validateObservedFirstRate(signals,at,at);
  await verifyObservedFirstRate(root,signals,at);
  await assert.rejects(verifyObservedFirstRate(root,[row],at),/original/);
  await appendFile(join(dir,"sample-DIA.bin"),"unexpected");
  await assert.rejects(verifyObservedFirstRate(root,signals,at));
  assert.deepEqual(await replaceObservedFirstRate(root,signals,at,true,s=>warnings.push(s)),[]);
  assert.deepEqual(warnings,["DIA"]);
});
