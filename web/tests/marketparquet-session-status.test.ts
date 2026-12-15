import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {chmod, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {durableDirectory, durableJSON} from "../lib/publication-storage.ts";
import {stagedClosingFolder} from "../lib/consensus/closing-inputs.ts";
import {digest} from "../lib/consensus/history.ts";
import {ETF_SYMBOLS} from "../lib/consensus/marketparquet.ts";
import {readSampleCheck,saveSampleCheck} from "../lib/consensus/marketparquet-session-status.ts";
import {prepareLatestSampleCheck,replaySampleSession} from "../lib/consensus/marketparquet-session-review.ts";

const day="2026-12-14", edition=day+"T13-27-52-107Z", checkedAt=day+"T22:00:00.000Z";
const archive=Buffer.from("witnessed issue"), archiveSha256=createHash("sha256").update(archive).digest("hex");
const run="sample-"+day+"T21-50-00-000Z.json", reportSha256="a".repeat(64), sampleSha256="b".repeat(64);
const selected:Parameters<typeof saveSampleCheck>[5]={matched:["SPY","QQQ","IWM","DIA"], eligible:[...ETF_SYMBOLS], exDates:["IWM","TLT"], adjusted:["IWM"]};
async function fixture(t:TestContext){
  t.mock.timers.enable({apis:["Date"],now:Date.parse(checkedAt)});
  const root=await mkdtemp(join(tmpdir(),"tdc-replay-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const dir=join(root,".consensus/private-marketparquet"), task=join(stagedClosingFolder(root),day+".json");
  const body={method:"five-fund-private-closing-inputs-v1",session:day,edition,archiveSha256,
    observedAt:day+"T13:30:00.000Z",checkedAt:day+"T21:44:00.000Z",
    funds:ETF_SYMBOLS.map(fund=>({fund,cash:selected.exDates.includes(fund),inputs:"d".repeat(64)}))};
  const saveTask=()=>durableJSON(task,{body,sha256:digest(body)});
  const files=[join(dir,"runs",run),join(dir,"sample-history",sampleSha256+".json")];
  const boardFile=join(root,".consensus/private-research/sample-checks",day+".json");
  async function prepare(){
    for(const path of [stagedClosingFolder(root),join(dir,"runs"), join(dir,"sample-history"),join(root,"public/consensus")])
      await durableDirectory(path,0o700);
    for(const file of files)await durableJSON(file,{privateBar:998.54});
    await writeFile(join(root,"public/consensus",edition+".json"),archive);
    await saveTask();
  }
  const save=()=>saveSampleCheck(root,day,edition,archive,{run,reportSha256,sampleSha256,closingSha256:digest(body)},selected);
  const read=()=>readSampleCheck(root,day,edition,archive,checkedAt);
  return {root,dir,body,task,saveTask,files,boardFile,prepare,save,read};
}

test("the board uses only dated fund lists from a requested replay and survives rotation",async t=>{
  const f=await fixture(t);
  assert.equal(await f.read(),undefined);
  assert.equal((await prepareLatestSampleCheck(f.root,day)).status,"no_request");
  await f.prepare();
  assert.equal((await prepareLatestSampleCheck(f.root,day)).status,"awaiting_sample");
  const saved=await f.save();
  assert.deepEqual(saved,{checkedAt,...selected});
  await durableJSON(join(f.dir,"sample.json"),{moved:true});
  await durableJSON(join(f.dir,"sample-evaluation.json"),{through:"2026-12-15"});
  assert.deepEqual(await f.read(),saved);
  assert.equal((await prepareLatestSampleCheck(f.root,day)).status,"checked");
  const content=await readFile(f.boardFile,"utf8");
  assert.doesNotMatch(content,/998\.54|returnPct|privateBar|price|side|decision/i);
  await assert.rejects(f.save);
  assert.equal(await readFile(f.boardFile,"utf8"),content);
  assert.equal(await readSampleCheck(f.root,day,edition,Buffer.from("changed"),checkedAt),"review");
  assert.equal(await readSampleCheck(f.root,day,edition,archive,day+"T21:59:00.000Z"),"review");
});

test("reject moved sample history, missing run, edited task, changed mode or malformed fund lists",async t=>{
  for(const change of ["snapshot","run","mode","task","unexpected","ex-date","duplicate","adjusted","json"]){
    await t.test(change,async c=>{
      const f=await fixture(c);
      await f.prepare();
      await f.save();
      if(change==="snapshot")await writeFile(f.files[1],"{}\n");
      else if(change==="run")await rm(f.files[0]);
      else if(change==="mode")await chmod(f.files[0],0o644);
      else if(change==="task"){f.body.funds[0].inputs="9".repeat(64);await f.saveTask();}
      else if(change==="json")await writeFile(f.boardFile,"null\n");
      else{
        const {receipt}=JSON.parse(await readFile(f.boardFile,"utf8"));
        if(change==="unexpected")receipt.price=982.01;
        if(change==="ex-date")receipt.exDates=["SPY","IWM"];
        if(change==="duplicate")receipt.eligible.push("SPY");
        if(change==="adjusted")receipt.adjusted=["IWM","TLT"];
        await durableJSON(f.boardFile,{receipt,sha256:digest(receipt)});
      }
      assert.equal(await f.read(),"review");
      assert.equal((await prepareLatestSampleCheck(f.root,day)).status,"review");
    });
  }
});

test("refuse a wrong day, incomplete pins and pinned writes before opening the working ledger",async t=>{
  const f=await fixture(t);
  await assert.rejects(()=>replaySampleSession(f.root,"2026-12-13"),/session|usage/i);
  await assert.rejects(()=>replaySampleSession(f.root,day,["../wrong"]),/usage/i);
  await assert.rejects(()=>replaySampleSession(f.root,day,[run,reportSha256,sampleSha256],true),/usage/i);
});
