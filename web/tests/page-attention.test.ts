import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {durableJSON} from "../lib/publication-storage.ts";
import {attentionCheck,renderAttentionCheck} from "../lib/consensus/private-page-attention.ts";
import {extendedResearchSession} from "../lib/consensus/extended-research-calendar.ts";
import {downloadPageCounts,fitPageModel,pageAttention,pageCounts,priceFeatures} from "../scripts/research-page-attention.ts";
import type {TrainingRow} from "../lib/consensus/learning.ts";

test("the owner view withholds partial or changed results",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-page-attention-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal(renderAttentionCheck(await attentionCheck(root)),"");
  const file=join(root,".consensus/private-research/page-attention-v1/result.json");
  await durableJSON(file,{results:[{fund:"changed",correct:240}]});
  const check=await attentionCheck(root);
  assert.equal(check,"review");
  assert.doesNotMatch(renderAttentionCheck(check),/changed|240|<table/);
});

const url="https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia.org/all-access/user/Stock_market_crash/";
function example(kind:"daily"|"monthly",mutate?:(items:Record<string,unknown>[])=>void){
  const items:Record<string,unknown>[]=[];
  for(let y=2021,m=12;y<2026 || y===2026 && m<=10;){
    const last=new Date(Date.UTC(y,m,0)).getUTCDate();
    for(let d=1;d<=(kind==="daily"?last:1);d++){
      items.push({project:"en.wikipedia",article:"Stock_market_crash",agent:"user",access:"all-access",
        timestamp:String(y)+String(m).padStart(2,"0")+String(d).padStart(2,"0")+"00",granularity:kind,
        views:kind==="daily"?1:last});
    }
    if(++m===13){m=1;y++;}
  }
  mutate?.(items);
  const raw=JSON.stringify({items});
  return {raw,sha256:createHash("sha256").update(raw).digest("hex"),
    source:url+kind+"/20211201/20261031",capturedAt:"2026-12-15T00:00:00.000Z"};
}

test("bound each response and reject redirect targets before reading it",async()=>{
  const payload=example("daily");
  const fixture=(body:string,target=payload.source):typeof fetch=>async (source,init)=>{
    assert.equal(source,payload.source);
    assert.equal(init?.redirect,"error");
    assert.equal(init?.credentials,"omit");
    const res=new Response(body,{headers:{"Content-Type":"application/json"}});
    return Object.defineProperty(res,"url",{value:target});
  };
  const received=await downloadPageCounts("daily",fixture(payload.raw));
  assert.equal(received.raw,payload.raw);
  assert.equal(received.sha256,payload.sha256);
  await assert.rejects(downloadPageCounts("daily",fixture(payload.raw,"https://example.invalid/")),/delivery/);
  await assert.rejects(downloadPageCounts("daily",fixture(" ".repeat(700001))),/body size/);
});

test("require every UTC day and every published monthly cross-check",t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-15T00:05:00Z")});
  const daily=example("daily"), monthly=example("monthly");
  assert.equal(pageCounts({daily,monthly}).size,1796);
  for(const patch of [{views:0},{views:4},{views:1.5},{agent:"all-agents"},{article:"Other"},
    {project:"de.wikipedia"},{access:"desktop"},{timestamp:"2021120200"}]){
    assert.throws(()=>pageCounts({daily:example("daily",a=>Object.assign(a[0],patch)),monthly}),/attention/);
  }
  assert.throws(()=>pageCounts({daily,monthly:example("monthly",a=>a.pop())}),/entry/);
  assert.throws(()=>pageCounts({daily:example("daily",a=>a.push(a[0])),monthly}),/length/);
  assert.throws(()=>pageCounts({daily:{...daily,sha256:"z"},monthly}),/original/);
  assert.throws(()=>pageCounts({daily:{...daily,capturedAt:"2026-12-16T00:00:00.000Z"},monthly}),/original/);
});

test("one whole UTC day intervenes and no missing day can become zero",()=>{
  const history=new Map<string,number>();
  for(let i=1;i<=36;i++)history.set(new Date(Date.UTC(2024,2,3-i)).toISOString().slice(0,10),i<=8?20:10);
  const row=pageAttention("2024-03-03",history);
  assert.equal(row.logChange,Math.log(2));
  assert.equal(row.through,"2024-03-01");
  history.set("2024-03-02",1e9);
  assert.deepEqual(pageAttention("2024-03-03",history),row);
  history.delete("2024-02-29");
  assert.throws(()=>pageAttention("2024-03-03",history),/lookback/);
});

test("five full intraday controls exclude overnight gaps and short sessions",()=>{
  const rows=["19","20","21","22","25"].map((d,i)=>({
    ...extendedResearchSession("2024-11-"+d)!,open:100*(i+1),close:100*(i+1)*(i===4?2:1),
  }));
  assert.deepEqual(priceFeatures(rows),[Math.log(2),Math.log(2)/5,Math.log(2)/5]);
  assert.throws(()=>priceFeatures(rows.slice(1)),/lookback/);
  assert.throws(()=>priceFeatures(rows.slice().reverse()),/control/);
  assert.throws(()=>priceFeatures([...rows.slice(0,4),{...rows[4],...extendedResearchSession("2024-11-29")!}]),/control/);
});

test("the test labels cannot influence training or selection",()=>{
  const rows:TrainingRow[]=Array.from({length:50},(_,i)=>({id:"s"+i,features:[i%5,i%3],engineVersion:"synthetic",
    up:i%2?1:0,issuedAt:new Date(i*10000).toISOString(),labelKnownAt:new Date(i*10000+9000).toISOString()}));
  const first=fitPageModel(rows);
  assert.deepEqual([first.train.length,first.validation.length,first.test.length],[30,10,10]);
  for(const r of rows.slice(40))r.up=r.up?0:1;
  assert.deepEqual(fitPageModel(rows).model,first.model);
  rows[29].labelKnownAt=rows[30].issuedAt;
  assert.throws(()=>fitPageModel(rows),/chronological/);
});
