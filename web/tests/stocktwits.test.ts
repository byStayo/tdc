import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as nodeTest, type TestContext } from "node:test";
import { createHash } from "node:crypto";
import { fundLanguageCheck, validFundCheck } from "../lib/consensus/stocktwits-views.ts";
import { currentFixedSample, currentStockDiscussion, fixedDelivery, fixedSampleStatus } from "../lib/consensus/stocktwits-reader.ts";
import { currentDigestTable } from "../lib/consensus/current-digest-table.ts";
import { currentDigest } from "../lib/consensus/current-digest.ts";
import { renderFixedCoverage } from "../lib/consensus/private-study-board.ts";
import { checkFixedTone, checkSocialTone, socialStatus } from "../lib/consensus/private-social-status.ts";
import { acquirePublicationLock } from "../lib/publication-lock.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { compareStocktwitsDepth, collectStocktwits, collectStocktwitsVisit, collectStocktwitsSample, privateStocktwitsSample, privateStocktwits, weekdayStocktwits } from "../lib/consensus/stocktwits.ts";

const funds=[["SPY",7271,"NYSEArca"],["QQQ",9581,"NASDAQ"],["IWM",5930,"NYSEArca"],
  ["DIA",4979,"NYSEArca"],["TLT",7428,"NASDAQ"]] as const;
// Keep generated messages and the provider clock together even when another
// suite delays this file by more than the five-minute collection window.
// The clock is local to each test. Real deadlines and timers stay active.
const cutoff = "2026-12-14T18:00:00.000Z";
function test(name: string, check: (context: TestContext) => void | Promise<void>) {
  return nodeTest(name, context => {
    context.mock.timers.enable({ apis: ["Date"], now: Date.parse(cutoff) + 5_000 });
    return check(context);
  });
}

const tick=(seconds:number)=>new Date(Date.parse(cutoff)-seconds*1000).toISOString().replace(".000Z","Z");
const now=()=>new Date().toUTCString();
const response=(data:unknown)=>new Response(JSON.stringify(data),{headers:{"content-type":"application/json",date:now()}});
function fixture(input:Parameters<typeof fetch>[0],count=12,offset=0,more=false) {
  const url=new URL(String(input));
  const [symbol,id,exchange]=funds.find(([ticker])=>url.pathname.endsWith("/"+ticker+".json"))!;
  const s={symbol,id,exchange,region:"US",instrument_class:"ExchangeTradedFund"};
  const messages=Array.from({length:count},(_,j)=>{
    const i=offset+j;
    return {id:810000-i,body:"$"+symbol+" will "+(i%2 ? "fall" : "rise")+" today. Example "+i,created_at:tick(i),
      discussion:null as unknown,conversation:null as unknown,reshare_message:null as unknown,
      user:{id:94000+i,username:"private-name"},symbols:[s],
      entities:{sentiment:{basic:i%2 ? "Bearish" : "Bullish"} as {basic:string}|null}};
  });
  return {response:{status:200},symbol:s,cursor:{more,max:messages.at(-1)?.id},messages};
}

test("a stale visit rejects all feeds before the first request", async t => {
  t.mock.timers.tick(295_001);
  let calls = 0;
  await assert.rejects(collectStocktwitsVisit(cutoff, async () => {
    calls++;
    throw Error("unexpected request");
  }), /fresh private Stocktwits cutoff/);
  assert.equal(calls, 0);
});

test("all five public streams use bounded, anonymous API calls and compare single-fund self-tags with text",async()=>{
  const requests:string[]=[];
  const report=await collectStocktwits(cutoff,async(url,init)=>{
    requests.push(String(url));
    assert.equal(init?.credentials,"omit");assert.equal(init?.redirect,"error");
    assert.equal(new Headers(init?.headers).get("authorization"),null);
    return response(fixture(url));
  });
  assert.equal(report.status,"ok");
  assert.deepEqual(requests,funds.map(([symbol])=>"https://api.stocktwits.com/api/2/streams/symbol/"+symbol+".json?limit=30"));
  assert.equal(Date.parse(report.expiresAt)-Date.parse(cutoff),86400000);
  assert.deepEqual(report.readings.map(r=>r.instrument),funds.map(([s])=>s));
  for(const r of report.readings) {
    assert.equal(r.participants,12);assert.equal(r.taggedParticipants,12);
    assert.deepEqual(r.text,{upward:6,downward:6,mixed:0,unclassified:0});
    assert.equal(r.language?.latestExplicit,12);
    assert.equal(r.language?.prospective,12);
    assert.equal(r.tone?.comparison?.tagged,12);
    assert.equal(r.tone?.comparison?.toneCovered,12);
    assert.equal(r.tone?.comparison?.tagVsTone?.upward.upward,6);
    assert.equal(r.tone?.comparison?.tagVsTone?.downward.downward,6);
    assert.equal(r.tagVsText?.upward.upward,6);
    assert.equal(r.tagVsText?.downward.downward,6);
  }
  assert.doesNotMatch(JSON.stringify(report),/private-name|81000|94000|Example|will rise|https?:/);
});

test("suppressed calls have anonymous reason totals only when ten distinct accounts abstain",async()=>{
  for(const count of [9,10,12]){
    const result=await collectStocktwits(cutoff,async url=>{
      const d=fixture(url);
      for(let i=0;i<count;i++)
        d.messages[i].body="$"+d.symbol.symbol+(i<5 ? " will rise if inflation eases " : " volume chart ")+i;
      return response(d);
    });
    for(const r of result.readings){
      assert.equal(r.participants,12);
      assert.equal(r.text?.unclassified,count);
      assert.deepEqual(r.abstentions,count<10 ? null :
        {guardedContext:5,noSingleSubject:0,noAttachedDirection:count-5});
    }
    assert.doesNotMatch(JSON.stringify(result),/volume chart|eases|private-name|81000|94000/i);
  }
});

test("tag threshold is separate from discussion size and an untagged latest post cannot inherit an older tag",async()=>{
  const r=await collectStocktwits(cutoff,async url=>{
    const d=fixture(url,22),m=d.messages;
    m[0].entities.sentiment=null;m[1].entities.sentiment=null;
    m[2].user=m[0].user;m[3].user=m[0].user;
    m[4].conversation={parent_message_id:8,in_reply_to_message_id:8};
    m[5].reshare_message={id:9};
    m[6].symbols.push(m[6].symbols[0]);
    m[7].body+=" calls";
    m[8].body=m[9].body+" https://example.com/duplicate";
    m[10].discussion={};
    m[11].conversation={parent_message_id:m[11].id,in_reply_to_message_id:null};
    m[11].entities.sentiment=null;
    m[21].created_at=tick(86400);
    return response(d);
  });
  for(const s of r.readings){
    assert.equal(s.state,"window");assert.equal(s.withinWindow,21);
    assert.equal(s.copied,2);assert.equal(s.participants,12);assert.ok(s.text);
    assert.equal(s.tone?.comparison,null);
    assert.equal(s.taggedParticipants,9);assert.equal(s.tagVsText,null);
  }
});

test("cross-page cursor, date and listing corruption withhold the whole affected sample",async()=>{
  const report=await collectStocktwits(cutoff,async url=>{
    const page2=String(url).includes("&max=");
    const p=fixture(url,12,page2?12:0,!page2);
    if(page2){
      assert.equal(new URL(String(url)).searchParams.get("max"),"809989");
      if(p.symbol.symbol==="SPY")p.messages[0].id=809989;
      if(p.symbol.symbol==="QQQ")p.messages[0].created_at=tick(0);
      if(p.symbol.symbol==="IWM")p.messages[0].symbols[0].id=0 as never;
      if(p.symbol.symbol==="DIA")p.messages[0].created_at="bad clock";
    }
    return response(p);
  });
  assert.equal(report.status,"partial");
  assert.ok(report.readings.slice(0,4).every(r=>r.state==="invalid" && r.text===null && r.tagVsText===null && r.participants===null));
  assert.equal(report.readings.at(-1)!.participants,24);
});

test("access and rate errors stop all later requests, including additional pages",async()=>{
  for(const status of [401,403,429]){
    let requests=0;
    const report=await collectStocktwits(cutoff,async url=>++requests===1?response(fixture(url,12,0,true)):new Response(null,{status}));
    assert.equal(requests,2);assert.equal(report.status,"unavailable");
    assert.equal(report.readings[1].state,status===429?"rate_limited":"access");
    assert.ok(report.readings.every(r=>r.tagVsText===null && r.text===null));
  }
});

test("hard cap never claims a full day, even with fresh data on the last page",async()=>{
  let pages=0;
  const report=await collectStocktwits(cutoff,async url=>{
    const off=new URL(String(url)).searchParams.get("max");
    pages++;
    return response(fixture(url,1,off ? 810001-Number(off) : 0,true));
  });
  assert.equal(pages,100);assert.equal(report.status,"partial");
  assert.ok(report.readings.every(r=>r.state==="page_limit" && r.pages===20 && !r.complete));
});

test("a busy fund uses unspent pages from finished streams without starving them or exceeding the total allowance",async()=>{
  for(const length of [27,97]) {
    const requests:string[]=[];
    const report=await collectStocktwits(cutoff,async url=>{
      const path=new URL(String(url));
      const symbol=path.pathname.split("/").at(-1)!.split(".")[0];
      requests.push(symbol);
      const prior=path.searchParams.get("max");
      const i=prior?810001-Number(prior):0;
      return response(fixture(url,1,i,symbol==="SPY" && i+1<length));
    });
    assert.deepEqual(requests.slice(0,5),funds.map(([t])=>t));
    assert.equal(requests.length,Math.min(length+4,100));
    assert.equal(report.readings[0].pages,Math.min(96,length));
    assert.ok(report.readings.slice(1).every(x=>x.state==="end"&&x.pages===1));
    assert.equal(report.readings[0].state,length===27 ? "end" : "page_limit");
    assert.equal(report.status,length===27 ? "ok" : "partial");
  }
});

test("failed requests also consume the 100-call allowance",async()=>{
  let attempts=0;
  const report=await collectStocktwits(cutoff,async url=>{
    const path=new URL(String(url));
    attempts++;
    if(!path.pathname.endsWith("SPY.json"))return new Response(null,{status:502});
    const prior=path.searchParams.get("max");
    return response(fixture(url,1,prior?810001-Number(prior):0,true));
  });
  assert.equal(attempts,100);
  assert.ok(report.readings.every(s=>s.tone===null));
  assert.equal(report.readings[0].pages,96);
  assert.equal(report.readings[0].state,"page_limit");
  assert.ok(report.readings.slice(1).every(r=>r.state==="transport" && r.participants===null));
});

test("the digest reserves the private visit before fetching and writes only anonymous results",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-stocktwits-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const folder=join(root,".editorial");
  let calls=0;
  t.mock.method(globalThis,"fetch",async(url:string)=>{
    calls++;assert.ok(await stat(join(folder,"stocktwits-attempt.json")));
    return response(fixture(url,8));
  });
  assert.equal((await privateStocktwits(folder,cutoff)).status,"ok");
  assert.equal((await privateStocktwits(folder,cutoff)).status,"cooldown");
  assert.equal((await privateStocktwits(folder,tick(90000))).status,"outside_current_window");
  assert.equal(calls,5);
  const path=join(folder,"stocktwits-current.json");
  assert.equal((await stat(path)).mode&0o777,0o600);
  const data=await readFile(path,"utf8");
  assert.doesNotMatch(data,/private-name|Example|http:|username|cursor/);
  await durableJSON(join(folder,"following-digest.json"),{cutoff,expiresAt:JSON.parse(data).expiresAt,
    x:{status:"private-unknown"},instagram:{status:"not_configured"}});
  const status=await socialStatus(root,cutoff);
  assert.equal(status.instagram,"Account not connected");
  assert.ok(status.stocktwits.every(s=>s.tags==="Below tag minimum"));
  assert.ok(!/private-unknown|participants|upward|downward|81000/.test(JSON.stringify(status)));
  const expired=await socialStatus(root,JSON.parse(data).expiresAt);
  assert.equal(expired.instagram,"No current check");
  assert.equal(expired.stocktwitsExpiresAt,null);
  assert.equal(await checkSocialTone(root,JSON.parse(data).expiresAt),null);
  assert.ok((await checkSocialTone(root,cutoff))?.readings.every(s=>s.result==="Below minimum"));
  assert.ok(expired.stocktwits.every(s=>s.tags==="Withheld"));
  assert.ok(JSON.parse(data).readings.every((s:{text:unknown;tagVsText:unknown})=>s.text===null && s.tagVsText===null));
});

test("weekday evidence never touches X, Instagram or the following digest and preserves a competing lock",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-weekday-st-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const folder=join(root,".editorial");
  await durableJSON(join(folder,"following-config.json"),{xPublic:{bearerToken:"synthetic"}});
  const path=join(folder,"following-digest.json");
  await durableJSON(path,{unchanged:true});
  const requests:string[]=[];
  t.mock.method(globalThis,"fetch",async(url:string)=>{
    requests.push(url);
    return new Response(null,{status:429});
  });
  const lock=join(folder,"following-digest.lock");
  const release=await acquirePublicationLock(root,"test-digest","following-digest.lock");
  try {
    const original=await readFile(lock,"utf8");
    await assert.rejects(weekdayStocktwits(root),/busy/);
    assert.equal(await readFile(lock,"utf8"),original);
    assert.deepEqual(requests,[]);
  } finally { await release(); }
  const summary=await weekdayStocktwits(root);
  assert.equal(summary.status,"unavailable");
  assert.deepEqual(requests,["https://api.stocktwits.com/api/2/streams/symbol/SPY.json?limit=30"]);
  assert.deepEqual(JSON.parse(await readFile(path,"utf8")),{unchanged:true});
  assert.doesNotMatch(JSON.stringify(summary),/synthetic|participants|body|username/);
});

test("whole-call comparison catches direct ticker-first statements in either direction for each fund",async()=>{
  const report=await collectStocktwits(cutoff,async url=>{
    const d=fixture(url);
    const fund="$"+d.symbol.symbol;
    const calls=[
      fund+", I'm still bullish.", fund+" I'm bearish for tomorrow",
      fund+" going higher", fund+" heading lower into the close!",
      "I see "+fund+" moving higher next week", "I see "+fund+" going lower",
      fund+" is going to rise on Monday", fund+" is going to drop tomorrow",
      "Still bullish\n"+fund, "Still bearish "+fund,
      "I think "+fund+" goes higher", fund+" will finish red on Friday.",
    ];
    for(const [i,m] of d.messages.entries())m.body=calls[i];
    // Opposite tags must not alter any prediction.
    d.messages[0].entities.sentiment={basic:"Bearish"};
    return response(d);
  });
  assert.equal(report.comparisonMethod,"single-etf-explicit-call-v1");
  for(const r of report.readings){
    assert.equal(r.participants,12);
    assert.deepEqual(r.comparison?.text,{upward:6,downward:6,mixed:0,unclassified:0});
    assert.equal(r.comparison?.tagVsText?.downward.upward,1);
    assert.equal(r.comparison?.tagVsText?.downward.downward,6);
    assert.ok(r.text!.unclassified>0,"the frozen reference remains separate");
  }
  assert.doesNotMatch(JSON.stringify(report),/going higher|81000|94000|tomorrow|I see/);
});

test("single-fund comparison cannot turn unqualified prose or a small cohort into explicit calls",async()=>{
  for(const n of [9,12]){
    const report=await collectStocktwits(cutoff,async url=>{
      const d=fixture(url,n), f="$"+d.symbol.symbol;
      const text=[f+" heading lower?", f+" going higher if yields fall", f+" I am not bullish",
        f+" it was going higher", "He thinks "+f+" goes higher",f+" was down last Friday",
        f+" heading higher then lower", "Sold "+f+" going higher", f+" I doubt it goes lower",
        f+" going higher, maybe", f+" isn't going higher", "Still bullish on bonds "+f];
      for(const [i,m] of d.messages.entries()){
        m.body=text[i];if(i>=9)m.entities.sentiment=null;
      }
      return response(d);
    });
    for(const r of report.readings){
      assert.equal(r.participants,n);
      if(n<10)assert.equal(r.comparison,null);
      else{
        assert.equal(r.comparison?.tagVsText,null);
        assert.deepEqual(r.comparison?.text,{upward:0,downward:0,mixed:0,unclassified:12});
      }
    }
  }
});

test("compare complete forward clauses on identical contributors and keep the tag independent",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-outlook-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const file=join(root,".editorial","stocktwits-current.json");
  const sample=await collectStocktwits(cutoff,async url=>{
    const d=fixture(url),fund="$"+d.symbol.symbol;
    for(const [i,m] of d.messages.entries()) {
      m.body=fund+".\nSession "+i+". "+(i%2 ? "I expect a green open on Monday." : "I expect red tomorrow.");
      if(d.symbol.symbol==="QQQ" && i<3) m.entities.sentiment=null;
    }
    return response(d);
  });
  assert.equal(sample.outlookMethod,"single-etf-forward-clauses-v2");
  for(const r of sample.readings) {
    assert.deepEqual(r.text,{upward:0,downward:0,mixed:0,unclassified:12});
    assert.equal(r.comparison?.text.unclassified,12);
    assert.deepEqual(r.outlook?.text,{upward:6,downward:6,mixed:0,unclassified:0});
    assert.deepEqual(r.outlook?.change,{additional:12,dropped:0,same:0,opposite:0});
    assert.deepEqual(r.outlook?.methods,{stance:0,forecast:12,timed:0});
    assert.equal(r.outlook?.abstentions,null);
    if(r.instrument==="QQQ")assert.equal(r.outlook?.tagVsText,null);
    else assert.equal(r.outlook?.tagVsText?.upward.downward,6);
  }
  assert.doesNotMatch(JSON.stringify(sample),/on Monday|Session|81000|94000|private-name|red tomorrow/i);
  await durableJSON(file,sample);
  const ready=await socialStatus(root,cutoff);
  assert.ok(ready.stocktwits.every(s=>s.outlook==="Explicit views found"));
  assert.equal(ready.stocktwits[1].tags,"Below tag minimum");
  assert.doesNotMatch(JSON.stringify(ready),/upward|downward|unclassified|12 authors/);
  assert.ok((await socialStatus(root,sample.expiresAt)).stocktwits.every(s=>s.outlook==="Withheld"));
  const [a,b,c,d,e]=sample.readings;
  a.outlook!.text.upward=-1;
  b.outlook!.text.downward=11;
  c.participants=9;
  d.complete=false;
  e.state="page_limit";
  await durableJSON(file,sample);
  assert.deepEqual((await socialStatus(root,cutoff)).stocktwits.map(s=>s.outlook),
    ["Withheld","Withheld","Below minimum","Withheld","Withheld"]);
});

test("small, partial or undirected sets have independent thresholds for the clause comparison",async()=>{
  const sample=await collectStocktwits(cutoff,async url=>{
    const off=new URL(String(url)).searchParams.get("max");
    const d=fixture(url,12);
    if (d.symbol.symbol==="SPY") return response(fixture(url,1,off?810001-Number(off):0,true));
    if (d.symbol.symbol==="TLT") return response(fixture(url,9));
    for (const [i,m] of d.messages.entries()) {
      m.body="$"+d.symbol.symbol+(i===0?". I am bullish.":" daily chart "+i);
    }
    return response(d);
  });
  assert.equal(sample.readings[0].state,"page_limit");
  assert.equal(sample.readings[0].outlook,null);
  assert.equal(sample.readings[0].claims,null);
  assert.equal(sample.readings.at(-1)?.outlook,null);
  for(const r of sample.readings.slice(1,4)) {
    assert.equal(r.outlook?.methods,null);
    assert.deepEqual(r.outlook?.abstentions,{guarded:0,ambiguous:0,noView:11,subject:0});
    assert.equal(r.outlook?.text.upward,1);
  }
});

test("direct ETF claims require complete streams, distinct clear authors and a separate matched-tag minimum",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-direct-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const file=join(root,".editorial","stocktwits-current.json");
  const sample=await collectStocktwits(cutoff,async url=>{
    const rows=fixture(url);
    for(const [i,m] of rows.messages.entries()) {
      const ticker=rows.symbol.symbol;
      // Always give the opposite native stance. Self-tags must be invisible to the parser.
      m.body="$"+ticker+(i%2 ? " will rally" : " will fall")+" because of event "+i+".";
      if(ticker==="QQQ" && i<3) m.entities.sentiment=null;
      if(ticker==="IWM" && i<3) m.body="$IWM I hold "+i;
      if(ticker==="DIA" && i<4) m.user.id=100;
      if(ticker==="TLT" && i<4) m.body="$TLT will fall because of duplicates.";
    }
    return response(rows);
  });
  assert.equal(sample.claimMethod,"single-fund-direct-claims-v1");
  const [a,b,c,d,e]=sample.readings;
  assert.deepEqual(a.claims?.direct,{upward:6,downward:6});
  assert.deepEqual(a.claims?.tagVsClaim,{upward:{upward:0,downward:6},downward:{upward:6,downward:0}});
  assert.deepEqual(b.claims?.direct,a.claims?.direct);
  assert.equal(b.claims?.tagVsClaim,null);
  for(const sparse of [c,d,e]) assert.equal(sparse.claims,null);
  assert.doesNotMatch(JSON.stringify(sample),/event |duplicate[s]|private-name|81000|94000/);
  await durableJSON(file,sample);
  const report=await socialStatus(root,cutoff);
  assert.deepEqual(report.stocktwits.map(r=>r.claims),["Matched with tags","Views only","Below minimum","Below minimum","Below minimum"]);
  assert.doesNotMatch(JSON.stringify(report),/upward|downward|author|participants/);
  a.claims!.tagVsClaim!.downward.upward=7;
  b.complete=false;
  c.claims=a.claims;
  await durableJSON(file,sample);
  assert.ok((await socialStatus(root,cutoff)).stocktwits.slice(0,3).every(r=>r.claims==="Withheld"));
  assert.ok((await socialStatus(root,sample.expiresAt)).stocktwits.every(r=>r.claims==="Withheld"));
});

test("text agreement pools one latest author across five complete feeds without pooling any stance",async()=>{
  const run=(count:number,skip=false,broken=false)=>collectStocktwits(cutoff,async url=>{
    const index=funds.findIndex(([ticker])=>String(url).includes("/"+ticker+".json"));
    if (broken && index===3) return new Response(null,{status:403});
    const page=fixture(url,count);
    for(const r of page.messages) r.id+=index*1000;
    if (index===4 && skip) page.messages[0].entities.sentiment=null;
    return response(page);
  });
  const a=await run(12,true);
  assert.deepEqual(a.pooledAgreement,{method:"stocktwits-latest-author-v1",participants:12,tagged:11,covered:11,strict:11,matched:11,
    affect:{method:"vader-sentiment-1.1.3-compound-005-v1",covered:0,matched:null,majority:null}});
  assert.equal((await run(10,true)).pooledAgreement,null);
  assert.equal((await run(12,false,true)).pooledAgreement,null);
  assert.equal((await collectStocktwits(cutoff,async url=>response(fixture(url)))).pooledAgreement,null);
});

test("across-fund agreement requires consistent, fresh anonymous counts, even for individually small streams",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-pooled-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const capture=(masked:number)=>collectStocktwits(cutoff,async url=>{
    const index=funds.findIndex(([ticker])=>String(url).includes("/"+ticker+".json"));
    const page=fixture(url,3,index*3);
    if (index<masked) page.messages[0].body="$"+page.symbol.symbol+" chart. "+index;
    if (index===4) page.messages[1].entities.sentiment={basic:"Bullish"};
    return response(page);
  });
  const path=join(root,".editorial","stocktwits-current.json");
  const a=await capture(2);
  assert.equal(a.pooledAgreement?.participants,15);
  await durableJSON(path,a);
  const result=await checkSocialTone(root,cutoff);
  assert.deepEqual(result?.acrossFunds,{tagged:15,strictCovered:13,toneCovered:13,coveragePct:87,agreementPct:92});
  assert.ok(result?.readings.every(r=>r.result==="Below minimum"));
  assert.equal((await socialStatus(root,cutoff)).stocktwitsCheck,"Tag comparison available");
  assert.equal((await socialStatus(root,a.expiresAt)).stocktwitsCheck,null);
  assert.equal(await checkSocialTone(root,a.expiresAt),null);
  for(const patch of [{matched:14},{strict:16},{participants:16},{covered:9},{tagged:16},{method:"wrong"}]){
    await durableJSON(path,{...a,pooledAgreement:{...a.pooledAgreement,...patch}});
    assert.equal((await checkSocialTone(root,cutoff))?.acrossFunds,null);
  }
  await durableJSON(path,{...a,readings:a.readings.map((r,i)=>i?r:{...r,complete:false})});
  assert.equal((await checkSocialTone(root,cutoff))?.acrossFunds,null);
});

test("VADER checks general mood independently of explicit calls and the native majority, with no retained language",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-affect-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,".editorial","stocktwits-current.json");
  const run=(n:number)=>collectStocktwits(cutoff,async url=>{
    const index=funds.findIndex(([ticker])=>String(url).includes("/"+ticker+".json"));
    const page=fixture(url,3,index*3);
    for (const [i,m] of page.messages.entries()) {
      const id=index*3+i;
      const phrase=id>=n ? "chart @hate https://example.org/love" : id%2===0?"Fantastic results!":"The worst results!";
      m.body="$"+page.symbol.symbol+" "+phrase+" "+id;
      if (id===0 || id===2) m.entities.sentiment={basic:"Bearish"};
    }
    return response(page);
  });
  const a=await run(11);
  assert.equal(a.pooledAgreement?.covered,0);
  const mood=a.pooledAgreement?.affect;
  assert.deepEqual(mood,{method:"vader-sentiment-1.1.3-compound-005-v1",covered:11,matched:9,majority:7});
  assert.doesNotMatch(JSON.stringify(a),/Fantastic|worst|private-name|example.org|94000|81000/);
  await durableJSON(file,a);
  const status=await socialStatus(root,cutoff);
  assert.equal(status.stocktwitsMood,"Tag and majority comparisons available");
  assert.equal((await checkSocialTone(root,cutoff))?.acrossFunds,"Too few paired views");
  assert.deepEqual((await checkSocialTone(root,cutoff))?.generalMood,
    {tagged:15,covered:11,matched:9,majority:7,coveragePct:73,agreementPct:82,majorityPct:64});
  assert.equal((await socialStatus(root,a.expiresAt)).stocktwitsMood,null);
  const b=await run(9);
  assert.equal(b.pooledAgreement?.affect?.matched,null);
  assert.equal(b.pooledAgreement?.affect?.majority,null);
  await durableJSON(file,b);
  assert.equal((await checkSocialTone(root,cutoff))?.generalMood,"Too few paired views");
  for(const patch of [{majority:5},{majority:12},{matched:12},{matched:null},{covered:9},{covered:16},{method:"wrong"}]) {
    await durableJSON(file,{...a,pooledAgreement:{...a.pooledAgreement,affect:{...mood,...patch}}});
    assert.equal((await checkSocialTone(root,cutoff))?.generalMood,null);
  }
  await durableJSON(file,{...a,readings:a.readings.map((r,i)=>i?r:{...r,complete:false})});
  assert.equal((await checkSocialTone(root,cutoff))?.generalMood,null);
});

test("the private financial language comparison uses the exact same people, drops thin samples and expires",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-finance-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,".editorial","stocktwits-current.json");
  const run=(max:number,reverse=false)=>collectStocktwits(cutoff,async url=>{
    const index=funds.findIndex(([ticker])=>String(url).includes("/"+ticker+".json"));
    const page=fixture(url,3,index*3);
    for(const [i,m] of page.messages.entries()){
      const id=index*3+i;
      m.body="$"+page.symbol.symbol+" "+(id>=max?"chart":id%2?"Horrible losses.":"Excellent growth!")+" "+id;
      if(reverse)m.entities.sentiment={basic:id%2?"Bullish":"Bearish"};
    }
    return response(page);
  },new Map([["growth",500],["losses",-550]]));
  const a=await run(12);
  assert.deepEqual(a.pooledAgreement?.finance?.paired,{covered:12,finance:12,general:12,majority:6});
  assert.equal((await run(12,true)).pooledAgreement?.finance?.paired.finance,0);
  assert.doesNotMatch(JSON.stringify(a),/Horrible|growth|private-name|9400|example.org/i);
  await durableJSON(file,a);
  assert.equal((await socialStatus(root,cutoff)).stocktwitsFinance,"Direct comparison available");
  const d=await checkSocialTone(root,cutoff),c=d?.financialLanguage;
  assert.ok(c&&typeof c==="object");
  assert.equal(c.coveragePct,80);
  assert.equal(c.paired?.finance,12);
  assert.equal((await socialStatus(root,a.expiresAt)).stocktwitsFinance,null);
  const small=await run(9);
  assert.equal(small.pooledAgreement?.finance?.matched,null);
  await durableJSON(file,small);
  assert.equal((await checkSocialTone(root,cutoff))?.financialLanguage,"Too few paired views");
  await durableJSON(file,{...a,readings:a.readings.map((r,i)=>i?r:{...r,complete:false})});
  assert.equal((await checkSocialTone(root,cutoff))?.financialLanguage,null);
});

test("a disjoint sample chooses the latest tagged original before classification across all complete streams",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-extra-tags-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,".editorial","stocktwits-current.json");
  const run=(n:number,problem?:"partial"|"copy"|"same-time"|"mixed"|"duplicate"|"reverse"|"missing"|"cross-stream"|"thin-affect")=>
    collectStocktwits(cutoff,async url=>{
      const index=funds.findIndex(([ticker])=>String(url).includes("/"+ticker+".json"));
      if(problem==="partial" && index===4)return new Response("",{status:503});
      const page=fixture(url,12,index*12);
      for(const [j,m] of page.messages.entries()) {
        const k=Math.floor(j/3),author=index*4+k;
        const role=j%3;
        const supplemental=author<n;
        const upward=author%2===0;
        const earlier=role===1;
        m.user.id=94000+(problem==="cross-stream" && author===9 ? 0:author);
        m.created_at=tick(20+role);
        if(problem==="same-time")m.created_at=tick(20);
        if(problem==="duplicate" && index===4 && j===0)m.id=810000;
        m.body="$"+page.symbol.symbol+" "+(upward?"Excellent growth!":"Horrible losses.")+" "+author+" "+role;
        m.entities.sentiment={basic:upward?"Bullish":"Bearish"};
        if(supplemental && role===0)m.entities.sentiment=null;
        if(supplemental && earlier && problem==="reverse")m.entities.sentiment={basic:upward?"Bearish":"Bullish"};
        if(supplemental && earlier && author===0 && problem==="thin-affect")m.body="$SPY bullish";
        if(supplemental && earlier && problem==="missing")m.entities.sentiment=null;
        if(supplemental && earlier && author===0 && problem==="mixed")m.body="$SPY sell or buy?";
        if(supplemental && earlier && author===0 && problem==="copy")m.body="$SPY Excellent growth! 1 0 https://example.org";
        if(supplemental && role===0 && author===1 && problem==="copy")m.body="$SPY Excellent growth! 1 0";
        if(role===2 && problem!=="missing")m.body="$"+page.symbol.symbol+" "+(upward?"Horrible losses.":"Excellent growth!")+author;
      }
      page.messages.sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id-a.id);
      for(const [i,m] of page.messages.entries())if(problem!=="duplicate")m.id=810000-index*12-i;
      return response(page);
    },new Map([["growth",500],["losses",-550]]));
  const a=await run(10);
  const sample=a.pooledAgreement?.earlierTags;
  assert.ok(sample);
  assert.equal(a.pooledAgreement!.participants,20);
  assert.equal(a.pooledAgreement!.tagged,10);
  assert.equal(a.pooledAgreement!.finance?.matched,10);
  assert.equal(sample.tagged,10);
  assert.deepEqual(sample.finance.paired,{covered:10,finance:10,general:10,majority:5});
  assert.equal((await run(10,"reverse")).pooledAgreement?.earlierTags?.finance.matched,0);
  assert.equal((await run(10,"same-time")).pooledAgreement?.earlierTags?.finance.matched,10);
  assert.equal((await run(10,"missing")).pooledAgreement?.earlierTags?.finance.matched,10);
  assert.equal((await run(9)).pooledAgreement?.earlierTags,null);
  assert.equal((await run(10,"mixed")).pooledAgreement?.earlierTags,null);
  assert.equal((await run(10,"cross-stream")).pooledAgreement?.earlierTags,null);
  const thin=(await run(10,"thin-affect")).pooledAgreement?.earlierTags;
  assert.equal(thin?.finance.covered,10);
  assert.equal(thin?.finance.paired,null);
  assert.equal((await run(10,"copy")).pooledAgreement?.earlierTags,null);
  assert.equal((await run(10,"partial")).pooledAgreement,null);
  assert.equal((await run(10,"duplicate")).pooledAgreement,null);
  assert.doesNotMatch(JSON.stringify(a),/Excellent|Horrible|9400|private-name|example.org/);
  await durableJSON(file,a);
  assert.equal((await socialStatus(root,cutoff)).earlierTags,true);
  assert.equal((await checkSocialTone(root,cutoff))?.earlierTags?.matched,10);
  assert.equal((await socialStatus(root,a.expiresAt)).earlierTags,false);
  assert.equal(await checkSocialTone(root,a.expiresAt),null);
  for(const patch of [{tagged:11},{method:"different"},{affect:"unknown"},{author:1},
    {finance:{...sample.finance,covered:9}},{finance:{...sample.finance,paired:{...sample.finance.paired,covered:9}}},
    {finance:{...sample.finance,paired:{...sample.finance.paired,finance:6}}}]){
    await durableJSON(file,{...a,pooledAgreement:{...a.pooledAgreement,earlierTags:{...sample,...patch}}});
    const result=await checkSocialTone(root,cutoff);
    assert.equal(result?.earlierTags,null);
    assert.ok(result?.financialLanguage);
  }
});

import { weekdayFreeFeeds } from "../scripts/collect-following-feeds.ts";

test("weekday newsletters and Stocktwits share one lock, preserve competing runs and report partial delivery", async t => {
  const root = await mkdtemp(join(tmpdir(),"tdc-weekday-pair-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const folder=join(root,".editorial");
  const digest=join(folder,"following-digest.json");
  const lock=join(folder,"following-digest.lock");
  await durableJSON(digest,{unchanged:true});
  await durableJSON(join(folder,"following-config.json"),{doNotRead:true});
  const requests:string[]=[], guards:string[]=[];
  let dropNews=false;
  t.mock.method(globalThis,"fetch",async(input:Parameters<typeof fetch>[0],options:RequestInit)=>{
    const url=new URL(String(input));
    requests.push(url.href);
    guards.push(await readFile(lock,"utf8"));
    if(new Headers(options?.headers).has("authorization"))throw Error("unexpected authorization");
    if(url.hostname==="api.stocktwits.com")return response(fixture(input,12,60));
    if(url.pathname!=="/feed"||dropNews)return new Response(null,{status:503});
    return new Response("<rss><channel><link>"+url.origin+"/</link></channel></rss>");
  });
  const release=await acquirePublicationLock(root,"other-collector","following-digest.lock");
  try {
    const original=await readFile(lock,"utf8");
    await assert.rejects(weekdayFreeFeeds(root),/lock is busy/);
    assert.equal(await readFile(lock,"utf8"),original);
    assert.equal(requests.length,0);
  } finally {await release();}
  const both=await weekdayFreeFeeds(root);
  assert.equal(both.status,"ok");
  assert.equal(both.reading.status,"ok");
  assert.equal(both.stocktwits.status,"ok");
  assert.equal(requests.length,11);
  assert.equal(guards.length,11);
  assert.equal(new Set(guards).size,1);
  assert.ok(requests.every(url=>new URL(url).pathname==="/feed"||new URL(url).hostname==="api.stocktwits.com"));
  const read=JSON.parse(await readFile(join(folder,"newsletter-digest.json"),"utf8"));
  const stock=JSON.parse(await readFile(join(folder,"stocktwits-current.json"),"utf8"));
  assert.equal(read.newsletters.length,6);
  assert.equal(stock.readings.length,5);
  assert.equal(stock.cutoff,read.cutoff);
  assert.equal(stock.expiresAt,read.expiresAt);
  assert.doesNotMatch(JSON.stringify(both),/private-name|will rise|participants|author|tagVsText/);
  const again=await weekdayFreeFeeds(root);
  assert.equal(again.status,"partial");
  assert.equal(again.stocktwits.status,"cooldown");
  assert.equal(again.reading.status,"ok");
  assert.equal(requests.length,17);
  dropNews=true;
  await rm(join(folder,"stocktwits-attempt.json"));
  const half=await weekdayFreeFeeds(root);
  assert.equal(half.status,"partial");
  assert.equal(half.reading.status,"unavailable");
  assert.equal(half.stocktwits.status,"ok");
  assert.deepEqual(JSON.parse(await readFile(digest,"utf8")),{unchanged:true});
  assert.ok(JSON.parse(await readFile(lock,"utf8")).releasedAt);
});

test("fixed depth uses only remaining pages after the complete day and never extends a day backward",async()=>{
  const requested:string[]=[];
  const report=await collectStocktwits(cutoff,async url=>{
    const prior=new URL(String(url)).searchParams.get("max");
    const i=prior?810001-Number(prior):0;
    const page=fixture(url,30,i,true);
    requested.push(page.symbol.symbol);
    for(const [n,row] of page.messages.entries()){
      const j=i+n;
      row.created_at=tick(j<8 ? j : 86400+j);
      if(j===119)row.discussion={};
    }
    return response(page);
  });
  assert.equal(report.attempts,20);
  assert.deepEqual(requested,Array.from({length:4},()=>funds.map(([f])=>f)).flat());
  assert.equal(report.status,"ok");
  for(const [i,r] of report.readings.entries()){
    assert.equal(r.pages,1);
    assert.equal(r.participants,8);
    const detail=report.discussion.rows[i];
    assert.equal(detail.fund,r.instrument);
    assert.deepEqual(detail.hour,{summary:null});
    assert.deepEqual(detail.day,{summary:null});
    assert.equal(detail.recent?.stop,"depth");
    assert.equal(detail.recent?.summary?.people,119);
    assert.deepEqual(detail.recent?.summary?.tags,{upward:60,downward:59});
  }
  assert.doesNotMatch(JSON.stringify(report.discussion),/private-name|81000|94000|Example|will rise|https?:/);
});

test("depth cannot qualify with excluded or post-cutoff records and the one-week boundary is exclusive",async()=>{
  const report=await collectStocktwits(cutoff,async url=>{
    const d=fixture(url,30,0,true);
    for (const [j,row] of d.messages.entries())row.created_at=tick(j<3?j-3:j<12?j:7*86400+j-12);
    return response(d);
  });
  assert.equal(report.attempts,5);
  assert.ok(report.discussion.rows.every(r=>r.recent?.stop==="week" && r.recent.summary===null));
});

test("a missing or malformed continuation cannot spoil a previously completed day",async()=>{
  for(const failure of ["rate","bad","cursor","access"]){
    const result=await collectStocktwits(cutoff,async url=>{
      const second=new URL(String(url)).searchParams.has("max");
      if(second && (failure==="access"||failure==="rate"))
        return new Response(null,{status:failure==="access"?403:429});
      const d=fixture(url,20,second ? (failure==="cursor"?19:20) : 0,!second);
      for (const [n,row] of d.messages.entries()){
        row.created_at=tick(second?100000+n:n<12?n:90000+n);
        if(second && failure==="bad")row.user.id=-1;
      }
      return response(d);
    });
    assert.equal(result.status,"ok");
    assert.equal(result.attempts,["access","rate"].includes(failure)?6:10);
    assert.ok(result.readings.every(r=>r.complete && r.participants===12 && r.pages===1));
    assert.ok(result.discussion.rows.every(r=>r.day?.summary?.people===12 && !r.recent));
  }
});

test("a busy ticker can cover the last hour while the day stays incomplete",async()=>{
  const result=await collectStocktwits(cutoff,async url=>{
    const prior=new URL(String(url)).searchParams.get("max");
    const i=prior?810001-Number(prior):0;
    const d=fixture(url,12,i,true);
    for(const [j,row] of d.messages.entries()){
      row.created_at=tick((i+j)*60);
      if(i+j>=9)row.entities.sentiment=null;
    }
    return response(d);
  });
  assert.equal(result.attempts,100);
  assert.equal(result.status,"partial");
  for(const row of result.discussion.rows){
    assert.equal(row.hour?.summary?.people,60);
    assert.equal(row.hour?.summary?.tags,null);
    assert.equal(row.day,null);
    assert.equal(row.recent?.summary?.people,120);
  }
});

test("a malformed page withholds the affected stream even after it reached the short window",async()=>{
  const result=await collectStocktwits(cutoff,async url=>{
    const second=new URL(String(url)).searchParams.has("max");
    const d=fixture(url,12,second?12:0,!second);
    d.messages[11].created_at=tick(3600);
    return response(d);
  });
  assert.ok(result.discussion.rows.every(r=>!r.day && !r.hour && !r.recent));
});

test("each fund reaches a separate fixed boundary, counting even copied or excluded messages", async () => {
  const offsets = new Map<string, number>();
  const sample = await collectStocktwitsSample(cutoff, async url => {
    const source = fixture(url, 1).symbol;
    const index = funds.findIndex(([fund]) => fund === source.symbol);
    const start = offsets.get(source.symbol) || 0;
    offsets.set(source.symbol, start + 30);
    const page = fixture(url, 30, start, index !== 4);
    for (const [i, r] of page.messages.entries()) {
      const n = i + start;
      r.id += 10000 * index;
      r.user.id += 10000 * index;
      if (index === 1 && n >= 19) r.created_at = tick(604800 + n - 19);
      if (index === 2 && n >= 9) r.created_at = tick(604800 + n - 9);
      if (index === 3 && n >= 20) r.created_at = tick(86400 + n);
      if (index === 0 && !n) r.created_at = tick(-1);
      if (n >= 20 && n !== 480 && n !== 481) r.discussion = {};
    }
    page.cursor.max = page.messages.at(-1)!.id;
    return response(page);
  });
  assert.equal(sample.status, "ok");
  assert.equal(sample.attempts, 36);
  assert.deepEqual(sample.rows.map(r => r.stop), ["depth", "week", "week", "depth", "end"]);
  assert.deepEqual(sample.readings.map(r => r.withinWindow), [480, 19, 9, 480, 30]);
  assert.deepEqual(sample.rows.map(r => r.summary?.people), [20, 19, undefined, 20, 20]);
  assert.ok(currentFixedSample(sample, cutoff));
  assert.doesNotMatch(JSON.stringify(sample), /private-name|81000|94000|Example|will rise|https?:/);
  assert.equal(currentFixedSample(sample, sample.expiresAt), null);
  for (const tamper of [
    {attempts: 100}, {maxAgeDays: 8}, {privateOnly: false}, {size: 120},
    {rows: [...sample.rows].reverse()}, {readings: sample.readings.slice(1)},
  ]) assert.equal(currentFixedSample({...sample, ...tamper}, cutoff), null);
  for (const mutate of [
    (s: typeof sample) => { s.rows[0].stop = "end"; },
    (s: typeof sample) => { s.readings[0].withinWindow = 479; },
    (s: typeof sample) => { s.rows[0].summary!.people--; },
    (s: typeof sample) => { s.rows[1].summary!.tags!.upward++; s.rows[1].summary!.tags!.downward--; },
    (s: typeof sample) => { Object.assign(s.rows[0], {raw: "arbitrary"}); },
  ]) {
    const changed: typeof sample = structuredClone(sample);
    mutate(changed);
    assert.equal(currentFixedSample(changed, cutoff), null);
  }
});

test("independent fixed sample and day share one lock and one cooldown without replacing one another", async t => {
  const root=await mkdtemp(join(tmpdir(),"tdc-depth-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,".editorial");
  const daily = join(folder, "stocktwits-current.json");
  await durableJSON(daily, {prior:true});
  const prior = await readFile(daily);
  let calls = 0;
  const loader: typeof fetch = async url => {
    const i = calls++;
    const page = fixture(url, 20, 30);
    for (const r of page.messages) { r.user.id += i * 100; r.id += i * 100; }
    return response(page);
  };
  const release = await acquirePublicationLock(root, "other", "following-digest.lock");
  try { await assert.rejects(privateStocktwitsSample(root, loader), /busy/); }
  finally { await release(); }
  assert.equal(calls, 0);
  const status = await privateStocktwitsSample(root, loader);
  assert.equal(status.status, "ok");
  assert.equal((await privateStocktwits(folder,cutoff)).status, "cooldown");
  assert.equal((await privateStocktwitsSample(root,loader)).status, "cooldown");
  assert.equal(calls, 5);
  assert.deepEqual(await readFile(daily), prior);
  const sample = join(folder, "stocktwits-sample.json");
  assert.equal((await stat(sample)).mode & 0o777, 0o600);
  const tone = await checkFixedTone(root);
  assert.ok(tone);
  assert.ok(tone.acrossFunds && typeof tone.acrossFunds !== "string");
  assert.equal(tone.acrossFunds.tagged, 100);
  assert.equal(await checkSocialTone(root), null);
  const active = new Date().toISOString();
  const digest = await currentDigest(root, active);
  assert.equal(digest.stocktwits,null);
  assert.equal(digest.recentSample?.rows.length,5);
  assert.equal(digest.firstExpiry,tone.expiresAt);
  const delivered=JSON.parse(await readFile(sample,"utf8"));
  assert.equal(delivered.delivery.checkedAt,active);
  assert.equal(fixedSampleStatus(delivered,active)?.verifiedAt,active);
  assert.equal(currentFixedSample(delivered,delivered.cutoff),null);
  assert.throws(()=>fixedDelivery(delivered));
  for(const changed of [
    {...delivered,delivery:{...delivered.delivery,checkedAt:delivered.cutoff}},
    {...delivered,delivery:{...delivered.delivery,sha256:"0".repeat(64)}},
    {...delivered,delivery:{...delivered.delivery,extra:"private"}},
    {...delivered,pooledAgreement:null},
  ]) assert.equal(currentFixedSample(changed,active),null);
  const {delivery,...legacy}=delivered;
  assert.ok(currentFixedSample(legacy,active));
  const earlier={...legacy,textMethod:"x-explicit-stances-v5"};
  assert.ok(currentFixedSample(earlier,active));
  assert.equal(currentFixedSample(earlier,tone.expiresAt),null);
  assert.equal(currentFixedSample({...earlier,textMethod:"x-explicit-stances-v4"},active),null);
  assert.equal(currentFixedSample({...delivered,textMethod:earlier.textMethod},active),null);
  const subsequent="2026-12-16T13:00:00.000Z";
  assert.equal(currentFixedSample({...earlier,cutoff:subsequent,expiresAt:"2026-12-17T13:00:00.000Z"},subsequent),null);
  assert.equal(fixedSampleStatus(legacy,active)?.verifiedAt,undefined);
  const html = renderFixedCoverage((await socialStatus(root,active)).fixed);
  assert.match(html,/Same message limit/);
  assert.doesNotMatch(html,/upward|downward|private-name|will rise|\.json|Example/);
  assert.equal(await checkFixedTone(root,tone.expiresAt),null);
  assert.equal((await currentDigest(root,tone.expiresAt)).recentSample,null);
  assert.equal((await socialStatus(root,tone.expiresAt)).fixed,null);
});

test("an interrupted visit cannot replace the last complete bounded comparison or retry after a rate limit", async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-fixed-limit-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const path=join(root,".editorial","stocktwits-sample.json");
  await durableJSON(path,{prior:true});
  let calls=0;
  const result=await privateStocktwitsSample(root,async url=>
    ++calls===3 ? new Response(null,{status:429}) : response(fixture(url,22)));
  assert.equal(result.status,"incomplete");
  assert.equal(calls,3);
  assert.deepEqual(JSON.parse(await readFile(path,"utf8")),{prior:true});
  assert.equal((await privateStocktwitsSample(root)).status,"cooldown");
});

function sharedStream(spacing:number[], stopAfter=Infinity) {
  const offsets=new Map<string,number>();
  const calls=new Set<string>();
  const load=async(url:Parameters<typeof fetch>[0])=>{
    const link=String(url);
    assert.ok(!calls.has(link),"same provider page fetched twice");
    calls.add(link);
    if(calls.size>stopAfter)return new Response(null,{status:429});
    const ticker=fixture(url,1).symbol.symbol;
    const index=funds.findIndex(row=>row[0]===ticker);
    const offset=offsets.get(ticker)??0;
    const page=fixture(url,30,offset,true);
    const providerId=810000+10_000*index;
    const cursor=new URL(link).searchParams.get("max");
    assert.equal(cursor,offset?String(providerId-offset+1):null);
    offsets.set(ticker,offset+30);
    for(const [i,item] of page.messages.entries()){
      const serial=offset+i;
      item.id=providerId-serial;
      item.user.id+=10_000*index;
      item.created_at=tick(serial*spacing[index]);
      // Count these excluded rows toward both raw limits.
      if(serial%30>=12)item.reshare_message=true;
    }
    page.cursor.max=page.messages.at(-1)!.id;
    return response(page);
  };
  return {load,calls,offsets};
}

test("one provider walk freezes each 24-hour or 480-message result at its own boundary",async()=>{
  const spacing=[130,170,1200,3600,7200];
  const mixed=sharedStream(spacing);
  const {comparison,daily,attempts}=await collectStocktwitsVisit(cutoff,mixed.load);
  assert.equal(comparison.status,"ok");
  if(comparison.status!=="ok")throw Error("Expected complete comparison");
  assert.equal(daily.status,"ok");
  assert.equal(attempts,mixed.calls.size);
  assert.ok(attempts<100);
  assert.deepEqual(daily.readings.map(r=>r.withinWindow),[665,509,72,24,12]);
  assert.deepEqual(comparison.readings.map(r=>r.withinWindow),[480,480,480,168,84]);
  assert.equal(currentFixedSample(comparison,cutoff)!.rows.length,5);
  const ordinary=currentStockDiscussion(daily,cutoff)!;
  assert.equal(ordinary.rows[3].day?.summary?.people,12);
  assert.equal(ordinary.rows[3].recent?.summary?.people,48);
  assert.equal(ordinary.rows[4].recent?.stop,"week");
  assert.equal(ordinary.rows[4].recent?.summary?.people,36);
  const separate=sharedStream(spacing);
  assert.deepEqual(comparison,await collectStocktwitsSample(cutoff,separate.load));
  assert.ok(attempts<separate.calls.size+daily.readings.reduce((sum,r)=>sum+r.pages,0));
  assert.doesNotMatch(JSON.stringify({comparison,daily}),/Example|user(name)?":|cursor|private-name|body":/);
});

test("shared budget can finish depth without claiming a full day on high-volume streams",async()=>{
  const stream=sharedStream([30,30,30,30,30]);
  const {comparison,daily}=await collectStocktwitsVisit(cutoff,stream.load);
  assert.equal(stream.calls.size,100);
  assert.equal(comparison.status,"ok");
  assert.equal(comparison.attempts,80);
  assert.equal(daily.status,"partial");
  assert.ok(daily.readings.every(r=>r.state==="page_limit" && r.pages===20 && !r.complete));
  assert.ok(currentStockDiscussion(daily,cutoff)!.rows.every(r=>r.hour && !r.day && r.recent));
});

test("a fixed comparison survives a later failure in the 24-hour visit without another request",async()=>{
  const stream=sharedStream([30,30,30,30,30],80);
  const {comparison,daily}=await collectStocktwitsVisit(cutoff,stream.load);
  assert.equal(stream.calls.size,81);
  assert.equal(comparison.status,"ok");
  assert.deepEqual(daily.readings.map(r=>r.state),["rate_limited","skipped","skipped","skipped","skipped"]);
});

test("an interrupted secondary walk preserves the previous comparison and its own finished day",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-joint-social-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,".editorial"), path=join(folder,"stocktwits-sample.json");
  await durableJSON(path,{previous:true});
  const stream=sharedStream([3600,3600,3600,3600,3600],5);
  t.mock.method(globalThis,"fetch",stream.load);
  const result=await privateStocktwits(folder,cutoff);
  assert.deepEqual(JSON.parse(await readFile(path,"utf8")),{previous:true});
  assert.equal(stream.calls.size,6);
  assert.equal(result.status,"ok");
  assert.ok("fixed" in result && result.fixed==="incomplete");
  assert.ok(currentStockDiscussion(JSON.parse(await readFile(join(folder,"stocktwits-current.json"),"utf8")),cutoff));
});

test("one untrusted response stops both scopes and cannot leak a previously unselected message",async()=>{
  const stream=sharedStream([60,60,60,60,60],2);
  const {comparison,daily}=await collectStocktwitsVisit(cutoff,stream.load);
  assert.equal(stream.calls.size,3);
  assert.equal(comparison.status,"incomplete");
  assert.equal(comparison.attempts,3);
  assert.equal(daily.readings[2].state,"rate_limited");
  assert.equal(daily.readings[3].state,"skipped");
  assert.doesNotMatch(JSON.stringify({comparison,daily}),/cursor|private-name|body"|Example/);
});

test("one private self-tag comparison uses the latest distinct original and suppresses incomplete hours",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-hour-language-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,".editorial","stocktwits-sample.json");
  const source=(flip:boolean,copy:boolean):typeof fetch=>async url=>{
    const page=fixture(url,12);
    const index=funds.findIndex(([fund])=>fund===page.symbol.symbol);
    for(const [i,r] of page.messages.entries()) {
      r.id+=index*1000;
      r.user.id+=index*1000;
      r.created_at=tick(i===0?0:3598+i);
      r.body="$"+page.symbol.symbol+" at 100, my target is "+(i%2?95-i:102+i);
      if(flip)r.entities.sentiment={basic:i%2?"Bullish":"Bearish"};
    }
    if(copy && !index) page.messages[0].body=page.messages[2].body;
    page.cursor.max=page.messages.at(-1)!.id;
    return response(page);
  };
  const probe=async(flip=false,copy=false)=>{
    const sample=await collectStocktwitsSample(cutoff,source(flip,copy),new Map());
    assert.equal(sample.status,"ok");
    assert.doesNotMatch(JSON.stringify(sample),/private-name|my target is|94000/);
    await durableJSON(file,sample);
    return {sample,check:(await checkFixedTone(root,cutoff))?.language};
  };
  const {sample,check}=await probe();
  assert.equal(check?.all.tagged,60);
  assert.equal(check?.lastHour?.tagged,10);
  assert.equal(check?.lastHour?.explicitOrPosition?.matched,10);
  assert.equal(check?.all.explicitOrPosition?.matched,60);
  assert.equal(check?.all.financial,null);
  assert.equal(await checkFixedTone(root,sample.expiresAt),null);
  const changed=structuredClone(sample);
  changed.pooledAgreement!.language!.all.direct.covered--;
  await durableJSON(file,changed);
  assert.equal((await checkFixedTone(root,cutoff))?.language,undefined);
  const opposite=await probe(true);
  assert.equal(opposite.check?.all.explicitOrPosition?.covered,60);
  assert.equal(opposite.check?.all.explicitOrPosition?.matched,0);
  const copied=await probe(false,true);
  assert.equal(copied.check?.all.tagged,58);
  assert.equal(copied.check?.lastHour,null);
});

nodeTest("the per-fund self-tag check isolates the latest tagged words and expires with the signed visit", async t => {
  const at = "2026-12-15T07:10:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)+5_000});
  const root=await mkdtemp(join(tmpdir(),"tdc-tagged-by-fund-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,".editorial","stocktwits-sample.json");
  const visit = await collectStocktwitsSample(at,async url=>{
    const page=fixture(url,23);
    const index=funds.findIndex(([fund])=>fund===page.symbol.symbol);
    for (const [i,row] of page.messages.entries()) {
      row.id+=index*1000;
      row.user.id+=index*1000;
      row.created_at=new Date(Date.parse(at)-i*1000).toISOString().replace(".000Z","Z");
      row.body="$"+page.symbol.symbol+" at 100, my target is "+(i%2?95-i:102+i);
    }
    // A later untagged post, a newer unclear tagged original, and its older clear post.
    page.messages[0].entities.sentiment=null;
    page.messages[0].user.id=page.messages[2].user.id;
    page.messages[1].body="$"+page.symbol.symbol+" at lunch";
    page.messages[1].user.id=page.messages[3].user.id;
    page.cursor.max=page.messages.at(-1)!.id;
    return response(page);
  },new Map());
  assert.equal(visit.status,"ok");
  const sealed=fixedDelivery(visit);
  assert.doesNotMatch(JSON.stringify(sealed),/private-name|at lunch|my target|94002/);
  for (const row of visit.readings) {
    assert.equal(row.taggedParticipants,20);
    assert.deepEqual(row.taggedSample?.result,{selected:21,agreement:{paired:20,matched:20,majority:11,groups:null}});
  }
  await durableJSON(file,visit);
  assert.equal((await checkFixedTone(root))?.taggedFunds,undefined);
  await durableJSON(file,sealed);
  assert.deepEqual((await checkFixedTone(root))?.taggedFunds?.map(v=>v.fund),funds.map(f=>f[0]));
  const current=new Date().toISOString();
  const table=currentDigestTable(await currentDigest(root,current),current);
  assert.match(table,/Latest tagged original per author/);
  assert.match(table,/TLT +21 +20 +20\/20 +11\/20 +— +—/);
  assert.doesNotMatch(table,/private-name|at lunch|my target|94002|sha256/);
  assert.equal(await checkFixedTone(root,sealed.expiresAt),null);
  assert.doesNotMatch(JSON.stringify(fixedSampleStatus(sealed,new Date().toISOString())),/taggedFunds|matched|agreement/);
  const damaged=structuredClone(visit);
  damaged.readings[1].taggedSample=damaged.readings[0].taggedSample;
  assert.throws(()=>fixedDelivery(damaged));
  delete damaged.readings[1].taggedSample;
  assert.throws(()=>fixedDelivery(damaged));
});

nodeTest("the existing private reader verifies both tag groups only on a fresh complete visit", async t => {
  const at = "2026-12-14T23:56:00.000Z";
  t.mock.timers.enable({apis:["Date"], now: Date.parse(at) + 5_000});
  const root = await mkdtemp(join(tmpdir(),"tdc-tag-comparison-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file = join(root, ".editorial", "stocktwits-sample.json");
  const sample = await collectStocktwitsSample(at,async url=>{
    const page=fixture(url,12);
    const index=funds.findIndex(([fund])=>fund===page.symbol.symbol);
    for (const [i,row] of page.messages.entries()) {
      row.id+=index*1000;
      row.user.id+=index*1000;
      row.created_at=new Date(Date.parse(at)-(i<8 ? i : 5000+i)*1000).toISOString().replace(".000Z","Z");
      row.body="$"+page.symbol.symbol+" at 100, my target is "+(i%2?95-i:102+i);
    }
    page.cursor.max=page.messages.at(-1)!.id;
    return response(page);
  },new Map());
  assert.equal(sample.status,"ok");
  assert.doesNotMatch(JSON.stringify(sample),/private-name|my target is|94000/);
  await durableJSON(file,sample);
  const result = await checkFixedTone(root,at);
  assert.equal(result?.language?.all.tagEstimate?.covered,60);
  assert.equal(result?.bothSides?.authors,40);
  assert.equal(result?.bothSides?.matched,40);
  assert.equal(result?.bothSides?.balancedAgreementPct,100);
  assert.equal(await checkFixedTone(root,sample.expiresAt),null);
  const tampered=structuredClone(sample);
  tampered.pooledAgreement!.tagCheck!.down.matched--;
  await durableJSON(file,tampered);
  assert.equal((await checkFixedTone(root,at))?.bothSides,undefined);
  const incomplete=structuredClone(sample);
  incomplete.rows.pop();
  await durableJSON(file,incomplete);
  assert.equal(await checkFixedTone(root,at),null);
});

test("one second of clock skew preserves ID pagination and chooses each author's newest eligible message",async()=>{
  for (const across of [false,true]){
    const {daily,comparison}=await collectStocktwitsVisit(cutoff,async url=>{
      const max=new URL(String(url)).searchParams.get("max");
      if(max)assert.equal(max,"809990");
      const data=fixture(url,across?max?13:11:24,max?11:0,across&&!max);
      for(const m of data.messages){
        if(m.id===809990)m.created_at=tick(12);
        if(m.id===809989)m.user.id=94010;
      }
      return response(data);
    });
    assert.equal(comparison.status,"ok");
    assert.equal(daily.status,"ok");
    assert.equal(daily.attempts,across?10:5);
    for(const r of [...daily.readings,...comparison.readings]){
      assert.equal(r.normalizedPages,1);
      assert.equal(r.participants,23);
      assert.equal(r.text?.upward,11);
      assert.equal(r.text?.downward,12);
    }
    assert.ok(currentFixedSample(comparison,new Date().toISOString()));
    for(const row of daily.discussion.rows){
      for(const window of [row.hour,row.day,row.recent])assert.deepEqual(window?.summary?.tags,{upward:11,downward:12});
    }
    assert.doesNotMatch(JSON.stringify({daily,comparison}),/private-name|810000|Example|94000/);
  }
});

test("a clock inversion cannot cross a time boundary or walk forward in one-second steps",async()=>{
  for(const boundary of [0,3600,86400,7*86400,null]){
    const {daily,comparison}=await collectStocktwitsVisit(cutoff,async url=>{
      const page=fixture(url);
      const times=boundary===null?[5,4,3]:[boundary,boundary-1];
      for(const [i,seconds] of times.entries())page.messages[i].created_at=tick(seconds);
      return response(page);
    });
    assert.equal(comparison.status,"incomplete");
    for(const reading of daily.readings){
      assert.equal(reading.state,"invalid");
      assert.equal(reading.rejection?.reason,boundary===null?"reversed_time":"reversed_second");
      assert.equal(reading.participants,null);
    }
  }
});

test("invalid pages give the operator a safe reason and page number, never a post",async()=>{
  const scenarios=[
    ["duplicate",(f:ReturnType<typeof fixture>)=>{f.messages[1].id=f.messages[0].id;}],
    ["listing",(f:ReturnType<typeof fixture>)=>{Object.assign(f.symbol,{region:"CA"});}],
    ["reversed_second",(f:ReturnType<typeof fixture>)=>{f.messages[0].created_at=tick(0);f.messages[1].created_at=tick(-1);}],
    ["reversed_time",(f:ReturnType<typeof fixture>)=>{f.messages[0].created_at=tick(3);f.messages[1].created_at=tick(1);}],
    ["timestamp",(f:ReturnType<typeof fixture>)=>{f.messages[1].created_at="private-name";}],
    ["boundary",(f:ReturnType<typeof fixture>)=>{f.cursor.max=111;f.cursor.more=true;}],
    ["tag",(f:ReturnType<typeof fixture>)=>{f.messages[0].entities.sentiment={basic:"private-name"};}]
  ] as const;
  for(const [reason,damage] of scenarios){
    const {daily,comparison}=await collectStocktwitsVisit(cutoff,async url=>{
      const f=fixture(url);
      damage(f);
      return response(f);
    });
    assert.equal(comparison.status,"incomplete");
    assert.equal(daily.status,"unavailable");
    for(const r of daily.readings) {
      assert.equal(r.participants,null);
      assert.deepEqual(r.rejection,{reason,page:1});
    }
    assert.deepEqual(comparison.streams[0].rejection,{reason,page:1});
    assert.doesNotMatch(JSON.stringify({daily,comparison}),/private-name|810000|Example|94000/);
  }
});

test("fund-level wording and views share one deduplicated fixed sample and expire with it",async t=>{
  const root=await mkdtemp(join(tmpdir(),"stocktwits-views-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const collect=async (flip=false)=>collectStocktwitsSample(cutoff,async url=>{
    const f=fixture(url,14);
    for (const [i,m] of f.messages.entries()) {
      if (flip) m.entities.sentiment={basic:i%2?"Bullish":"Bearish"};
      if (i===12)m.user.id=f.messages[0].user.id;
      if (i===13)m.discussion={id:1};
      if (i>=9 && f.symbol.symbol==="DIA")m.entities.sentiment=null;
      if (i>=9 && f.symbol.symbol==="TLT")m.body="$TLT Morning note "+i;
    }
    return response(f);
  },new Map());
  const sample=await collect(), opposite=await collect(true);
  assert.ok(sample.status==="ok" && opposite.status==="ok");
  const report=currentFixedSample(sample,cutoff);
  assert.ok(report?.byFund);
  assert.equal(report.byFund.length,5);
  assert.equal(report.rows[0].summary?.people,12);
  assert.deepEqual(report.byFund[0].financial,{upward:6,downward:6,comparison:{paired:12,agree:12,majority:6}});
  assert.deepEqual(report.byFund[0].views,report.byFund[0].financial);
  assert.deepEqual(currentFixedSample(opposite,cutoff)?.byFund?.[0].financial,
    {upward:6,downward:6,comparison:{paired:12,agree:0,majority:6}});
  assert.deepEqual(report.byFund[3].financial,{upward:6,downward:6,comparison:null});
  assert.equal(report.byFund[4].financial,null);
  assert.equal(currentFixedSample(sample,sample.expiresAt),null);
  const stamp = sample.readings[0].fundCheck!;
  for (const change of [
    {...stamp,cutoff:sample.expiresAt}, {...stamp,method:"wrong"}, sample.readings[1].fundCheck!,
    {...stamp,result:{...stamp.result!,people:99}}, {...stamp,sha256:"0".repeat(64)}, undefined,
  ]) {
    const damaged=structuredClone(sample);
    Object.assign(damaged.readings[0],{fundCheck:change});
    const checked=currentFixedSample(damaged,cutoff);
    assert.ok(checked && !checked.byFund);
  }
  await durableJSON(join(root,".editorial/stocktwits-sample.json"),sample);
  const now=new Date().toISOString();
  const digest=await currentDigest(root,now);
  const table=currentDigestTable(digest,now);
  assert.match(table,/SPY +12 +6\/6 +6\/6 +6\/6 +12\/12 +6\/12/);
  assert.match(table,/DIA +12 +— +6\/6 +6\/6 +— +—/);
  assert.match(table,/TLT +12 +6\/6 +— +— +— +—/);
  assert.throws(()=>currentDigestTable(digest,sample.expiresAt),/fresh/);
  const limited = currentDigestTable({...digest,sentisenseX:{
    day:now.slice(0,10),checkedAt:now,expiresAt:sample.expiresAt,trading:undefined,multiple:null,
    rows:[{fund:"SPY",state:"limited",daily:null,fortnight:null},{fund:"QQQ",state:"checked",daily:null,fortnight:null}],
  }},now);
  assert.match(limited,/SPY +n\/a +n\/a +n\/a +n\/a/);
  assert.match(limited,/QQQ +n\/a +n\/a +— +—/);
  const board=renderFixedCoverage((await socialStatus(root,now)).fixed);
  assert.match(board,/Paired authors<\/span>12<\/td>/);
  assert.doesNotMatch(board,/12 of 12 matched|6 by majority|12\/12/);
  assert.doesNotMatch(table+board,/private-name|810000|94000|example|will rise|https?:|password|sha256|authorId/i);
});

test("aggregate comparisons admit exactly the possible agreements for ten paired authors", () => {
  const sample=fundLanguageCheck("QQQ",cutoff);
  const original=sample.finish();
  for (let classifiedUp=0;classifiedUp<=10;classifiedUp++){
    for (let taggedUp=0;taggedUp<=10;taggedUp++){
      const tags={upward:taggedUp,downward:10-taggedUp};
      const possible=new Set<number>();
      // Independently enumerate all paired contingency tables with these margins.
      for (let bothUp=0;bothUp<=10;bothUp++){
        const onlyTag=taggedUp-bothUp;
        const onlyLanguage=classifiedUp-bothUp;
        const bothDown=10-bothUp-onlyTag-onlyLanguage;
        if (Math.min(onlyTag,onlyLanguage,bothDown)>=0)possible.add(bothUp+bothDown);
      }
      for (let agree=0;agree<=10;agree++){
        const finance={upward:classifiedUp,downward:10-classifiedUp,comparison:{
          paired:10,agree,majority:Math.max(tags.upward,tags.downward),
        }};
        const summary={people:10,tags};
        const record={method:original.method,positionMethod:original.positionMethod,financeMethod:original.financeMethod,
          fund:original.fund,cutoff,result:{...summary,positions:null,finance}};
        const sha256=createHash("sha256").update(JSON.stringify(record)).digest("hex");
        assert.equal(validFundCheck({...record,sha256},"QQQ",cutoff,summary),possible.has(agree));
      }
    }
  }
});

nodeTest("a complete fixed visit compares ETF context without changing earlier tags or exposing words",async t=>{
  const at="2026-12-15T18:17:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)+5_000});
  const root=await mkdtemp(join(tmpdir(),"tdc-fund-context-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,".editorial","stocktwits-sample.json");
  const visit=await collectStocktwitsSample(at,async url=>{
    const page=fixture(url,22);
    const index=funds.findIndex(([fund])=>fund===page.symbol.symbol);
    for(const [i,msg] of page.messages.entries()){
      msg.id+=index*1000;
      msg.user.id+=index*1000;
      msg.created_at=new Date(Date.parse(at)-i*1000).toISOString().replace(".000Z","Z");
      msg.body="$"+page.symbol.symbol+" at 100, my target is "+(i%2?95-i:102+i);
    }
    page.cursor.max=page.messages.at(-1)!.id;
    return response(page);
  },new Map());
  assert.equal(visit.status,"ok");
  const saved=fixedDelivery(visit);
  assert.doesNotMatch(JSON.stringify(saved),/my target|private-name|94002/);
  for (const r of visit.readings)assert.equal(r.fundContext?.result?.common?.paired,22);
  assert.equal(currentFixedSample(visit,at)?.contextFunds,undefined);
  const now=new Date().toISOString();
  assert.equal(currentFixedSample(saved,now)?.contextFunds?.length,5);
  assert.equal(currentFixedSample(saved,visit.expiresAt),null);
  const damaged=structuredClone(visit);
  damaged.readings[2].fundContext=damaged.readings[1].fundContext;
  assert.equal(currentFixedSample(damaged,now),null);
  delete damaged.readings[2].fundContext;
  assert.equal(currentFixedSample(damaged,now),null);
  await durableJSON(file,saved);
  const table=currentDigestTable(await currentDigest(root,now),now);
  assert.match(table,/Original hits\s+Context hits/);
  assert.doesNotMatch(table,/my target|private-name|94002/);
  const bytes=await readFile(file);
  let calls=0;
  const result=await privateStocktwitsSample(root,async()=>{calls++;throw Error("unexpected traffic")},"context");
  assert.equal(result.status,"vocabulary_unavailable");
  assert.equal(calls,0);
  assert.deepEqual(await readFile(file),bytes);
});

nodeTest("a separate depth check keeps the maximum 100 calls, uses exact raw slots and emits no posts",async t=>{
  const at="2026-12-15T19:38:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)+10_000});
  const calls=new Map<string,number>();
  const fetcher=(size:number):typeof fetch=>async url=>{
    const req=new URL(String(url)),prev=req.searchParams.get("max");
    const start=prev?810001-Number(prev):0;
    const page=fixture(url,size,start,true);
    const fund=page.symbol.symbol;
    calls.set(fund,1+(calls.get(fund)??0));
    for(const [j,row] of page.messages.entries()){
      const i=start+j;
      row.created_at=new Date(Date.parse(at)-i*1000).toISOString().replace(".000Z","Z");
      if(fund==="QQQ"&&i<20)row.body="$QQQ will "+(i%2?"fall":"rise")+" today. Example "+i;
      else if(i>=18)row.discussion={};
      else if(i>=9&&fund==="IWM")row.entities.sentiment=null;
      else if(i>=9&&fund==="DIA")row.discussion={};
      else row.body="$"+fund+" at 100, my target is "+(i%2?95-i:102+i);
    }
    return response(page);
  };
  const result=await compareStocktwitsDepth(at,fetcher(30),new Map());
  assert.equal(result.status,"ok");
  assert.equal(result.attempts,94);
  assert.deepEqual([...calls],[["SPY",8],["QQQ",8],["IWM",26],["DIA",32],["TLT",20]]);
  assert.equal(result.comparison[0].language?.paired,18);
  assert.equal(result.comparison[0].language?.groups,null);
  assert.deepEqual(result.comparison[0].nativeTags,{upward:9,downward:9});
  assert.equal(result.comparison[2].nativeTags,null);
  const split={upward:{paired:10,matched:10},downward:{paired:10,matched:10}};
  assert.deepEqual(result.comparison[1].language?.groups,split);
  assert.deepEqual(result.comparison[1].strict?.groups,split);
  assert.equal(result.comparison[2].strict,null);
  assert.equal(result.comparison[2].tagged,null);
  assert.equal(result.comparison[2].stage,"tagged authors");
  assert.equal(result.comparison[3].eligible,null);
  assert.equal(result.comparison[3].stage,"original authors");
  assert.doesNotMatch(JSON.stringify(result),/my target|private-name|94002|https?:|\bbody\b|\bmessage\b|cursor/);
  calls.clear();
  const exhausted=await compareStocktwitsDepth(at,fetcher(27),new Map());
  assert.equal(exhausted.status,"incomplete");
  assert.equal(exhausted.attempts,100);
  assert.ok(!("comparison" in exhausted));
});

nodeTest("depth comparisons end at seven days and withhold all counts on partial delivery",async t=>{
  const at="2026-12-15T19:38:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)+10_000});
  const done=await compareStocktwitsDepth(at,async url=>{
    const page=fixture(url,10,0,true);
    page.messages.at(-1)!.created_at=new Date(Date.parse(at)-7*86400000).toISOString().replace(".000Z","Z");
    return response(page);
  },new Map());
  assert.equal(done.status,"ok");
  assert.ok(done.comparison.every(row=>row.stop==="week" && row.eligible===null && row.tagged===null));
  const stopped=await compareStocktwitsDepth(at,async()=>new Response(null,{status:429}),new Map());
  assert.equal(stopped.status,"incomplete");
  assert.equal(stopped.attempts,1);
  assert.ok(!("comparison" in stopped));
});

nodeTest("the optional yield check uses only the TLT stream, a fixed start and the existing one-visit budget",async t=>{
  const start="2026-12-15T23:35:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(start)+10_000});
  const load:typeof fetch=async url=>{
    const page=fixture(url,20);
    for(const [i,row] of page.messages.entries()){
      row.created_at=new Date(Date.parse(start)-2000-i*1000).toISOString().replace(".000Z","Z");
      if(page.symbol.symbol==="TLT"){
        const time=[""," today"," tomorrow"," this week"," next week"][Math.floor(i/2)%5];
        row.body="$TLT "+(i>=10?"30y":"20yr")+" yields will "+(i%2?"rise":"fall")+time;
      }
    }
    return response(page);
  };
  const old=await compareStocktwitsDepth("2026-12-15T23:34:59.000Z",load,new Map());
  assert.equal(old.status,"ok");
  assert.ok(old.comparison.every(r=>!("bondWording" in r)));
  const read=await compareStocktwitsDepth(start,load,new Map());
  assert.equal(read.status,"ok");
  assert.equal(read.attempts,5);
  assert.deepEqual(read.comparison.filter(r=>"bondWording" in r).map(r=>r.fund),["TLT"]);
  assert.equal(read.comparison.at(-1)?.bondWording?.matched,20);
  assert.doesNotMatch(JSON.stringify(read),/30y|20yr|yields|9400|private-name|created_at/);
});

nodeTest("fresh speaker attribution and frozen reference see the same tag sample without reading labels",async t=>{
  const at="2026-12-16T01:45:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)+10_000});
  const load:typeof fetch=async url=>{
    const page=fixture(url,20);
    const subject="$"+page.symbol.symbol;
    for (const [i,item] of page.messages.entries()) {
      item.created_at=new Date(Date.parse(at)-2000-i*1000).toISOString().replace(".000Z","Z");
      item.body=(i<10 ? "According to traders, "+subject+" will "+(i%2?"rise":"fall")
        : "I expect "+subject+" to move "+(i%2?"lower":"higher"))+". Example "+i;
    }
    return response(page);
  };
  const receipt=await compareStocktwitsDepth(at,load,new Map());
  assert.equal(receipt.status,"ok");
  assert.equal(receipt.strictMethod,"x-explicit-stances-v5");
  assert.equal(receipt.speakerMethod,"x-explicit-stances-v6");
  assert.equal(receipt.comparison.length,5);
  for (const row of receipt.comparison) {
    assert.equal(row.tagged,20);
    assert.equal(row.strict?.paired,10);
    assert.equal(row.strict?.matched,0);
    assert.equal(row.speaker?.paired,10);
    assert.equal(row.speaker?.matched,10);
    assert.equal(row.speaker?.groups,null);
  }
  assert.doesNotMatch(JSON.stringify(receipt),/private-name|According to|Example|I expect/);
});
