import test from "node:test";
import assert from "node:assert/strict";
import {mkdir, mkdtemp, readdir, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {collectMarketHistoryFundReference} from "../lib/consensus/marketparquet-market-history.ts";
import {weekdayArchiveReferences} from "../lib/consensus/weekday-archive-references.ts";
import {prepareArchiveControls} from "../lib/consensus/private-archive-controls.ts";
import type {PrivatePriceQueue} from "../lib/consensus/private-price-queue.ts";
import type {MarketParquetIssuerCash} from "../lib/consensus/marketparquet-market-history.ts";

const edition="2026-12-15T12-53-18-971Z", mode={weekday:true,freePriceAccount:true};
const registration={control:"market-history",schemaVersion:1,registeredAt:"2026-11-24T07:50:21.524Z"} as const;
const dates=["2026-12-14","2026-11-25"];
type Hooks=NonNullable<Parameters<typeof weekdayArchiveReferences>[3]>;
const hooks: Hooks={
  policy:async()=>registration,
  queue:async(_,asOf,registeredAt)=>({edition,asOf,registeredAt,jobs:dates.map((day,i)=>
    ({day,symbol:"TLT",editions:i?4:9}))} as PrivatePriceQueue),
  check:(root,q,capture,reader,_,visit)=>prepareArchiveControls(root,q,capture,reader,async()=>(
    {TLT:[{session:"2026-12-01",amount:0.28}]} as MarketParquetIssuerCash),visit)
};

async function fixture<T>(run:(root:string,folder:string)=>Promise<T>) {
  const root=await mkdtemp(join(tmpdir(),"tdc-weekday-prices-"));
  try {
    const folder=join(root,".consensus/private-market-history");
    await mkdir(folder,{recursive:true,mode:0o700});
    await writeFile(join(folder,"credentials.json"),JSON.stringify({apiKey:"synthetic"}),{mode:0o600});
    return await run(root,folder);
  } finally { await rm(root,{recursive:true,force:true}); }
}

function feed(calls:string[],options:{last?:string;paid?:string;left?:string;badSplit?:boolean;broken?:boolean}={}):typeof fetch {
  return async (url,init)=>{
    const u=new URL(String(url)), q=u.searchParams;
    const last=options.last ?? "2026-12-14T22:00:00Z";
    if (u.pathname==="/api/v1/stocks/us/TLT") {
      calls.push("catalogue");
      assert.ok(!new Headers(init?.headers).has("authorization"));
      if (options.broken) throw Error("Directory offline");
      return Response.json({dataset:"stocks/us",contract:{status:"active",exchange:"NASDAQ"},ticker:"TLT",
        bars:{timeframes:[{timeframe:"1m",feed:"consolidated",venue:"US consolidated tape",last}]}});
    }
    const headers={"x-bars-remaining":options.left ?? "172000","x-bars-paid-remaining":options.paid ?? "0",
      date:new Date("2026-12-15T10:00:00Z").toUTCString(),"content-type":"application/x-ndjson"};
    assert.ok(new Headers(init?.headers).has("authorization"));
    if (u.pathname==="/query/v1/fee-rules") {calls.push("allowance");return new Response("",{headers});}
    assert.equal(q.get("start"),q.get("end"));
    if (u.pathname==="/query/v1/corporate-actions") {
      calls.push("actions");
      return new Response("",{headers:{...headers,"x-row-count":"0","x-bars-charged":"0"}});
    }
    assert.equal(u.pathname,"/query/v1/bars/stocks/us/TLT/1h");
    const open=q.get("tz")==="Asia/Kolkata";
    calls.push(q.get("start")+"-"+q.get("adjust")+"-"+(open?"open":"close"));
    const bar={timestamp:q.get("start")+(open?"T14:30:00Z":"T20:00:00Z"),symbol:"TLT",symbol_id:11418,
      open:options.badSplit&&q.get("adjust")==="splits"?83.8:83.9,high:85,low:83,close:84.1,
      volume:2000,vwap:84,trade_count:15,is_gap:false,gap_fill_method:0};
    return new Response(JSON.stringify(bar)+"\n",{headers:{...headers,"x-row-count":"1","x-bars-charged":"100",
      "x-session":open?"Asia/Kolkata 00:00":"exchange America/New_York 00:00","x-feed":"consolidated","x-data-through":last}});
  };
}

test("two eligible sessions share one catalogue and reopen four clocks and cash from disk",async()=>fixture(async (root,folder)=>{
  const calls:string[]=[];
  const run=()=>weekdayArchiveReferences(root,edition,mode,{...hooks,fetcher:feed(calls)});
  const fresh=await run();
  assert.ok(fresh && "verified" in fresh);
  assert.deepEqual([fresh.status,fresh.verified,fresh.coveredTargets],["checked",2,13]);
  assert.deepEqual([fresh.directories,fresh.allowanceChecks,fresh.dataRequests],[1,4,10]);
  assert.equal((await readdir(join(folder,"firstrate-controls"))).length,8);
  assert.equal((await readdir(join(folder,"firstrate-actions"))).length,2);
  calls.length=0;
  const replay=await run();
  assert.ok(replay && "verified" in replay);
  assert.deepEqual(replay.jobs,fresh.jobs);
  assert.deepEqual(calls,[]);
  assert.doesNotMatch(JSON.stringify(fresh),/83\.9|84\.1|0\.28|Bearer|synthetic|proof|returnPct/);
}));

test("a delayed catalogue keeps a usable older date and retries only the unsettled one on the next visit",async()=>fixture(async root=>{
  const calls:string[]=[];
  const stale=await weekdayArchiveReferences(root,edition,mode,{...hooks,fetcher:feed(calls,{last:"2026-11-25T22:00:00Z"})});
  assert.ok(stale && "jobs" in stale);
  assert.deepEqual(stale.jobs.map(j=>j.state),["catalogue","verified"]);
  assert.deepEqual([stale.coveredTargets,stale.directories,stale.dataRequests],[4,1,5]);
  calls.length=0;
  const recovered=await weekdayArchiveReferences(root,edition,mode,{...hooks,fetcher:feed(calls)});
  assert.ok(recovered && "jobs" in recovered);
  assert.deepEqual([recovered.verified,recovered.dataRequests],[2,5]);
  assert.ok(!calls.some(c=>c.startsWith("2026-11-25")));
}));

test("no capture without enrollment, a matching draft or weekday authority",async()=>{
  const calls:string[]=[];
  const setup={...hooks,fetcher:feed(calls)};
  for(const m of [{...mode,weekday:false},{...mode,freePriceAccount:false}])
    assert.equal(await weekdayArchiveReferences(".",edition,m,{...setup,policy:async()=>assert.fail()}),undefined);
  assert.deepEqual(await weekdayArchiveReferences(".",edition,mode,{...setup,policy:async()=>null}),{status:"unregistered"});
  await assert.rejects(weekdayArchiveReferences(".",edition.replace("15T","14T"),mode,setup),/registration|registered/);
  await assert.rejects(weekdayArchiveReferences(".","none",mode,setup),/base edition/);
  assert.deepEqual(calls,[]);
});

test("an interrupted registration stops at the directory, before the credentialed request",async()=>fixture(async root=>{
  let active=true;
  const calls:string[]=[],network=feed(calls);
  const status=await weekdayArchiveReferences(root,edition,mode,{...hooks,policy:async()=>active?registration:null,
    fetcher:async(input,init)=>{active=false;return network(input,init);}});
  assert.equal(status?.status,"registration_changed");
  assert.deepEqual(calls,["catalogue"]);
}));

test("a paid balance or depleted reserve never requests bars or actions",async()=>fixture(async root=>{
  for(const limits of [{paid:"1"},{left:"10999"}]){
    const calls:string[]=[];
    const result=await weekdayArchiveReferences(root,edition,mode,{...hooks,fetcher:feed(calls,limits)});
    assert.equal(result?.status,"allowance");
    assert.deepEqual(calls,["catalogue","allowance"]);
  }
}));

test("source failure stays unavailable and conflicting price bases cannot clear a comparison",async()=>fixture(async root=>{
  const calls:string[]=[];
  for (const opts of [{broken:true},{last:"2099-12-25T22:00:00Z"},{badSplit:true}]) {
    calls.length=0;
    const result=await weekdayArchiveReferences(root,edition,mode,{...hooks,fetcher:feed(calls,opts)});
    assert.ok(result && "verified" in result);
    assert.deepEqual([result.verified,result.coveredTargets,result.status],[0,0,"review"]);
    if (!opts.badSplit) assert.deepEqual(calls,["catalogue"]);
  }
}));

test("each reader retains its own controls with or without a shared public directory",async()=>{
  for(const [feedOptions,baseline] of [[{},4],[{last:"2026-11-25T22:00:00Z"},3],[{badSplit:true},4]] as const) {
    async function measure(shared:boolean) {
      const calls:string[]=[];
      const result=await fixture(async root=>{
        const reader:typeof collectMarketHistoryFundReference = (...[r,s,d,c,replay,options])=>
          collectMarketHistoryFundReference(r,s,d,c,replay,shared?options:{...options,catalogue:undefined});
        return weekdayArchiveReferences(root,edition,mode,{...hooks,fetcher:feed(calls,feedOptions),
          check:(r,q,cap,_,issuers,visit)=>hooks.check!(r,q,cap,reader,issuers,visit)});
      });
      return {calls,result};
    }
    const old=await measure(false), current=await measure(true);
    assert.equal(old.calls.filter(c=>c==="catalogue").length,baseline);
    assert.equal(current.calls.filter(c=>c==="catalogue").length,1);
    assert.deepEqual(current.calls.filter(c=>c!=="catalogue"),old.calls.filter(c=>c!=="catalogue"));
    assert.deepEqual(current.result,{...old.result,directories:1});
  }
});

test("stopping before a visit prevents even a public request",async()=>fixture(async root=>{
  const calls:string[]=[];
  const result=await weekdayArchiveReferences(root,edition,mode,{...hooks,fetcher:feed(calls),signal:AbortSignal.abort()});
  assert.ok(result && "jobs" in result);
  assert.equal(result.status,"deferred");
  assert.deepEqual(calls,[]);
  assert.ok(result.jobs.every(j=>j.state==="deferred"));
}));
