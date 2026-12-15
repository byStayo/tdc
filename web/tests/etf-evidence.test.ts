import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {mkdtemp,rm,readFile,stat,unlink} from "node:fs/promises";
import {tmpdir} from "node:os";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {RANGE_FUNDS,type RangeFund} from "../lib/consensus/regular-session-range.ts";
import {
  newsSignal,newsWindow,replaceEtfEvidence,validateEtfEvidence,analystSignals,type EquityFund,
} from "../lib/consensus/etf-evidence.ts";
import {
  articleVotes,articlePath,fundDirectory,newsBreadth,ratingsRange,analystPath,
} from "../lib/consensus/etf-evidence-reader.ts";
import {prepareEtfEvidence as collectEtfEvidence} from "../lib/consensus/etf-evidence-report.ts";
import {verifyRevisionMethod} from "../lib/consensus/target-revision-study.ts";
import {verifyEtfOriginals,loadEtfEvidence} from "../lib/consensus/etf-evidence-source.ts";
import {validateSourceCitation} from "../lib/consensus/source-citation.ts";
import {verifyCollectedSources} from "../lib/consensus/history.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const at="2026-12-13T08:35:00.000Z", other="2026-12-14T14:30:00.000Z";
const days=["2026-12-07","2026-12-08","2026-12-09","2026-12-10","2026-12-11"];
const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
const delivery=(path:string,body:unknown,retrievedAt=at)=>{
  const text=JSON.stringify(body);return {path,text,sha256:sha(text),retrievedAt};
};
const directory=[
  ["SPY","3","SPDR","SPDR S&P 500 ETF Trust"], ["QQQ","22","Invesco","Invesco QQQ Trust"],
  ["IWM","17","iShares","iShares Russell 2000 ETF"],["DIA","4","SPDR","SPDR Dow Jones Industrial Average ETF Trust"],
  ["TLT","21","iShares","iShares 20+ Year Treasury Bond ETF"],
].map(([ticker,id,issuer,name])=>({ticker,kbEntityId:"kb/etf/"+id,issuer,name,assetClass:ticker==="TLT"?"Bond":"Equity"}));
function articles(fund:RangeFund,date:string){
  const entityId=directory.find(r=>r.ticker===fund)!.kbEntityId;
  const documents=["finance.yahoo.com","nasdaq.com","ft.com","ft.com"].map((host,i)=>({
    url:"https://"+host+"/story/"+date+"/"+i,source:"NEWS",id:sha(date+":"+fund+":"+i),
    sourceName:"ignored",averageSentiment:"NEGATIVE",reliability:0,published:Date.parse(date+"T22:00Z")/1000,
    sentiment:[{name:null,ticker:null,entityId,entityType:null,sentiment:i<2?"POSITIVE":"NEGATIVE"}],
  }));
  return {documents,totalCount:documents.length,searchTicker:fund,startDate:date,endDate:date,source:"NEWS"};
}
function analyst(ticker:EquityFund,instant=at){
  const weightCovered=ticker==="IWM"?65:98;
  return {isPreview:false,previewReason:null,data:{ticker,asOfDate:"2026-12-04",computedAt:Date.parse(instant)/1000,
    coverage:{holdingsCount:100,holdingsCovered:70,weightCovered,partial:null,totalKnownHoldings:null},
    topContributors:Array.from({length:10},(_,i)=>({ticker:"FIRM"+i,consensusLabel:"BUY",weightPct:1,upsidePercent:8,contributionPp:8/weightCovered})),
    weightedConsensus:{consensusLabel:"BUY",totalAnalysts:100,upsidePercent:8,
      distribution:ticker==="IWM"?{BUY:0.51,HOLD:0.49}:{BUY:0.95,HOLD:0.05}}}};
}
test("the exchange window and directory pin each ETF even when article tickers are null",()=>{
  assert.deepEqual(newsWindow(at),days);
  assert.deepEqual(newsWindow(other),days);
  assert.deepEqual(newsWindow("2026-11-30T13:00:00.000Z"),["2026-11-20","2026-11-23","2026-11-24","2026-11-25","2026-11-27"]);
  fundDirectory(delivery("etfs",directory),at);
  for(const list of [directory.slice(1),directory.concat(directory[1]),directory.map(r=>({...r,assetClass:"Equity"})),
    directory.map(r=>({...r,issuer:"Wrong"}))])
    assert.throws(()=>fundDirectory(delivery("etfs",list),at));
  const path=articlePath("SPY",days[0]),d=articles("SPY",days[0]);
  d.documents[0].sentiment[0].entityId="kb/etf/21";
  d.documents[1].sentiment.push(d.documents[1].sentiment[0]);
  d.documents[2].url="https://ft.com.example.org/finance";
  d.documents[3].published-=86400;
  assert.deepEqual(articleVotes("SPY",days[0],delivery(path,d),at),[]);
});
test("detect caps, hidden extra records, future dates, changed originals and wrong routes",()=>{
  const day=days[0], r=articles("TLT",day), path=articlePath("TLT",day);
  for(const o of [{...r,totalCount:2},{...r,extra:"private"},{...r,source:"TWITTER"},{...r,searchTicker:"SPY"},
    {...r,documents:Array(200).fill(r.documents[0]),totalCount:200}]){
    assert.throws(()=>articleVotes("TLT",day,delivery(path,o),at));
  }
  const doc=delivery(path,r);
  for(const corrupt of [{...doc,text:" "+doc.text},{...doc,retrievedAt:other},{...doc,path:articlePath("SPY",day)}])
    assert.throws(()=>articleVotes("TLT",day,corrupt,at));
  r.documents[0].published=Date.parse(other)/1000;
  assert.throws(()=>articleVotes("TLT",day,delivery(path,r),at));
});
test("equal site and date weights, URL deduplication and complete last day",()=>{
  const votes=days.map(day=>{
    const d=articles("SPY",day);
    d.documents.push({...d.documents[0],url:d.documents[0].url+"?another=ref",id:sha("copy"+day)});
    d.totalCount++;
    return articleVotes("SPY",day,delivery(articlePath("SPY",day),d),at);
  });
  assert.deepEqual(newsBreadth(votes),{stories:20,sites:3,dates:5,siteDays:15,tone:33.3});
  assert.equal(newsBreadth([...votes.slice(0,4),[]]),null);
  assert.equal(newsBreadth(votes.map(r=>r.slice(0,2))),null);
  assert.throws(()=>newsBreadth(votes.slice(1)));
  votes[0][4].score=-1;
  assert.throws(()=>newsBreadth(votes),/Conflicting/);
});
test("analyst readings exclude previews, stale portfolios, arithmetic errors and unreported weights",()=>{
  const route=analystPath("IWM"), r=analyst("IWM");
  const read=(x:typeof r)=>ratingsRange("IWM",delivery(route,x),at);
  const {bounds}=read(r);
  assert.deepEqual(bounds,{fund:"IWM",composition:"2026-12-04",low:-2,high:69,coveredTenth:6});
  assert.throws(()=>read({...r,isPreview:true}));
  assert.throws(()=>read(analyst("IWM",other)));
  assert.throws(()=>read(analyst("SPY")));
  r.data.topContributors[5].contributionPp+=0.009;
  assert.throws(()=>read(r));
  r.data.topContributors[5].contributionPp-=0.009;
  r.data.weightedConsensus.distribution.BUY=0.45;
  assert.throws(()=>read(r));
  r.data.coverage.weightCovered=49;
  assert.throws(()=>read(r));
  const all=(["SPY","QQQ","IWM","DIA"] as const).map(f=>ratingsRange(f,delivery(analystPath(f),analyst(f)),at).bounds);
  const stamp={retrievedAt:at,sha256:sha("fixture")};
  const measures=analystSignals(all,at,stamp,at);
  assert.deepEqual(measures.map(s=>s.series[0].value),[0,0,-22,0]);
  all[0].composition="2026-11-01";
  assert.throws(()=>analystSignals(all,at,stamp,at));
});
async function testRoot(t:TestContext,temporary=false){
  const root=await mkdtemp(join(tmpdir(),"tdc-etf-"));
  const env=process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(async()=>{if(env!==undefined)process.env.SENTISENSE_API_KEY=env;await rm(root,{recursive:true,force:true});});
  const dir=join(root,".consensus/private-sentisense");
  await durableDirectory(dir,0o700);
  await durableJSON(join(dir,temporary?"temporary-access.json":"credentials.json"),{
    apiKey:"synthetic",expiresAt:Math.floor(Date.now()/1000)+3600,
  });
  let time=at;
  const requests:string[]=[];
  async function receive(path:string){
    requests.push(path);
    const parts=path.split("/");
    const ticker=parts[2] as RangeFund,day=new URL("https://example.org/"+path).searchParams.get("startDate")!;
    const obj=path==="etfs"?directory:parts[0]==="etfs"?analyst(parts[1] as EquityFund,time):articles(ticker,day);
    const d=delivery(path,obj,time);
    return {...d,body:Buffer.from(d.text),temporary};
  }
  return {root,set:(s:string)=>{time=s;},files:join(dir,"etf-evidence-v1"),requests,
    options:{scheduled:true,receive,pause:async()=>{},clock:()=>time}};
}
test("a calendar gap suppresses news without breaking same-day analyst collection",async t=>{
  const {root,set,options}=await testRoot(t);
  const stamp="2028-07-05T11:50:00.000Z";
  assert.throws(()=>newsWindow(stamp));
  set(stamp);
  const checked=await collectEtfEvidence(root,{...options,receive:async path=>{
    const response=await options.receive(path);
    if (path==="etfs")return response;
    const obj=JSON.parse(response.text);
    obj.data.asOfDate="2028-07-03";
    const d=delivery(path,obj,stamp);
    return {...d,body:Buffer.from(d.text),temporary:false};
  }});
  assert.deepEqual([checked.status,checked.attempted,checked.invalid,checked.news,checked.analysts],["calendar",5,0,0,4]);
  const readings=await loadEtfEvidence(root,stamp);
  assert.equal(readings.length,4);
  await verifyEtfOriginals(root,readings,stamp);
});

test("offline news gaps keep their measured cause after scheduled account access ends",async t=>{
  await verifyRevisionMethod();
  const {root,options,requests,files}=await testRoot(t);
  const collected=await collectEtfEvidence(root,{...options, receive:async path=>{
    if(!path.startsWith("documents/ticker/IWM/") && path!==articlePath("DIA",days[4]))return options.receive(path);
    const saved=await options.receive(path);
    const obj=JSON.parse(saved.text);
    obj.documents=obj.documents.slice(0,path.includes("/IWM/")?1:0);
    obj.totalCount=obj.documents.length;
    const doc=delivery(path,obj);
    return {...doc,body:Buffer.from(doc.text),temporary:false};
  }});
  assert.deepEqual(collected,{status:"sparse_news",attempted:30,checked:30,invalid:0,news:3,analysts:4,gaps:[
    {fund:"IWM",stories:5,sites:1,dates:5,latest:true},{fund:"DIA",stories:16,sites:3,dates:4,latest:false}]});
  await unlink(join(files,"..","credentials.json"));
  assert.deepEqual(await collectEtfEvidence(root,options),{...collected,attempted:0});
  assert.equal(requests.length,30);
  await unlink(join(files,"news-"+days[2]+"-TLT.json"));
  assert.equal((await collectEtfEvidence(root,options)).status,"access");
  assert.equal(requests.length,30);
});

test("30 delivery bootstrap, no weekend news refetch, and only ten incremental requests on next trading day",async t=>{
  const {root,set,files,options}=await testRoot(t);
  assert.deepEqual(await collectEtfEvidence(root,options),
    {status:"complete",attempted:30,checked:30,invalid:0,news:5,analysts:4});
  assert.equal((await stat(files)).mode&0o077,0);
  assert.equal((await stat(join(files,"directory-2026-12-13.json"))).mode&0o077,0);
  assert.equal((await collectEtfEvidence(root,options)).attempted,0);
  set(other);
  assert.equal((await collectEtfEvidence(root,options)).attempted,5);
  set("2026-12-15T12:00:00.000Z");
  const result=await collectEtfEvidence(root,options);
  assert.equal(result.attempted,10);
  assert.equal(result.status,"complete");
  assert.equal((await loadEtfEvidence(root,at)).length,9);
});
test("a negative balance just inside zero survives a durable draft and exact peer replay",async t=>{
  const {root,options}=await testRoot(t);
  const collected=await collectEtfEvidence(root,{...options,receive:async path=>{
    if(path!==analystPath("SPY"))return options.receive(path);
    const source=analyst("SPY");
    const d=delivery(path,{...source,data:{...source.data,weightedConsensus:{
      ...source.data.weightedConsensus,consensusLabel:"HOLD",distribution:{BUY:0.3,HOLD:0.375,SELL:0.325},
    }}});
    return {...d,body:Buffer.from(d.text),temporary:false};
  }});
  assert.equal(collected.analysts,4);
  const original=await loadEtfEvidence(root,at);
  const rows:typeof original=JSON.parse(JSON.stringify(original));
  await verifyEtfOriginals(root,rows,at);
  const spy=rows.find(s=>s.family==="analysts" && s.instruments[0]==="SPY")!;
  assert.deepEqual(spy.metrics.slice(0,2).map(m=>m.value),[-5,0]);
  spy.metrics[1].value=-1;
  await assert.rejects(verifyEtfOriginals(root,rows,at));
});
test("neutral ETF peer readings require every retained original in preflight and issuance", async t => {
  const {root,files,options}=await testRoot(t);
  const collected=await collectEtfEvidence(root,{...options,receive:async path=>{
    if(path!==analystPath("IWM"))return options.receive(path);
    const source=analyst("SPY");
    const d=delivery(path,{...source,data:{...source.data,ticker:"IWM"}});
    return {...d,body:Buffer.from(d.text),temporary:false};
  }});
  assert.equal(collected.analysts,4);
  const signals=await loadEtfEvidence(root,at);
  assert.deepEqual(signals.filter(s=>s.family==="analysts").map(s=>s.series[0].value),[0,0,0,0]);
  const draft:Snapshot={schemaVersion:1,origin:"prospective",engineVersion:"consensus-rules-1.1.0",
    id:at.replace(/[:.]/g,"-"),issuedAt:at,cutoff:at,signals,catalysts:[],sourcesAttempted:30,collectionErrors:[]};
  await verifyCollectedSources(root,draft);
  await unlink(join(files,"ratings-2026-12-13-DIA.json"));
  await assert.rejects(verifyCollectedSources(root,draft),/original deliveries/);
  assert.equal((await loadEtfEvidence(root,at)).length,5);
});
test("one lost date blocks only the affected ETF, a missing rating blocks the entire peer set",async t=>{
  const {root,files,options}=await testRoot(t);
  await collectEtfEvidence(root,options);
  const rows=await loadEtfEvidence(root,at);
  await verifyEtfOriginals(root,rows,at);
  await unlink(join(files,"news-2026-12-11-QQQ.json"));
  await assert.rejects(verifyEtfOriginals(root,rows,at));
  assert.equal((await loadEtfEvidence(root,at)).length,8);
  await unlink(join(files,"ratings-2026-12-13-DIA.json"));
  assert.equal((await loadEtfEvidence(root,at)).length,4);
  assert.equal((await collectEtfEvidence(root,options)).attempted,0);
});
test("no scheduled temporary use and no duplicate transport attempt",async t=>{
  const {root,options,requests}=await testRoot(t,true);
  assert.equal((await collectEtfEvidence(root,options)).attempted,0);
  let count=0;
  const fail={...options,scheduled:false,receive:async()=>{count++;throw Error("quota");}};
  assert.equal((await collectEtfEvidence(root,fail)).status,"interrupted");
  assert.equal((await collectEtfEvidence(root,fail)).attempted,0);
  assert.equal(count,1);
  assert.deepEqual(requests,[]);
});
test("derived scope cannot change an issued vote or leak individual documents",async t=>{
  const {root,options}=await testRoot(t);
  await collectEtfEvidence(root,options);
  const rows=await loadEtfEvidence(root,at);
  for(const s of rows) {
    validateSourceCitation(s.source.url);
    assert.deepEqual(s.directionalInstruments,[]);
    assert.ok(Object.values(s.scores).every(v=>v===null));
  }
  assert.doesNotMatch(JSON.stringify(rows),/FIRM|\/story\/|kb\/etf|voteCount|upsidePercent/);
  assert.throws(()=>validateSourceCitation("https://sentisense.ai/docs/api/documents/?account=people"));
  assert.throws(()=>validateEtfEvidence(rows.slice(0,-1),at));
  const original:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T05-19-25-787Z.json",import.meta.url),"utf8"));
  const candidate=replaceEtfEvidence({...original,issuedAt:at,cutoff:at},rows);
  const panel=directionalPanel(candidate,"IWM",other);
  assert.equal(panel.find(r=>r.id==="analysts")?.score,-1);
  assert.equal(panel.find(r=>r.id==="news")?.score,1);
  assert.equal(directionalPanel(candidate,"IWM","2026-12-15T14:30:00.000Z").find(r=>r.id==="news")?.score,null);
  assert.deepEqual(directionalPanel(candidate,"MARKET"),directionalPanel({...original,issuedAt:at,cutoff:at},"MARKET"));
  assert.deepEqual(directionalPanel(candidate,"IWM").filter(r=>r.kind==="issued"),directionalPanel(original,"IWM").filter(r=>r.kind==="issued"));
  assert.throws(()=>replaceEtfEvidence(original,rows));
  const one=newsSignal("SPY",{stories:10,dates:4,siteDays:10,sites:3,tone:0},{retrievedAt:at,sha256:sha("alt")},at);
  await assert.rejects(verifyEtfOriginals(root,[one],at));
  rows[0].scores.daily=1;
  assert.throws(()=>validateEtfEvidence(rows,at));
});
