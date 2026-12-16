import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { continuityWindow, captureSocialContinuity, requestSocialContinuity, readSocialContinuity, coverageWindow, tradingCoverageWindow, readSourceCoverage, requestSourceCoverage, captureSourceCoverage } from "../lib/consensus/sentisense-social.ts";
import { renderPlatformCoverage, renderSocialContinuity } from "../lib/consensus/private-study-board.ts";
import { socialStatus } from "../lib/consensus/private-social-status.ts";

const at="2026-12-13T06:00:00.000Z";
const clock=()=>at;
const key="ss_live_synthetic_test";
const noPause=async()=>{};
function mockAPI(status=200,alter?:(o:Record<string,unknown>,u:URL)=>void,session=false){
  const visits:string[]=[];
  const fetcher:typeof fetch=async(input,init)=>{
    const u=new URL(String(input));visits.push(u.pathname);
    assert.equal(u.origin,"https://app.sentisense.ai");
    assert.equal(init?.credentials,"omit");
    assert.equal(init?.redirect,"error");
    assert.equal(new Headers(init?.headers).get("X-SentiSense-API-Key"),key);
    const start=Date.parse(session?"2026-12-11T05:00:00Z":"2026-12-12T05:00:00Z");
    assert.equal(u.searchParams.get("startTime"),String(start));
    assert.equal(u.searchParams.get("endTime"),String(start+86_400_000-1));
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
  assert.deepEqual(r.rows.map(row=>row.failedCheck),[undefined,"day","mean","share",undefined]);
  const display=renderPlatformCoverage(r);
  assert.match(display,/Unverified · observation date/);
  assert.match(display,/Unverified · sentiment average/);
  assert.match(display,/Unverified · source share/);
});
test("no mean request for a verified distribution without a positive social share",async()=>{
  const {visits,fetcher}=mockAPI(200,(d,u)=>{
    if(d.valueType!=="SHARE_PERCENT")return;
    if(u.pathname.includes("/SPY/"))d.distribution={News:100,X:0};
    if(u.pathname.includes("/IWM/"))d.distribution={News:100};
    if(u.pathname.includes("/DIA/"))d.distribution={};
    if(u.pathname.includes("/TLT/"))d.distribution={News:100,Reddit:-1};
  });
  const r=await requestSourceCoverage(key,{fetcher,clock,pause:noPause});
  assert.equal(visits.length,11);
  assert.deepEqual(visits.filter(u=>u.endsWith("/sentiment")),["/api/v2/metrics/entity/QQQ/distribution/sentiment"]);
  assert.deepEqual(r.rows.map(row=>row.status),["no_social_pair","checked","no_social_pair","no_social_pair","invalid"]);
  assert.deepEqual(r.rows[1].sources,["X","Reddit"]);
  assert.equal(r.rows[4].failedCheck,"share");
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

test("social continuity uses disjoint local calendar windows across DST and never stores tones",async t=>{
  const spring=continuityWindow("2026-03-12T06:00:00.000Z");
  const fall=continuityWindow("2026-11-05T06:00:00.000Z");
  assert.equal(spring.periods[0].end+1-spring.periods[0].start,(14*24-1)*3600000);
  assert.equal(fall.periods[0].end+1-fall.periods[0].start,(14*24+1)*3600000);
  const root=await mkdtemp(join(tmpdir(),"tdc-source-continuity-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const periods=continuityWindow(at).periods;
  assert.equal(periods[1].end+1,periods[0].start);
  let calls=0;
  const fetcher:typeof fetch=async (url,init)=>{
    const u=new URL(String(url)),p=periods[calls++%2];
    assert.equal(u.origin,"https://app.sentisense.ai");
    assert.match(u.pathname,/\/entity\/(SPY|QQQ|IWM|DIA|TLT)\/metric\/sentiment\/mean-by\/source$/);
    assert.equal(init?.redirect,"error");
    assert.equal(u.searchParams.get("weighting"),"mentions");
    assert.equal(u.searchParams.get("startTime"),String(p.start));
    assert.equal(u.searchParams.get("endTime"),String(p.end));
    const values=calls===3?{Reddit:0.217,X:1.1}:calls%2?{News:.0125,X:-.237,Reddit:0}:{News:.21,Reddit:.323,Instagram:.471};
    return Response.json(values);
  };
  const opts={fetcher,clock,pause:noPause};
  const result=await captureSocialContinuity(root,key,opts);
  assert.equal(result.status,"partial");
  const v=await readSocialContinuity(root,at);
  assert.ok(v);
  assert.deepEqual(v.rows[0].recent,["X","Reddit"]);
  assert.deepEqual(v.rows[0].both,["Reddit"]);
  assert.equal(v.rows[1].status,"invalid");
  assert.deepEqual(v.rows[1].recent,[]);
  const page=renderSocialContinuity(v);
  assert.match(page,/Check failed/);
  assert.doesNotMatch(page,/0\.217|0\.237|0\.0125|News|synthetic/);
  const file=join(root,".editorial/sentisense-social-continuity.json");
  const body=await readFile(file,"utf8");
  assert.equal((await stat(file)).mode&0o777,0o600);
  assert.doesNotMatch(body,/0\.237|0\.323|0\.471|News|synthetic|https:|sentiment/);
  const before=calls;
  assert.equal((await captureSocialContinuity(root,key,opts)).status,"already_checked");
  assert.equal(calls,before);
  assert.equal(await readSocialContinuity(root,v.expiresAt),null);
  await writeFile(file,body.replace("Reddit","Other"));
  assert.equal(await readSocialContinuity(root,at),null);
});

test("a failed second window clears the pair, and a rate or access refusal stops the visit",async()=>{
  for(const status of [401,403,429]){
    let n=0;
    const fetcher:typeof fetch=async ()=>++n===1?Response.json({X:0.21}):new Response(null,{status});
    const result=await requestSocialContinuity(key,{fetcher,clock,pause:noPause});
    assert.equal(n,2);
    assert.deepEqual(result.rows[0].recent,[]);
    assert.equal(result.rows[0].status,status===429?"rate_limit":"access");
    assert.ok(result.rows.slice(1).every(x=>x.status==="skipped"&&!x.recent.length&&!x.prior.length));
  }
});

test("the source check uses full New York dates across weekends, a holiday, early closes and daylight saving",()=>{
  const cases=[
    ["2026-12-14T13:00:00.000Z","2026-12-11","05:00"],
    ["2026-11-27T13:00:00.000Z","2026-11-25","05:00"],
    ["2026-11-30T13:00:00.000Z","2026-11-27","05:00"],
    ["2026-03-09T12:00:00.000Z","2026-03-06","05:00"],
    ["2026-11-02T13:00:00.000Z","2026-10-30","04:00"],
    ["2026-12-15T13:00:00.000Z","2026-12-14","05:00"],
  ];
  for(const [asOf,day,hour] of cases){
    const span=tradingCoverageWindow(asOf);
    assert.equal(span.day,day);
    assert.equal(span.start,Date.parse(day+"T"+hour+":00Z"));
    assert.equal(span.end-span.start+1,86_400_000);
    assert.equal(span.expiresAt,coverageWindow(asOf).expiresAt);
  }
  assert.throws(()=>tradingCoverageWindow("2099-12-14T12:00:00.000Z"),/calendar/);
});

test("a trading-date diagnostic never fills a quiet calendar day, saves sentiment, or changes the existing receipt",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-date-check-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const quiet=mockAPI(200,(d,u)=>{
    if(u.pathname.includes("/metric/")&&["IWM","TLT"].some(f=>u.pathname.includes("/"+f+"/")))d.value=0;
  });
  const opts={fetcher:quiet.fetcher,clock,pause:noPause};
  const calendar=await captureSourceCoverage(root,key,opts);
  assert.ok("checked" in calendar);
  assert.equal(calendar.checked,3);
  const src=join(root,".editorial/sentisense-social-current.json");
  const before=await readFile(src);
  const friday=mockAPI(200,undefined,true);
  const separate={...opts,fetcher:friday.fetcher};
  const delivery=await captureSourceCoverage(root,key,separate,"session");
  assert.equal(delivery.day,"2026-12-11");
  assert.ok("checked" in delivery);
  assert.equal(delivery.checked,5);
  assert.equal((await captureSourceCoverage(root,key,separate,"session")).status,"already_checked");
  assert.equal(friday.visits.length,15);
  assert.equal((await readSourceCoverage(root,at))?.rows[2].status,"no_activity");
  assert.deepEqual(before,await readFile(src));
  const report=await socialStatus(root,at);
  assert.equal(report.tradingPlatforms?.rows.length,5);
  assert.match(renderPlatformCoverage(report.platforms),/3 of 5 ETFs/);
  const html=renderPlatformCoverage(report.tradingPlatforms,true);
  assert.match(html,/Last trading date · 5 of 5 ETFs/);
  assert.match(html,/2026-12-11/);
  assert.equal(renderPlatformCoverage(null,true),"");
  assert.equal(await readSourceCoverage(root,"2026-12-14T05:00:00.000Z","session"),null);
  const file=join(root,".editorial/sentisense-trading-date-current.json");
  const saved=await readFile(file,"utf8");
  assert.doesNotMatch(saved,/synthetic_test|0\.125|0\.25|News|positive|negative|bullish|bearish|user|value|https/);
  assert.equal((await stat(file)).mode&0o777,0o600);
  await writeFile(file,before);
  assert.equal(await readSourceCoverage(root,at,"session"),null);
});

test("no additional trading-day requests on a normal weekday, absent daily access, or after a rate limit",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-date-rejection-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const api=mockAPI(429);
  const opts={fetcher:api.fetcher,clock,pause:noPause};
  assert.equal((await captureSourceCoverage(root,key,{...opts,clock:()=>"2026-12-15T13:00:00.000Z"},"session")).status,"same_trading_date");
  assert.equal((await captureSourceCoverage(root,key,opts,"session")).status,"unavailable");
  assert.equal(api.visits.length,0);
  assert.equal((await captureSourceCoverage(root,key,opts)).status,"unavailable");
  assert.equal((await captureSourceCoverage(root,key,opts,"session")).status,"unavailable");
  assert.equal(api.visits.length,1);
});

test("rate-limited trading-day delivery also halts the following provider checks",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-date-limits-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const api=mockAPI();
  await captureSourceCoverage(root,key,{fetcher:api.fetcher,clock,pause:noPause});
  const friday=mockAPI(429,undefined,true);
  const opts={fetcher:friday.fetcher,clock,pause:noPause};
  assert.equal((await captureSourceCoverage(root,key,opts,"session")).status,"unavailable");
  assert.equal((await captureSocialContinuity(root,key,opts)).status,"unavailable");
  assert.equal(friday.visits.length,1);
  const receipt=await readSourceCoverage(root,at,"session");
  assert.equal(receipt?.rows[0].status,"rate_limit");
  assert.equal(receipt?.rows[0].failedCheck,"mentions");
  assert.ok(receipt?.rows.slice(1).every(x=>x.status==="skipped" && !x.failedCheck));
});
