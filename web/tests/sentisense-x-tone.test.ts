import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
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
