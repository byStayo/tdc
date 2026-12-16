import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {analystIndex,authorShares,allChannels} from "../scripts/fifteen-calendar.ts";
import {FAMILIES} from "../lib/consensus/registry.ts";
import {RANGE_FUNDS,type RangeFund} from "../lib/consensus/regular-session-range.ts";
import {checkPreview,iso,originalPath,requests,type Preview} from "../lib/consensus/fifteen-history.ts";
import {activeTime,coverageMap,extractEdges,weekends} from "../lib/consensus/fifteen-premarket.ts";
import {assessFifteen,screen,simultaneousLower} from "../lib/consensus/fifteen-study.ts";
import type {TrainingRow} from "../lib/consensus/learning.ts";

const header={"content-type":"application/json",date:"Sun, 13 Dec 2026 23:41:31 GMT","x-feed":"consolidated"};
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
function fake(text:string,key:string,extra:Record<string,string>={}):Preview{
  return {text,path:originalPath("SPY",key),sha256:hash(text),retrievedAt:"2026-12-13T23:41:31.522Z",headers:{...header,...extra}};
}
test("the free collection requests every fund and a closed set of New York premarket clocks",()=>{
  assert.equal(requests.length,95);
  const paths=requests.map(({fund,key})=>originalPath(fund,key));
  assert.equal(new Set(paths).size,95);
  assert.equal(paths.filter(p=>p.startsWith("bars/")&&p.includes("adjust=raw")).length,20);
  assert.ok(paths.every(p=>p.includes("hours=extended")&&!p.includes("query/")&&!p.includes("token")));
  assert.throws(()=>originalPath("SPY","2025-11"),/Unknown/);
  const doc=fake("{}", "2025-05");
  for(const altered of [{...doc,text:"other"},{...doc,headers:{...doc.headers,"x-bars-charged":"1"}},
    {...doc,headers:{...doc.headers,"x-feed":"iex"}},{...doc,headers:{...doc.headers,"x-next-cursor":"page"}},
    {...doc,path:originalPath("TLT","2025-05")}]){
    assert.throws(()=>checkPreview(altered,"SPY","2025-05"),/Unverified/);
  }
});

test("the extended trading weekend changes with New York and each daily page supplies exactly one side",()=>{
  for(const [start,hours] of [["2025-01-03",48],["2025-03-07",47],["2025-10-31",49]] as const){
    const spans=weekends(Date.parse(start),Date.parse(start)+4*86_400_000);
    assert.equal(spans.length,1);
    assert.equal((spans[0].end-spans[0].start)/3_600_000,hours);
  }
  for(const [zone,offset,side] of [["UTC-09:00",540,1],["UTC-08:00",480,1],
    ["UTC+09:30",870,2],["UTC+10:30",810,2]] as const){
    const first=Date.parse("2024-12-16")+offset*60_000;
    const rows=Array.from({length:335},(_,i)=>({symbol:"SPY",symbol_id:10860,is_gap:false,gap_fill_method:0,
      timestamp:iso(first+i*86_400_000).replace(".000Z","Z"),trade_count:1,open:1,close:2}));
    const doc=()=>fake(rows.map(r=>JSON.stringify(r)).join("\n"),zone,{"content-type":"application/x-ndjson",
      "x-hours":"extended","x-session":zone+" 00:00","x-format":"jsonl","x-row-count":"335",
      "x-preview-from":"2024-12-10T18:45:12Z","x-data-through":"2026-12-12T00:59:00Z"});
    assert.equal(extractEdges(doc(),"SPY",zone).get(first),side);
    rows[0].timestamp=rows[1].timestamp;
    assert.throws(()=>extractEdges(doc(),"SPY",zone),/incorrect price/);
  }
});

test("the gap map moves actual boundaries inward and rejects lost trades and inconsistent totals",()=>{
  const start="2025-05-01T08:00:00Z",end="2025-05-01T13:29:00Z";
  const data={start,end,ticker:"SPY",dataset:"stocks/us",feed:"consolidated",timeframe:"1m",
    hours:"extended",bars:330,present:326,breaks:[],reliable:true,witness:"iex",
    missing:{traded:0,reasons:{},this_ticker:3,venue_break:0,market_wide:1},
    ranges:[{start,end:"2025-05-01T08:02:00Z",kind:"this_ticker",bars:2,traded:0},
      {start:"2025-05-01T13:28:00Z",end,kind:"market_wide",bars:1,traded:0},
      {start:end,end:"2025-05-01T13:30:00Z",kind:"this_ticker",bars:1,traded:0}]};
  const inspect=()=>coverageMap(fake(JSON.stringify(data),"2025-05"),"SPY","2025-05");
  assert.deepEqual(activeTime(inspect(),"2025-05-01"),{active:326,first:"2025-05-01T08:02:00.000Z",last:"2025-05-01T13:27:00.000Z"});
  assert.throws(()=>activeTime(inspect(),"2025-05-02"),/Missing/);
  Object.assign(data.ranges[2],{reason:"missing_data",traded:1});
  assert.throws(inspect,/totals/);
  Object.assign(data.missing,{traded:1,reasons:{missing_data:1}});
  assert.equal(activeTime(inspect(),"2025-05-01"),null);
  data.ranges[2].start="2025-05-01T13:28:00Z";
  assert.throws(inspect,/gap/);
  data.reliable=false;
  assert.throws(inspect,/independent/);
});

test("X participation and closed-month actions require every author threshold and an intervening month",()=>{
  const counts=Object.fromEntries(RANGE_FUNDS.map((f,i)=>[f,[22,10+i]])) as Record<RangeFund,[number,number]>;
  assert.deepEqual(authorShares(counts),[10,11,12,13,14].map(n=>Math.log(n/60)));
  counts.TLT[1]=9;
  assert.equal(authorShares(counts),null);
  assert.equal(authorShares({SPY:[20,20]}),null);
  counts.TLT[1]=23;
  assert.throws(()=>authorShares(counts),/totals/);
  const months=[{month:"2024-11",values:{upgrades:39,downgrades:21}},
    {month:"2024-12",values:{upgrades:0,downgrades:26}}];
  assert.deepEqual(analystIndex("2025-01-31",months),{month:"2024-11",value:.3});
  assert.equal(analystIndex("2025-02-01",months).value,-1);
  assert.throws(()=>analystIndex("2025-01-02",months.slice(1)),/missing/);
});

test("all fifteen inputs and five controls are fixed and only complete panels can clear the study",()=>{
  assert.deepEqual([...allChannels].sort(),FAMILIES.map(f=>f.id).sort());
  const cases=["twelve","macro","technicals","prevalence","coin"].map(control=>({control,gain:.02,lower:.001}));
  assert.ok(screen(cases));
  assert.equal(screen(cases.slice(1)),false);
  assert.equal(screen([{...cases[0],gain:.01},...cases.slice(1)]),false);
  assert.equal(screen([{...cases[0],lower:0},...cases.slice(1)]),false);
  assert.throws(()=>simultaneousLower(Array(19).fill(0)),/Missing/);
  assert.equal(simultaneousLower(Array(26).fill(.25)),.25);
  const rows:TrainingRow[]=Array.from({length:123},(_,i)=>{
    const day=iso(Date.parse("2025-01-01")+i*86_400_000).slice(0,10);
    return {id:"SPY:"+day,engineVersion:"test",issuedAt:day+"T13:00:00.000Z",labelKnownAt:day+"T20:00:00.000Z",
      features:allChannels.map((_,j)=>Math.cos(i+j)),up:i%3===0?1:0};
  });
  const study=assessFifteen("SPY",rows);
  assert.equal(study.summary.split.test,25);
  assert.equal(study.summary.split.train,73);
  assert.equal(study.summary.omissions.length,16);
  assert.equal(Object.keys(study.privateResults.fits).length,20);
  assert.throws(()=>assessFifteen("SPY",rows.slice(0,119)),/training/);
  assert.throws(()=>assessFifteen("SPY",rows.map(r=>({...r,features:[1,...r.features.slice(1)]}))),/training/);
});

test("only a confirmed free account can request earlier raw pages and each page leaves room for the publisher",async()=>{
  const {earlierPage}=await import("../lib/consensus/fifteen-extension.ts");
  const {earlierRequests,freeAccountRoute,barLimit,originalFile}=await import("../lib/consensus/fifteen-history.ts");
  assert.equal(earlierRequests.length,80);
  assert.equal(earlierRequests.filter(x=>freeAccountRoute(x.key)).length*barLimit,8000);
  assert.equal(new Set([...earlierRequests,...requests].map(x=>originalFile(".",x.fund,x.key))).size,175);
  for(const [free,paid,extra] of [[150000,1,0],[100399,0,0],[160000,0,4]]){
    let reads=0;
    const send=async(url:string)=>{
      reads++;
      const r=new Response("test",{headers:{"x-bars-remaining":String(free+paid),"x-bars-paid-remaining":String(paid),
        "x-bars-charged":String(extra)}});
      return Object.defineProperty(r,"url",{value:url});
    };
    await assert.rejects(earlierPage("SPY","earlier-UTC-09:00",send),/free/);
    assert.equal(reads,1);
  }
  let read=0;
  const send=async(url:string)=>{
    read++;
    const first=Date.parse("2024-01-03T09:00:00Z");
    const lines=Array.from({length:273},(_,i)=>JSON.stringify({symbol:"SPY",symbol_id:10860,is_gap:false,
      gap_fill_method:0,timestamp:iso(first+i*86_400_000).replace(".000Z","Z"),trade_count:1,open:1,close:2}));
    const r=new Response(read===1?"empty":lines.join("\n"),{headers:{
      "x-bars-remaining":read===1?"170000":"169700","x-bars-paid-remaining":"0","x-bars-charged":read===1?"0":"300",
      "content-type":"application/x-ndjson","x-hours":"extended","x-format":"jsonl","x-data-through":"2026-12-12T00:59:00Z",
      "x-session":"UTC-09:00 00:00","x-feed":"consolidated","x-row-count":"273","date":header.date,
      "set-cookie":"omit",authorization:"omit",
    }});
    return Object.defineProperty(r,"url",{value:url});
  };
  const doc=await earlierPage("SPY","earlier-UTC-09:00",send,()=>"2026-12-13T23:41:31.522Z");
  assert.equal(read,2);
  assert.match(doc.path,/start=2024-01-01&end=2024-12-31/);
  assert.doesNotMatch(JSON.stringify(doc),/omit|cookie|authorization/);
});

test("earlier edges must agree on all overlapping observations including the last day",async()=>{
  const {compareEdges}=await import("../lib/consensus/fifteen-premarket.ts");
  const end=Date.parse("2024-12-30T14:30:00Z");
  const series=new Map(Array.from({length:10},(_,i)=>[end-i*86400000,1+i]));
  assert.equal(compareEdges(series,new Map(series),"UTC+09:30"),10);
  assert.throws(()=>compareEdges(series,new Map(series).set(end,1.01),"UTC+09:30"),/disagree/);
  const missing=new Map(series);
  missing.delete(end);
  assert.throws(()=>compareEdges(series,missing,"UTC+09:30"),/disagree/);
  const short=new Map([...series].slice(0,7));
  assert.throws(()=>compareEdges(short,short,"UTC+09:30"),/Incomplete/);
});
test("an earlier map is specific to the requested New York date and fund",()=>{
  const key="earlier-2024-02";
  const data={start:"2024-02-01T09:00:00Z",end:"2024-02-01T14:29:00Z",ticker:"SPY",dataset:"stocks/us",
    feed:"consolidated",timeframe:"1m",hours:"extended",bars:330,present:330,breaks:[],reliable:true,witness:"iex",
    missing:{traded:0,reasons:{},this_ticker:0,venue_break:0,market_wide:0},ranges:[]};
  const doc=fake(JSON.stringify(data),key);
  const map=coverageMap(doc,"SPY",key);
  assert.deepEqual(activeTime(map,"2024-02-01"),{active:330,first:"2024-02-01T09:00:00.000Z",last:"2024-02-01T14:29:00.000Z"});
  assert.throws(()=>activeTime(map,"2024-02-02"),/Missing/);
  assert.throws(()=>coverageMap(doc,"QQQ",key),/Unverified/);
  assert.throws(()=>coverageMap(fake(JSON.stringify({...data,ticker:"TLT"}),key),"SPY",key),/minute map/);
});

test("the dashboard withholds forecasts if the owner-only packet is incomplete or has been edited",async()=>{
  const {privateFifteenStatus,renderFifteen}=await import("../lib/consensus/private-fifteen-status.ts");
  const {mkdir,mkdtemp,rm,writeFile}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const root=await mkdtemp(join(tmpdir(),"test-dc-fifteen-"));
  try{
    assert.equal(renderFifteen(await privateFifteenStatus(root)),"");
    const path=join(root,".consensus/private-research/fifteen-v1");
    await mkdir(path,{recursive:true,mode:0o700});
    assert.equal(await privateFifteenStatus(root),"review");
    await writeFile(join(path,"comparison.json"),'{"results":["<script>bad</script>"]}',{mode:0o600});
    const html=renderFifteen(await privateFifteenStatus(root));
    assert.match(html,/Verify the original inputs/);
    assert.doesNotMatch(html,/passed|<script|<table|cf-plot/);
  }finally{await rm(root,{recursive:true,force:true});}
});

test("total options activity can change even if the asset manager net does not",async()=>{
  const {changeInInterest}=await import("../lib/consensus/fifteen-interest.ts");
  const positions=(interest:number)=>({label:"DJIA",units:"$5",interest,net:7});
  const prior={date:"2025-02-04",futures:positions(200),combined:positions(210)};
  const now={date:"2025-02-11",futures:positions(150),combined:positions(165)};
  assert.equal(changeInInterest(prior,now),5/150);
  assert.equal(changeInInterest(prior,{...now,combined:positions(151)}),-9/150);
  assert.throws(()=>changeInInterest(prior,{...now,date:"2025-02-18"}),/Noncomparable/);
  assert.throws(()=>changeInInterest(prior,{...now,combined:positions(149)}),/Noncomparable/);
  assert.throws(()=>changeInInterest(prior,{...now,futures:{...now.futures,units:"$10"}}),/Noncomparable/);
  assert.throws(()=>changeInInterest(prior,{...now,combined:{...now.combined,label:"Other"}}),/Noncomparable/);
});
