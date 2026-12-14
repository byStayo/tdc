import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {mkdir,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {sampleFunds,samples,type SampleFund} from "../lib/consensus/analyst-holdings.ts";
import {compareHoldingTargets,holdingPanel,matchReportedHoldings,requestHoldingBatch,verifyHoldingTargets} from "../lib/consensus/holding-target-source.ts";
import {analystRoute,type AnalystDelivery} from "../lib/consensus/issuer-analyst-source.ts";
import {replaceAnalystPanel,validateAnalystPanel} from "../lib/consensus/issuer-analyst.ts";
import {missingSignals} from "../lib/consensus/registry.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const at="2026-12-13T13:01:35.000Z";
const doc=(route:string,data:unknown):AnalystDelivery=>{
  const text=JSON.stringify(data);
  return {route,text,sha256:createHash("sha256").update(text).digest("hex"),retrievedAt:at};
};
const point=(snapshotDate:string,targetMean:number,numberOfAnalysts=7)=>{
  const observedAt=snapshotDate+"T21:30:00Z";
  return {observedAt,observedAtEpoch:Date.parse(observedAt)/1000,snapshotDate,targetMean,
    targetHigh:120,targetLow:71,numberOfAnalysts};
};
function example(fund:SampleFund) {
  const holdings:[string,number][]=samples[fund].map(([t],i)=>[t+", Inc./The",i+0.05]);
  const filing={holdings,receipt:{symbol:fund,acceptedAt:"2026-11-27T17:31:20Z",verifiedAt:"2026-11-30T14:23:02Z",
    periodEnd:"2026-09-30",accession:"0000013120-26-000034",xmlSha256:"e".repeat(64),indexSha256:"f".repeat(64)}};
  const list=samples[fund].map(([ticker,cik])=>[cik,ticker+" Inc",ticker,"Nasdaq"]);
  const refs={stocks:doc("stocks",samples[fund].map(([t])=>t)),
    sec:doc("https://www.sec.gov/files/company_tickers_exchange.json",{fields:["cik","name","ticker","exchange"],data:list})};
  const originals=samples[fund].map(([ticker],i)=>doc(analystRoute(ticker,"history",at),{
    data:{ticker,from:"2026-11-13",to:"2026-12-12",count:2,
      history:[point("2026-12-04",100),point("2026-12-11",[99,102,100,101,101][i],i===4?9:7)]},
    totalCount:2,isPreview:true,previewReason:"PRO_REQUIRED"}));
  return {fund,filing,refs,originals};
}
type Example=ReturnType<typeof example>;
const compare=(s:Example)=>compareHoldingTargets(s.fund,s.filing,s.refs,s.originals,at);

test("a broken independent packet is diagnosed once when drafting and always blocks a pinned issue",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-holding-packet-"));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const dir=join(root,".consensus/private-sentisense/issuer-universe-v1");
  await mkdir(dir,{recursive:true,mode:0o700});
  const failed:SampleFund[]=[];
  const read=()=>holdingPanel(root,at,fund=>failed.push(fund));
  assert.deepEqual(await read(),[]);
  assert.deepEqual(failed,[]);
  await writeFile(join(dir,"2026-12-13-IWM.json"),"{",{mode:0o600});
  assert.deepEqual(await read(),[]);
  assert.deepEqual(failed,["IWM"]);
  await writeFile(join(dir,"2026-12-13-DIA.json"),'{"day":"2026-12-12","fund":"DIA"}',{mode:0o600});
  failed.length=0;
  assert.deepEqual(await read(),[]);
  assert.deepEqual(failed,["IWM","DIA"]);
  for(const fund of sampleFunds)
    await assert.rejects(verifyHoldingTargets(root,{signals:[compare(example(fund))],cutoff:at}));
});

test("two separate fixed portfolios, one excluded count change in each and no directional output",()=>{
  const both=sampleFunds.map(fund=>compare(example(fund)));
  for(const [i,s] of both.entries()){
    assert.deepEqual(s.instruments,[sampleFunds[i]]);
    assert.deepEqual(s.directionalInstruments,[]);
    assert.deepEqual(s.metrics.map(m=>m.value),[2,1,1,1,10.25]);
    assert.deepEqual(s.series,[{date:"2026-12-11",value:25}]);
    assert.ok(Object.values(s.scores).every(v=>v===null));
    assert.doesNotMatch(JSON.stringify(s),/targetMean|isPreview|numberOfAnalysts|targetLow|xmlSha256/);
  }
  assert.notEqual(both[0].source.sha256,both[1].source.sha256);
  const base={signals:missingSignals(at),cutoff:at,sourcesAttempted:0,collectionErrors:[]} as unknown as Snapshot;
  const next=replaceAnalystPanel(base,both);
  const gap=(s:Snapshot)=>s.signals.find(v=>v.id==="analyst-revisions")!.instruments;
  assert.deepEqual(gap(next),["MARKET","SPY","QQQ","TLT"]);
  assert.deepEqual(gap(replaceAnalystPanel(next,[both[1]])),["MARKET","SPY","QQQ","IWM","TLT"]);
  assert.throws(()=>replaceAnalystPanel(next,[both[1],both[1]]));
  assert.throws(()=>replaceAnalystPanel(next,[{...both[0],instruments:["SPY"]}]));
  assert.throws(()=>replaceAnalystPanel(next,[{...both[0],scores:{...both[0].scores,daily:0}}]));
  assert.throws(()=>validateAnalystPanel({...next,cutoff:"2026-12-14T13:00:00.000Z"}));
  assert.throws(()=>validateAnalystPanel({...next,cutoff:"2026-12-13T13:01:34.000Z"}));
  assert.throws(()=>validateAnalystPanel({...next,signals:[...base.signals,...both]}));
});

test("reject stale, late, duplicated, misnamed and substituted companies and damaged directory records",()=>{
  for(const change of [
    (s:Example)=>s.filing.receipt.periodEnd="2026-07-01",
    (s:Example)=>s.filing.receipt.verifiedAt="2026-12-04T14:30:00Z",
    (s:Example)=>s.filing.receipt.acceptedAt="2026-12-01T19:51:00Z",
    (s:Example)=>s.filing.receipt.symbol="DIA",
    (s:Example)=>s.filing.holdings[0][0]="Another company",
    (s:Example)=>s.filing.holdings[0][1]=-3,
    (s:Example)=>s.filing.holdings.pop(),
    (s:Example)=>s.refs.stocks=doc("stocks",["GS","CAT"]),
    (s:Example)=>s.refs.sec.text+=" ",
    (s:Example)=>s.refs.stocks.retrievedAt="2026-12-12T13:01:35.000Z",
    (s:Example)=>{const index=JSON.parse(s.refs.sec.text);index.data.push(index.data[0]);s.refs.sec=doc(s.refs.sec.route,index);},
    (s:Example)=>{const index=JSON.parse(s.refs.sec.text);index.data[0][0]++;s.refs.sec=doc(s.refs.sec.route,index);},
  ]){
    const s=example("IWM");change(s);
    assert.throws(()=>matchReportedHoldings(s.fund,s.filing,s.refs,at));
  }
});

test("the original batch needs all five exact date pairs and three stable contributor counts within five minutes",()=>{
  assert.throws(()=>analystRoute("GS","estimates",at));
  for(const change of [
    (s:Example)=>s.originals.reverse(),
    (s:Example)=>s.originals.pop(),
    (s:Example)=>s.originals[1]=s.originals[0],
    (s:Example)=>s.originals[1].retrievedAt="2026-12-13T12:56:34.999Z",
    (s:Example)=>s.originals[1].sha256="a".repeat(64),
    (s:Example)=>{const a=s.originals[0],v=JSON.parse(a.text);v.data.history[0]=point("2026-12-03",100);s.originals[0]=doc(a.route,v);},
    (s:Example)=>{for(const i of [0,1]){
      const a=s.originals[i],v=JSON.parse(a.text);v.data.history[1].numberOfAnalysts=8;s.originals[i]=doc(a.route,v);
    }},
  ]){
    const s=example("DIA");change(s);
    assert.throws(()=>compare(s));
  }
});

test("DIA processing cannot spend IWM's collection window and a failed pacing wait consumes no attempt",async t=>{
  t.mock.timers.enable({apis:["Date"],now:new Date(at)});
  const logs:string[]=[];
  try{
    const clock=()=>new Date().toISOString();
    const batch=(ms:number)=>requestHoldingBatch("IWM",at,undefined,{
      pause:async()=>{t.mock.timers.tick(ms);},
      reserve:async stamp=>{assert.equal(stamp,clock());logs.push("reserved");},
      receive:async route=>{logs.push(route);return doc(route,{});}
    });
    // The old whole-job timer expired here, before dispatching anything to the provider.
    t.mock.timers.tick(223596);
    const rows=await batch(6700);
    assert.equal(rows.length,samples.IWM.length);
    assert.deepEqual(logs,["reserved",...samples.IWM.map(([name])=>analystRoute(name,"history",at))]);
    logs.length=0;
    await assert.rejects(batch(230001),/window expired/);
    assert.deepEqual(logs,[]);
    t.mock.timers.setTime(Date.parse("2026-12-14T04:59:59.000Z"));
    await assert.rejects(batch(6700),/window expired/);
    assert.deepEqual(logs,[]);
  }finally{t.mock.timers.reset();}
});

test("an ambiguous response keeps its reservation and the company sequence stops",async t=>{
  t.mock.timers.enable({apis:["Date"],now:new Date(at)});
  const events:string[]=[];
  try{
    await assert.rejects(requestHoldingBatch("IWM",at,undefined,{
      pause:async()=>{events.push("paced");},
      reserve:async()=>{events.push("reserved");},
      receive:async()=>{events.push("requested");throw Error("response incomplete");}
    }),/response incomplete/);
    assert.deepEqual(events,["paced","reserved","requested"]);
  }finally{t.mock.timers.reset();}
});

test("DIA retains an eligible Microsoft delivery but a stale one requires its own request",async t=>{
  t.mock.timers.enable({apis:["Date"],now:new Date(at)});
  try{
    const stamp=example("DIA").originals[2];
    for(const age of [200000,210000]){
      const requests:string[]=[],reserved:string[]=[];
      const input={...stamp,retrievedAt:new Date(Date.parse(at)-age).toISOString()};
      const group=await requestHoldingBatch("DIA",at,input,{
        pause:async()=>{},
        reserve:async clock=>{reserved.push(clock);},
        receive:async route=>{requests.push(route);return doc(route,{});}
      });
      assert.equal(group.length,5);
      assert.equal(group[2]===input,age<210000);
      assert.deepEqual(reserved,[at]);
      assert.equal(requests.length,age<210000?4:5);
    }
  }finally{t.mock.timers.reset();}
});
