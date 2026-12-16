import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { finraQuery, finraWeeks } from "../lib/consensus/finra.ts";
import { finraAvailability, refreshFinra, verifiedFinraDates } from "../scripts/finra-weekly.ts";

const at="2026-12-15T15:00:00.000Z";
const names=["SPY","QQQ","IWM","DIA","TLT"];
const listing={datasetGroup:"otcMarket",datasetName:"WEEKLYSUMMARY",partitionFields:["weekStartDate","tierIdentifier"]};
const schema={...listing,fields:finraQuery(at).fields.map(name=>({
  name,type:name.endsWith("Date")?"Date":name.startsWith("total")?"Number":"String",
}))};
const latest={T1:"2026-11-23",T2:"2026-11-09"};
const partitions={...listing,availablePartitions:[
  {partitions:["2026-11-16","T1"]},{partitions:[latest.T2,"T2"]},{partitions:[latest.T1,"T1"]},
]};
const rows=names.flatMap(issueSymbolIdentifier=>["ATS_W_SMBL","OTC_W_SMBL"].map(summaryTypeCode=>({
  issueSymbolIdentifier,summaryTypeCode,weekStartDate:issueSymbolIdentifier==="DIA"?latest.T2:latest.T1,
  tierIdentifier:issueSymbolIdentifier==="DIA"?"T2":"T1",initialPublishedDate:"2026-12-14",
  lastUpdateDate:"2026-12-14",totalWeeklyTradeCount:3,totalWeeklyShareQuantity:3.5,
})));
const testOnly={clientId:"fixture",clientSecret:"fixture"};
function responses(data=rows,meta:unknown=schema,days:unknown=partitions) {
  const calls:string[]=[];
  async function get(url:string,init?:RequestInit) {
    const path=new URL(url).pathname;
    calls.push(path);
    assert.equal(init?.redirect,"error");
    if (path.startsWith("/metadata/")||path.startsWith("/partitions/")) {
      assert.equal(init?.credentials,"omit");
      assert.equal(new Headers(init?.headers).has("Authorization"),false);
      return Response.json(path.startsWith("/metadata/")?meta:days);
    }
    if (path.endsWith("/access_token"))
      return Response.json({access_token:"fixture",token_type:"Bearer",expires_in:100});
    assert.equal(path,"/data/group/otcMarket/name/weeklySummary");
    return Response.json(data,{headers:{"Record-Total":String(data.length)}});
  }
  return {calls,get};
}
test("catalog uses two public requests and refuses schema drift, partial transport and stale or future partitions",async()=>{
  const ok=responses();
  assert.deepEqual((await finraAvailability(ok.get,at)).latest,latest);
  assert.equal(ok.calls.length,2);
  for (const bad of [{...schema,fields:schema.fields.slice(1)},{...schema,datasetName:"other"},
    {...schema,fields:schema.fields.map(x=>({...x,type:"String"}))}]){
    const request=responses(rows,bad);
    await assert.rejects(finraAvailability(request.get,at));
    assert.equal(request.calls.length,1);
  }
  for(const clock of ["2026-12-14T04:59:00.000Z","2026-12-21T05:01:00.000Z"])
    await assert.rejects(finraAvailability(ok.get,clock),/partitions/);
  await assert.rejects(finraAvailability(async()=>Response.json(schema,{status:206}),at),/HTTP/);
});
test("a week requires both venues in the same tier and an eligible release for every fund",()=>{
  assert.throws(()=>finraWeeks([{...rows[0],tierIdentifier:"T2"},rows[1]],at),/tiers/);
  assert.throws(()=>verifiedFinraDates(finraWeeks(rows.slice(1),at),latest,at),/Missing/);
  assert.throws(()=>verifiedFinraDates(finraWeeks(rows.map(x=>({...x,initialPublishedDate:"2026-12-11"})),at),latest,at),/publication/);
  assert.throws(()=>verifiedFinraDates(finraWeeks(rows,at),latest,"2026-12-14T02:20:00.000Z"),/publication/);
  assert.deepEqual(verifiedFinraDates(finraWeeks(rows,at),latest,at),{SPY:latest.T1,QQQ:latest.T1,IWM:latest.T1,DIA:latest.T2,TLT:latest.T1});
});
test("catalog failure stops before authentication, failed and unchanged batches preserve the exact five-fund receipt",async()=>{
  const root=await mkdtemp(join(tmpdir(),"weekly-only-"));
  try {
    const path=join(root,".consensus/finra-private/latest.json");
    const run=(api:ReturnType<typeof responses>,time=at)=>refreshFinra(root,testOnly,api.get,()=>time);
    const missing=responses(rows,schema,{...partitions,availablePartitions:partitions.availablePartitions.slice(0,2)});
    await assert.rejects(run(missing),/partitions/);
    assert.equal(missing.calls.length,2);
    await assert.rejects(stat(path),{code:"ENOENT"});
    const good=responses();
    const ok=await run(good);
    assert.equal(ok.status,"private-verified");
    assert.equal(good.calls.length,4);
    assert.equal(ok.published,false);
    assert.equal((await stat(path)).mode&0o777,0o600);
    const initial=await readFile(path,"utf8");
    assert.doesNotMatch(initial,/fixture|Authorization|clientSecret/);
    assert.equal((await run(responses(rows.slice().reverse()),"2026-12-15T16:00:00.000Z")).status,"unchanged");
    await assert.rejects(run(responses(rows.slice(1))),/Missing/);
    await assert.rejects(run(responses(rows.map(x=>({...x,totalWeeklyTradeCount:9})))),/revision/);
    assert.equal(await readFile(path,"utf8"),initial);
    const newer=responses(rows.map(x=>({...x,lastUpdateDate:"2026-12-15",totalWeeklyTradeCount:9})));
    assert.equal((await run(newer)).status,"private-verified");
    await assert.rejects(run(responses()),/regressed/);
  } finally {await rm(root,{recursive:true,force:true});}
});
test("foreground setup refuses piped input before any credential or network step",()=>{
  const p=spawnSync("bash",["scripts/connect-finra.command"],{input:"",encoding:"utf8",env:{PATH:process.env.PATH,NODE_ENV:"test"}});
  assert.equal(p.status,2);
  assert.match(p.stderr,/in Terminal/);
  assert.equal(p.stdout,"");
});
