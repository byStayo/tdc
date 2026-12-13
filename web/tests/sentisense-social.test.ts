import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { coverageWindow, readSourceCoverage, requestSourceCoverage, captureSourceCoverage } from "../lib/consensus/sentisense-social.ts";
import { renderPlatformCoverage } from "../lib/consensus/private-study-board.ts";
import { socialStatus } from "../lib/consensus/private-social-status.ts";

const at="2026-12-13T06:00:00.000Z";
const clock=()=>at;
const key="ss_live_synthetic_test";
const noPause=async()=>{};
function mockAPI(status=200,alter?:(o:Record<string,unknown>,u:URL)=>void){
  const visits:string[]=[];
  const fetcher:typeof fetch=async(input,init)=>{
    const u=new URL(String(input));visits.push(u.pathname);
    assert.equal(u.origin,"https://app.sentisense.ai");
    assert.equal(init?.credentials,"omit");
    assert.equal(init?.redirect,"error");
    assert.equal(new Headers(init?.headers).get("X-SentiSense-API-Key"),key);
    assert.equal(u.searchParams.get("startTime"),String(Date.parse("2026-12-12T05:00:00Z")));
    assert.equal(u.searchParams.get("endTime"),String(Date.parse("2026-12-13T05:00:00Z")-1));
    const count=u.pathname.endsWith("/mentions");
    const stamp=Date.parse(at);
    const daily=u.pathname.includes("/metric/");
    const data: Record<string,unknown>=daily ?
      {metricType:"MENTIONS",timestamp:Number(u.searchParams.get("startTime")),value:120} :
      {metricType:count?"mentions":"sentiment",valueType:count?"SHARE_PERCENT":"MEAN",dimension:"source",timestamp:stamp,
        distribution:count?{X:40,Reddit:20,News:40}:{Reddit:0.125,X:0,News:-0.25}};
    alter?.(data,u);
    return Response.json(daily?[data]:data,{status,headers:{date:at}});
  };
  return {visits,fetcher};
}
test("New York calendar windows use local days across both DST transitions and expire by 24 hours",()=>{
  for(const [today,hours] of [["2026-03-09",23],["2026-11-02",25]] as const){
    const win=coverageWindow(today+"T11:00:00.000Z");
    assert.equal(win.end-win.start+1,hours*3600000);
    assert.ok(Date.parse(win.expiresAt)-win.end-1<=86400000);
  }
  assert.throws(()=>coverageWindow("not a date"));
});
test("all five funds need a real dated mention point and matching platform distributions, never a count of people",async()=>{
  const {visits,fetcher}=mockAPI();
  const r=await requestSourceCoverage(key,{fetcher,clock,pause:noPause});
  assert.equal(visits.length,15);
  assert.equal(r.day,"2026-12-12");
  assert.deepEqual(r.rows.map(r=>r.fund),["SPY","QQQ","IWM","DIA","TLT"]);
  assert.ok(r.rows.every(row=>row.status==="checked" && row.sources.join(",")==="X,Reddit"));
  assert.doesNotMatch(JSON.stringify(r),/synthetic_test|0\.125|0\.25|News|autho[r]|bullish|bearish/);
});
test("a missing or malformed fund never inherits another ticker or a forecast",async()=>{
  const {fetcher}=mockAPI(200,(d,u)=>{
    if(u.pathname.includes("/QQQ/"))d.timestamp=Number(d.timestamp)-86400000;
    if(u.pathname.includes("/IWM/")&&d.valueType==="MEAN") d.distribution={X:1.01};
    if(u.pathname.includes("/DIA/")&&d.valueType==="SHARE_PERCENT")d.distribution={X:105};
    if(u.pathname.includes("/TLT/")&&d.valueType==="MEAN") d.distribution={News:1};
  });
  const r=await requestSourceCoverage(key,{fetcher,clock,pause:noPause});
  assert.deepEqual(r.rows.map(r=>r.status),["checked","invalid","invalid","invalid","no_social_pair"]);
  assert.ok(r.rows.slice(1).every(row=>!row.sources.length));
});
test("quiet days have no observation and a prior active day cannot fill them",async()=>{
  const api=mockAPI();
  const fetcher:typeof fetch=async(input,init)=>{
    const result=await api.fetcher(input,init);
    if(new URL(String(input)).pathname.includes("/IWM/metric/")) return Response.json([]);
    return result;
  };
  const r=await requestSourceCoverage(key,{fetcher,clock,pause:noPause});
  assert.equal(r.rows[2].status,"no_activity");
  assert.deepEqual(r.rows[2].sources,[]);
  assert.equal(api.visits.length,13);
});
test("rate and access refusals stop the whole visit and suppress any incomplete fund",async()=>{
  for (const status of [401,403,429]){
    const {visits,fetcher}=mockAPI(status);
    const r=await requestSourceCoverage(key,{fetcher,clock,pause:noPause});
    assert.equal(visits.length,1);
    assert.equal(r.rows[0].status,status===429?"rate_limit":"access");
    assert.ok(r.rows.every(row=>!row.sources.length));
  }
});
test("single private attempt per day, status-only board, fails closed on expiry and mutation",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-social-sources-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,".editorial"),{mode:0o700});
  const {visits,fetcher}=mockAPI();
  const options={clock,pause:noPause,fetcher};
  const receipt=await captureSourceCoverage(root,key,options);
  assert.equal(receipt.status,"checked");
  const file=join(root,".editorial/sentisense-social-current.json");
  assert.equal((await stat(file)).mode&0o777,0o600);
  const summary=await socialStatus(root,at);
  assert.equal(summary.platforms?.day,"2026-12-12");
  assert.equal(summary.platforms?.rows.length,5);
  const html=renderPlatformCoverage(summary.platforms);
  assert.match(html,/5 of 5 ETFs/);
  assert.equal(html.match(/X, Reddit/g)?.length,5);
  assert.doesNotMatch(html,/synthetic|0\.125|author count|2026-12-13T/);
  assert.match(renderPlatformCoverage(null),/No current SentiSense/);
  assert.equal((await captureSourceCoverage(root,key,options)).status,"already_checked");
  assert.equal(visits.length,15);
  assert.equal(await readSourceCoverage(root,"2026-12-14T05:00:00.000Z"),null);
  assert.equal(await readSourceCoverage(root,"2026-12-13T05:59:59.999Z"),null);
  const data=await readFile(file,"utf8");
  assert.doesNotMatch(data,/synthetic_test|0\.125|0\.25|News|bullish|bearish/);
  await writeFile(file,data.replace("Reddit","not a platform"));
  assert.equal((await socialStatus(root,at)).platforms,null);
});
