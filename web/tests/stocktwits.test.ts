import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkSocialTone, socialStatus } from "../lib/consensus/private-social-status.ts";
import { acquirePublicationLock } from "../lib/publication-lock.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { collectStocktwits, privateStocktwits, weekdayStocktwits } from "../lib/consensus/stocktwits.ts";

const funds=[["SPY",7271,"NYSEArca"],["QQQ",9581,"NASDAQ"],["IWM",5930,"NYSEArca"],
  ["DIA",4979,"NYSEArca"],["TLT",7428,"NASDAQ"]] as const;
const cutoff=new Date(Math.floor(Date.now()/1000)*1000-5000).toISOString();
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
