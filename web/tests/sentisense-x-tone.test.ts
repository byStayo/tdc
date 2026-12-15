import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {currentDigest} from "../lib/consensus/current-digest.ts";
import {currentDigestTable} from "../lib/consensus/current-digest-table.ts";
import {renderXToneDelivery} from "../lib/consensus/private-study-board.ts";
import {captureXTone,readXTone,requestXTone,xToneDelivery} from "../lib/consensus/sentisense-x-tone.ts";
import {RANGE_FUNDS,type RangeFund} from "../lib/consensus/regular-session-range.ts";
import {identities} from "../lib/consensus/etf-evidence-reader.ts";

const now="2026-12-13T16:30:00.000Z";
const clock=()=>now;
const pause=async()=>{};
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const t=Date.parse("2026-12-12T18:00:00Z");

function post(f:RangeFund,i:number,at=t+i*1000,owner="account_"+i){
  const code=(BigInt(at-1288834974657)<<22n)+BigInt(1+RANGE_FUNDS.indexOf(f));
  return {id:hash(f+i+"."+at),published:Math.floor(at/1000),source:"X",sourceName:null,
    url:"https://x.com/"+owner+"/status/"+code,averageSentiment:-1,reliability:0.3,
    sentiment:[{ticker:f,name:"Example",entityId:String(identities[f][0]),entityType:"ETF",sentiment:i%3===0?"POSITIVE":i%3===1?"NEGATIVE":"NEUTRAL"}]};
}
type Example=ReturnType<typeof post>;
const group=(f:RangeFund,n=10)=>Array.from({length:n},(_,i)=>post(f,i));

function provider(make:(f:RangeFund,day:string,end:string)=>Example[],delay=0){
  return async(path:string)=>{
    const u=new URL("https://example.com/"+path);
    const f=u.pathname.split("/")[3] as RangeFund;
    assert.equal(u.searchParams.get("source"),"X");
    assert.equal(u.searchParams.get("limit"),"200");
    const from=u.searchParams.get("startDate")!,to=u.searchParams.get("endDate")!;
    const documents=make(f,from,to);
    const body=Buffer.from(JSON.stringify({documents,totalCount:documents.length,source:"X",
      searchTicker:f,startDate:from,endDate:to}));
    return {body,sha256:hash(body.toString()),temporary:true,retrievedAt:new Date(Date.parse(now)+delay).toISOString()};
  };
}
const collect=(receive:ReturnType<typeof provider>)=>requestXTone("synthetic",{clock,pause,receive});

test("real calendar boundaries and one latest attributed entity assessment per name",async()=>{
  const d=await collect(provider(f=>[
    ...group(f),post(f,20,t+999000,"ACCOUNT_0"),post(f,21,Date.parse("2026-12-12T04:59:59Z")),
    post(f,22,Date.parse("2026-12-13T05:00:00Z")),post(f,23,Date.parse("2026-11-29T04:59:59Z")),
  ]));
  assert.equal(d.day,"2026-12-12");
  assert.equal(d.expiresAt,"2026-12-14T05:00:00.000Z");
  assert.equal(d.requests,5);
  for(const entry of d.rows){
    assert.deepEqual(entry.daily,{attributions:10,positive:3,negative:3,neutral:4,balance:0});
    assert.deepEqual(entry.fortnight,{attributions:11,positive:4,negative:3,neutral:4,balance:9.1});
  }
  assert.doesNotMatch(JSON.stringify(d),/synthetic|account_|x\.com|kb\/|Example|NEGATIVE"|sourceName/);
});

test("suppress duplicates, unverified locations and cross-fund entries below the privacy minimum",async()=>{
  const d=await collect(provider(f=>{
    const many=post(f,19);
    many.sentiment.push(post(f==="QQQ"?"IWM":"QQQ",1).sentiment[0]);
    const off=post(f,18);
    off.url=off.url.replace("x.com","x.com.test");
    return [...group(f,9),many,off,post(f,8),post(f,29,t+1,"i"),post(f,30,t+2,"intent")];
  }));
  assert(d.rows.every(row=>row.state==="checked" && row.daily===null && row.fortnight===null));
});

test("a date, duplicate identity, ticker or source conflict prevents an aggregate",async()=>{
  const d=await collect(provider(f=>{
    const a=group(f,13),b=a[3];
    switch(f){
    case "SPY": b.published--;break;
    case "QQQ": b.id=a[0].id;break;
    case "IWM": b.sentiment[0].ticker="SPY";break;
    case "DIA": b.source="NEWS";break;
    case "TLT": b.sentiment[0].entityId="kb/company/5";break;
    }
    return a;
  }));
  assert(d.rows.every(r=>r.state==="invalid" && r.daily===null && r.fortnight===null));
  assert((await collect(provider(f=>group(f),1))).rows.every(r=>r.state==="invalid"));
});

test("capped ranges split with no overlap and within a hard global request budget",async()=>{
  const d=await collect(provider((f,start,end)=>f==="SPY" && start==="2026-11-29" && end==="2026-12-13"
    ?group(f,200):end>="2026-12-12"?group(f):[]));
  assert.equal(d.requests,7);
  assert(d.rows.every(r=>r.state==="checked"&&r.daily?.attributions===10));
  const capped=await collect(provider(f=>group(f,200)));
  assert.equal(capped.requests,20);
  assert(capped.rows.every(r=>r.state==="limited" && r.fortnight===null));
  let calls=0;
  const denied=await collect(async()=>{calls++;throw Error("synthetic denial");});
  assert.equal(calls,1);
  assert.equal(denied.rows[0].state,"unavailable");
  assert(denied.rows.slice(1).every(r=>r.state==="skipped"));
});

test("no replay after expiry, tampering or an attempt for the same local day",async t=>{
  const root=await mkdtemp(join(tmpdir(),"daily-x-tone-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const opts={clock,pause,receive:provider(f=>group(f))};
  assert.equal((await captureXTone(root,"synthetic",opts)).status,"checked");
  assert.equal((await captureXTone(root,"synthetic",opts)).status,"already_checked");
  const current=await readXTone(root,now);
  assert.equal(current?.rows[0].daily?.balance,10);
  const display=await xToneDelivery(root,now);
  assert.deepEqual(display?.rows[2],{fund:"IWM",state:"checked",daily:true,fortnight:true});
  const html=renderXToneDelivery(display);
  assert.match(html,/5 of 5 funds/);
  assert.doesNotMatch(JSON.stringify(display)+html,/attributions|positive|neutral|negative|account_|x\.com|example\.com/);
  assert.equal(renderXToneDelivery(await xToneDelivery(root,current!.expiresAt)),"");
  assert.equal(await readXTone(root,current!.expiresAt),null);
  const file=join(root,".editorial","x-entity-tone-current.json");
  const saved=JSON.parse(await readFile(file,"utf8"));
  saved.data.rows[0].daily.attributions=9;
  saved.sha256=hash(JSON.stringify(saved.data));
  await writeFile(file,JSON.stringify(saved));
  assert.equal(await readXTone(root,now),null);
});

test("a constrained run checks each ETF once before splitting and never reports an incomplete date as checked", async()=>{
  const receive=provider(f=>group(f,f==="TLT"?10:200));
  const result=await requestXTone("fixture",{clock,pause,receive,maxRequests:5});
  assert.equal(result.requests,5);
  assert.equal(result.rows.filter(r=>r.state==="limited"&&!r.daily&&!r.fortnight).length,4);
  assert.equal(result.rows.find(r=>r.fund==="TLT")?.state,"checked");
  for (const maxRequests of [0,4,6.1,21]) await assert.rejects(requestXTone("fixture",{clock,pause,receive,maxRequests}));
});

test("weekend data never replaces the prior trading date and the closing bell is exclusive", async () => {
  const close=Date.parse("2026-12-11T21:00:00Z");
  const open=Date.parse("2026-12-11T14:30:00Z");
  const result=await collect(provider(f=>[
    ...Array.from({length:10},(_,i)=>post(f,i,open+i*1000)),
    post(f,14,open-1),post(f,15,close-1),post(f,16,close),
    ...group(f,8)
  ]));
  assert.equal(result.requests,5);
  assert.equal(result.trading.day,"2026-12-11");
  for(const [i,row] of result.trading.rows.entries()){
    assert.equal(result.rows[i].daily,null);
    assert.equal(row.regular?.attributions,11);
    assert.equal(row.allDay?.attributions,13);
    assert.deepEqual(result.rows[i].fortnight,row.allDay);
  }
});

test("a shortened trading day never treats a 1 pm print as an intraday author",async()=>{
  const at="2026-11-28T15:30:00.000Z",close=Date.parse("2026-11-27T18:00:00Z");
  const receive=provider(f=>Array.from({length:10},(_,i)=>post(f,i,close-i*1000)),Date.parse(at)-Date.parse(now));
  const data=await requestXTone("synthetic",{clock:()=>at,pause,receive});
  assert.equal(data.trading.day,data.day);
  assert.equal(data.trading.closeAt,new Date(close).toISOString());
  assert.equal(data.trading.rows[0].regular,null);
  assert.equal(data.trading.rows[0].allDay?.attributions,10);
});

test("an older current receipt cannot imply a trading-date capture, and an impossible subset is suppressed", async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-trading-window-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const at=Date.parse("2026-12-11T16:00:00Z");
  const opt={clock,pause,receive:provider(f=>Array.from({length:10},(_,i)=>post(f,i,at+i*1000)))};
  assert.equal((await captureXTone(root,"synthetic",opt)).status,"checked");
  const file=join(root,".editorial","x-entity-tone-current.json");
  const saved=JSON.parse(await readFile(file,"utf8"));
  const show=async()=>{
    saved.sha256=hash(JSON.stringify(saved.data));
    await writeFile(file,JSON.stringify(saved));
    return xToneDelivery(root,now);
  };
  const output=await show();
  assert.ok(output?.trading?.rows.every(r=>r.regular&&r.allDay));
  const html=renderXToneDelivery(output);
  assert.match(html,/2026-12-11/);
  assert.doesNotMatch(html,/account_|attributions|positive|negative|balance/);
  const trading=saved.data.trading;
  saved.data.trading={...trading,day:"2026-12-12"};
  assert.equal(await show(),null);
  saved.data.trading=structuredClone(trading);
  saved.data.trading.rows[1].allDay=null;
  assert.equal(await show(),null);
  delete saved.data.trading;
  assert.equal(await show(),null);
  delete saved.data.multiple;
  saved.data.method="sentisense-x-etf-breadth-v1";
  const legacy=await show();
  assert.ok(legacy?.rows.every(r=>r.fortnight));
  assert.equal(legacy?.trading,undefined);
  assert.doesNotMatch(renderXToneDelivery(legacy),/Regular hours/);
});

function onSeveral(f:RangeFund, n=10, at=t) {
  return Array.from({length:n},(_,i)=>{
    const p=post("SPY",500+i,at+i*1000,"many_"+i);
    p.sentiment=RANGE_FUNDS.map(fund=>({
      ...post(fund,i).sentiment[0],
      sentiment:fund==="SPY"?"NEGATIVE":fund==="QQQ"?"POSITIVE":"NEUTRAL"
    }));
    if(f==="QQQ")p.sentiment.reverse();
    return p;
  });
}

test("several ETFs require the same status and entity labels in each feed, without borrowing the overall average",async()=>{
  const d=await collect(provider(f=>onSeveral(f)));
  assert.equal(d.requests,5);
  assert.equal(d.method,"sentisense-x-etf-breadth-v3");
  assert(d.rows.every(r=>r.state==="checked"&&!r.daily&&!r.fortnight));
  assert(d.multiple?.every(r=>r.daily?.attributions===10 && r.fortnight?.attributions===10));
  assert.deepEqual(d.multiple?.map(r=>r.daily?.balance),[-100,100,0,0,0]);
  assert.doesNotMatch(JSON.stringify(d),/many_|x\.com|kb\/|NEGATIVE|sourceName|Example/);
});

test("omit a status with a missing counterpart, ignore exact duplicates and never pool two small samples",async()=>{
  const missing=await collect(provider(f=>onSeveral(f,f==="DIA"?9:10)));
  assert(missing.multiple?.every(r=>!r.daily&&!r.fortnight));
  const repeated=await collect(provider(f=>[...group(f,9),...onSeveral(f,9,t+26000),...onSeveral(f,9,t+26000)]));
  assert(repeated.multiple?.every(r=>!r.daily&&!r.fortnight));
  assert(repeated.rows.every(r=>!r.daily&&!r.fortnight));
  const overlap=await collect(provider(f=>[post(f,200,t+18000,"MANY_9"),...onSeveral(f)]));
  assert(overlap.multiple?.every(r=>!r.daily&&!r.fortnight));
  const partial=await requestXTone("fixture",{clock,pause,maxRequests:5,
    receive:provider(f=>f==="TLT"?group(f,200):onSeveral(f))});
  assert.equal(partial.multiple,null);
});

test("a contradictory entity, post or participant cannot cross over from a multi-fund comparison",async()=>{
  for(const damage of ["tone","status","name","ref"]){
    const bad=await collect(provider(f=>{
      const group=onSeveral(f);
      if(f==="TLT"){
        const p=group[0];
        if(damage==="tone")p.sentiment[0].sentiment="POSITIVE";
        if(damage==="status")p.url=post("QQQ",500,t,"many_0").url;
        if(damage==="name")p.url=p.url.replace("many_0","changed");
        if(damage==="ref")p.id=hash("inconsistent");
      }
      return group;
    }));
    assert.equal(bad.multiple,null,damage);
    assert(bad.rows.every(r=>!r.daily&&!r.fortnight));
  }
});

test("current multi-fund results expire, keep labels off the board and cannot be inferred from an older receipt",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-verified-mentions-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const at=Date.parse("2026-12-11T16:00:00Z");
  assert.equal((await captureXTone(root,"synthetic",{clock,pause,receive:provider(f=>onSeveral(f,10,at))})).status,"checked");
  const supply=await xToneDelivery(root,now);
  assert(supply);
  assert(supply.multiple?.every(r=>r.regular&&r.allDay&&!r.daily&&r.fortnight));
  const html=renderXToneDelivery(supply);
  assert.match(html,/x-multiple/);
  assert.doesNotMatch(html+JSON.stringify(supply),/positive|negative|many_|attributions|balance|kb\/|https?:/i);
  assert.equal(await xToneDelivery(root,supply.expiresAt),null);
  const file=join(root,".editorial","x-entity-tone-current.json");
  const saved=JSON.parse(await readFile(file,"utf8")).data;
  const view=async(data:typeof saved)=>{
    await writeFile(file,JSON.stringify({data,sha256:hash(JSON.stringify(data))}));
    return xToneDelivery(root,now);
  };
  for(const damage of [{regular:{...saved.multiple[0].regular,positive:40}}, {allDay:null}, {who:"name"}]){
    const changed=structuredClone(saved);
    Object.assign(changed.multiple[0],damage);
    assert.equal(await view(changed),null);
  }
  delete saved.multiple;
  assert.equal(await view(saved),null);
  saved.method="sentisense-x-etf-breadth-v2";
  const earlier=await view(saved);
  assert(earlier?.trading);
  assert.equal(earlier.multiple,undefined);
});

test("five requests preserve a complete X day and earlier session when the 14-day response would be capped",async tctx=>{
  const root=await mkdtemp(join(tmpdir(),"daily-x-short-"));
  tctx.after(()=>rm(root,{recursive:true,force:true}));
  const calls:string[]=[];
  const receive=provider((fund,from,to)=>{
    calls.push(fund+":"+from+".."+to);
    if(from<"2026-12-11")return group(fund,200);
    const open=Date.parse("2026-12-11T14:30:00Z");
    return [...group(fund), ...Array.from({length:10},(_,i)=>post(fund,i+10,open+i*1000)),...onSeveral(fund,10,t+300000)];
  });
  const output=await captureXTone(root,"fixture",{clock,pause,receive,maxRequests:5});
  assert.equal(output.status,"checked");
  assert.deepEqual(calls,RANGE_FUNDS.map(f=>f+":2026-12-11..2026-12-13"));
  const report=await readXTone(root,now);
  assert.equal(report?.requests,5);
  assert(report?.rows.every(r=>r.daily?.attributions===10&&r.fortnight===null));
  assert(report?.trading?.rows.every(r=>r.allDay?.attributions===10&&r.regular?.attributions===10));
  assert.equal(report.multiple,null);
  const view=await xToneDelivery(root,now);
  assert.equal(view?.from,"2026-12-11");
  assert.equal(view?.completedDaysOnly,true);
  const html=renderXToneDelivery(view);
  assert.match(html,/14-day and multi-fund checks were skipped/);
  assert.equal(html.match(/<td>Skipped<\/td>/g)?.length,5);
  assert.doesNotMatch(JSON.stringify(view)+html,/attributions|account_|x\.com|positive|negative|neutral/);
  const digest=await currentDigest(root,now);
  assert.equal(digest.sentisenseX?.completedDaysOnly,true);
  assert.match(currentDigestTable(digest,now),/14 days skipped/);
  assert.equal(await readXTone(root,report.expiresAt),null);
  const file=join(root,".editorial","x-entity-tone-current.json");
  const saved=JSON.parse(await readFile(file,"utf8"));
  for (const patch of ["requests","multiple","fortnight","status"]) {
    const data=structuredClone(saved.data);
    if(patch==="requests")data.requests=10;
    if(patch==="multiple")data.multiple=[];
    if(patch==="fortnight")data.rows[0].fortnight=data.rows[0].daily;
    if(patch==="status"){
      data.rows[0].daily=null;
      data.rows[0].state="limited";
    }
    await writeFile(file,JSON.stringify({data,sha256:hash(JSON.stringify(data))}));
    assert.equal(await readXTone(root,now),null);
  }
});

test("small X budgets keep the same window for each ETF and suppress incomplete days",async()=>{
  const receive=provider((f,from,to)=>from===to?group(f,10):group(f,200));
  const tight=await requestXTone("fixture",{clock,pause,receive,maxRequests:9});
  assert.equal(tight.requests,9);
  assert(tight.rows.every(r=>!r.fortnight));
  assert.equal(tight.multiple,null);
  assert(tight.rows.every(r=>r.state==="limited"&&!r.daily));
  const full=await requestXTone("fixture",{clock,pause,receive:provider(f=>group(f)),maxRequests:10});
  assert.equal(full.method,"sentisense-x-etf-breadth-v3");
  assert(full.rows.every(r=>r.fortnight));
});
