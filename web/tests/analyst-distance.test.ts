import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readFileSync } from "node:fs";
import { distanceSignal, distanceWindow, targetCsv, validateDistance, type AnalystDistance } from "../lib/consensus/analyst-distance.ts";
import { closeSeries, aggregateTargets, distanceBp, hash, type Sample } from "../lib/consensus/analyst-distance-calculation.ts";
import { prepareDistances, readDistances, verifyDistances, validateTargetDocument } from "../lib/consensus/analyst-distance-source.ts";
import { editorialDailyInput } from "../lib/consensus/daily-editorial-point.ts";
import { directionalPanel } from "../lib/consensus/directional-panel.ts";
import { effectiveStatus, signalScore } from "../lib/consensus/engines/v2.ts";
import { publishedInputs, checkInputDelivery } from "../lib/consensus/input-delivery.ts";
import { inputReceipts, renderReceipt } from "../lib/consensus/input-receipts.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { newYorkTimestamp } from "../lib/consensus/time.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const at="2026-12-15T12:00:00.000Z", later="2026-12-15T12:53:18.971Z";
const w=distanceWindow(at)!;
const r:AnalystDistance={fund:"SPY",holdings:"2026-09-30",wider:3,narrower:2,tied:1,latest:"2026-12-08",
  firms:3,pairs:10,checkedAt:at,proof:hash("sample")};
const signal=distanceSignal(r);
const base:Snapshot=JSON.parse(readFileSync(new URL("../public/consensus/2026-12-15T12-53-18-971Z.json",import.meta.url),"utf8"));

test("each week selects the same completed window including Thanksgiving and the short session",()=>{
  assert.equal(w.days.length,84);
  assert.equal(w.from,"2026-08-14");
  assert.equal(w.through,"2026-12-11");
  assert.ok(!w.days.includes("2026-11-26") && w.days.includes("2026-11-27"));
  assert.deepEqual(distanceWindow("2026-12-18T20:59:59.999Z"),w);
  assert.equal(distanceWindow(w.expires),null);
  assert.equal(distanceWindow("2026-12-21T12:00:00.000Z")?.expires,"2026-12-24T18:00:00.000Z");
  assert.equal(distanceWindow("2026-12-28T12:00:00.000Z")?.through,"2026-12-24");
  assert.equal(distanceWindow("2026-04-06T12:00:00.000Z"),null);
  assert.equal(distanceWindow("2028-07-05T12:00:00.000Z"),null);
  assert.equal(distanceWindow("2026-06-08T12:00:00.000Z")?.expires,"2026-06-12T20:00:00.000Z");
});

test("distance retains exact half points and normalizes to each publication date",()=>{
  assert.equal(distanceBp("1.00005",1),1n);
  assert.equal(distanceBp("0.99995",1),-1n);
  assert.equal(distanceBp("1.000049",1),0n);
  assert.equal(distanceBp("12.005",10),2005n);
  assert.equal(distanceBp("60",50),distanceBp("120",100));
  assert.ok(distanceBp("110",120)<distanceBp("100",95));
  for (const bad of ["0","-23","NaN","1e3","Infinity","00.0"]) assert.throws(()=>distanceBp(bad,10));
  assert.throws(()=>distanceBp("2",0));
});

const earlier=w.days[2], second=w.days[42];
const stocks=new Map(["A","B","C","D","E"].map(t=>[t,new Map([[earlier,100],[second,50]])]));
const pair=(ticker:string,firm:string,last:string)=>({ticker,firm,earlier,later:second,first:"100",last});
const fixture:Sample={fund:"SPY",companies:20,holdings:r.holdings,pairs:[
  pair("A","one","55"),pair("A","two","61"),pair("A","three","70"),pair("B","one","40"),
  pair("C","one","45"),pair("D","two","50"),pair("E","one","60"),pair("E","two","40"),
]};

test("one company has one count even when covered by many research houses",()=>{
  const result=aggregateTargets(fixture,w.days,stocks,at,r.proof)!;
  assert.deepEqual(result.metrics.map(m=>m.value),[1,2,2,3,8,5]);
  assert.equal(result.series[0].value,-1);
  assert.equal(aggregateTargets({...fixture,pairs:fixture.pairs.filter(p=>p.ticker!=="D")},w.days,stocks,at,r.proof),null);
  assert.equal(aggregateTargets({...fixture,pairs:fixture.pairs.filter(p=>p.firm!=="three")},w.days,stocks,at,r.proof),null);
  const missing=new Map(stocks);
  missing.delete("E");
  assert.throws(()=>aggregateTargets(fixture,w.days,missing,at,r.proof),/Missing/);
  for(const extra of [fixture.pairs[0],pair("a","new","3"),{...pair("A","four","12"),earlier:second}]){
    assert.throws(()=>aggregateTargets({...fixture,pairs:[...fixture.pairs,extra]},w.days,stocks,at,r.proof),/pair/);
  }
});

test("only a timely unaltered CC BY disclosure and the reviewed citation are eligible",()=>{
  const csv="test";
  const headers={"content-type":"text/csv; charset=utf-8",date:new Date(at).toUTCString(),
    "content-disposition":'attachment; filename="dalsna-analyst-price-targets.csv"'};
  const d={headers,csv,source:targetCsv,asOf:at,sha256:hash(csv)};
  validateTargetDocument(d,w,later);
  for(const changed of [{csv:"new"},{source:targetCsv+"?v=1"},{asOf:"2026-12-08T12:00:00.000Z"},
    {headers:{...headers,"content-type":"text/html"}},{headers:{...headers,date:new Date(later).toUTCString()}}])
    assert.throws(()=>validateTargetDocument({...d,...changed},w,later));
  validateSourceCitation(signal.source.url);
  assert.throws(()=>validateSourceCitation(signal.source.url+"?other=1"));
  assert.throws(()=>validateSourceCitation(targetCsv));
});

test("the entire stock history must be regular, consolidated, unadjusted and consecutive",()=>{
  const lines=w.days.map(day=>JSON.stringify({timestamp:newYorkTimestamp(day.replaceAll("-","")+"T000000"),
    open:11,high:14,low:9,close:10,vwap:10,volume:90,trade_count:45,symbol:"AA",symbol_id:1,is_gap:false,gap_fill_method:0}));
  const headers={"content-type":"application/x-ndjson",date:new Date(at).toUTCString(),
    "x-feed":"consolidated","x-format":"jsonl","x-preview-limit":"100","x-hours":"regular","x-row-count":"84",
    "x-session":"exchange America/New_York 00:00","x-data-through":"2026-12-12T00:59:00Z","x-bars-charged":null};
  const stock=(data:string[])=>({source:"https://getmarkethistory.com/api/v1/bars/stocks/us/AA/1d?hours=regular&adjust=raw",
    fund:"AA",headers,retrievedAt:at,text:data.join("\n"),sha256:hash(data.join("\n"))});
  assert.equal(closeSeries(stock(lines),"AA",w,at,later).close.size,84);
  const mutation=(update:object)=>[JSON.stringify({...JSON.parse(lines[0]),...update}),...lines.slice(1)];
  for(const bad of [lines.slice(1),[lines[1],...lines.slice(1)],mutation({symbol:"BB"}),mutation({symbol_id:2}),
    mutation({trade_count:0}),mutation({close:19}),mutation({is_gap:true}),mutation({timestamp:"2026-08-14T05:00:00Z"})])
    assert.throws(()=>closeSeries(stock(bad),"AA",w,at,later));
  const updates:Record<string,string>[]=[{"x-feed":"iex"},{"x-hours":"extended"},{"x-bars-charged":"100"},
    {"x-adjustment":"splits"},{"x-data-through":"2026-12-11T18:00:00Z"},{"x-next-cursor":"another"}];
  for(const update of updates)
    assert.throws(()=>closeSeries({...stock(lines),headers:{...headers,...update}},"AA",w,at,later));
});

test("rollover, changed aggregate, future observation and duplicate fund all fail",()=>{
  validateDistance([signal],at,later);
  assert.equal(effectiveStatus(signal,"2026-12-18T20:59:59.999Z"),"available");
  assert.equal(effectiveStatus(signal,w.expires),"stale");
  assert.throws(()=>validateDistance([signal],at,w.expires));
  assert.throws(()=>validateDistance([signal,signal],at,later));
  assert.throws(()=>validateDistance([{...signal,series:[{date:w.through,value:2}]}],at,later));
  assert.throws(()=>validateDistance([{...signal,source:{...signal.source,retrievedAt:later}}],at,later));
  for(const changed of [{firms:2},{latest:"2026-12-14"},{holdings:"2026-05-01"},{pairs:5},{wider:0},{proof:"0".repeat(64)}])
    assert.throws(()=>distanceSignal({...r,...changed}));
});

test("an analyst comparison is a last resort on its own fund and never a proxy for the registered trial",()=>{
  const original=base;
  const added={...original,signals:[...original.signals,signal]};
  for(const instrument of ["SPY","QQQ","IWM","DIA","MARKET","TLT"] as const)
    assert.deepEqual(directionalPanel(added,instrument),directionalPanel(original,instrument));
  const isolated={...original,signals:[...original.signals.filter(s=>s.family!=="analysts"),signal]};
  const result=(fund:"QQQ"|"SPY")=>directionalPanel(isolated,fund).find(x=>x.id==="analysts");
  assert.equal(result("SPY")?.rule,"matched-target-distance");
  assert.equal(result("SPY")?.score,1);
  assert.equal(result("QQQ")?.kind,"pending");
  assert.equal(directionalPanel(isolated,"SPY",w.expires).find(x=>x.id==="analysts")?.kind,"pending");
  for(const h of ["daily","weekly","monthly"] as const) assert.equal(signalScore(signal,"SPY",h),null);
  assert.equal(editorialDailyInput("analysts",isolated,"SPY","2026-12-14","2026-12-15T14:30:00.000Z"),null);
  const card=inputReceipts(isolated).rows.find(f=>f.fund==="SPY")!.cells.find(c=>c.id==="analysts")!;
  assert.ok(card.fallback);
  assert.equal(card.sources[0].retrieved,at);
  assert.equal(card.sources[0].observed,w.through);
  assert.equal(card.sources[0].released,null);
  const delivery=checkInputDelivery(publishedInputs(isolated),null,later);
  const html=renderReceipt("SPY","analysts","Analysts","Comparison",delivery,inputReceipts(isolated));
  assert.match(html,/class="proof-source">Dalsna Finance</);
  assert.doesNotMatch(html,/Chart fallback/);
});

// Exercise the real local storage and request stages against a bounded
// response fixture. The issuer/CSV join has its own Python tests.
async function captureFixture(t:TestContext) {
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)});
  const root=await mkdtemp(join(tmpdir(),"tdc-distance-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,"scripts"));
  const program=join(root,"scripts","analyst_distance.py");
  const funds=["SPY","QQQ","IWM","DIA"].map(fund=>({...fixture,fund}));
  await writeFile(program, "import sys,json\nassert json.load(sys.stdin)['csv']=='reports'\n"+
    "print('"+JSON.stringify({proof:hash("members"),funds})+"')\n");
  const folder=join(root,".consensus","private-analyst-distance","v1",w.through);
  const visited:string[]=[];
  const request:typeof fetch=async (url,options)=>{
    assert.equal(new Headers(options?.headers).get("authorization"),null);
    const date=new Date(at).toUTCString();
    visited.push(String(url));
    if(url===targetCsv) return new Response("reports",{headers:{
      "content-type":"text/csv",date,"content-disposition":'attachment; filename="dalsna-analyst-price-targets.csv"'}});
    const stock=new URL(String(url));
    assert.equal(stock.origin,"https://getmarkethistory.com");
    assert.equal(stock.search,"?hours=regular&adjust=raw");
    const symbol=stock.pathname.split("/").at(-2)!;
    assert.match(symbol,/^[A-E]$/);
    const rows=w.days.map(day=>JSON.stringify({timestamp:newYorkTimestamp(day.replaceAll("-","")+"T000000"),
      open:50,high:105,low:49,close:day===earlier?100:50,vwap:60,volume:440,trade_count:15,
      symbol,symbol_id:symbol.charCodeAt(0),is_gap:false,gap_fill_method:0}));
    return new Response(rows.join("\n"),{headers:{date,"content-type":"application/x-ndjson",
      "x-feed":"consolidated","x-format":"jsonl","x-preview-limit":"100","x-hours":"regular",
      "x-row-count":"84","x-session":"exchange America/New_York 00:00","x-data-through":"2026-12-12T00:59:00Z"}});
  };
  return {root,program,folder,request,visited};
}

test("first collection shares stock visits, enforces its seals and replays without network",async t=>{
  const {root,folder,request,visited}=await captureFixture(t);
  const first=await prepareDistances(root,request);
  assert.equal(first.status,"verified");
  assert.equal(visited.length,6);
  assert.equal(new Set(visited).size,6);
  const expected=await readDistances(root,later);
  assert.equal(expected.length,4);
  for(const sample of expected) assert.deepEqual(sample.metrics.map(m=>m.value),[1,2,2,3,8,5]);
  assert.deepEqual(await readDistances(root,"2026-12-15T11:59:59.999Z"),[]);
  await verifyDistances(root,expected,later);
  await assert.rejects(verifyDistances(root,expected.slice(1),later),/differ/);
  assert.deepEqual(await prepareDistances(root,request),{...first,requests:0});
  const file=join(folder,"B.json");
  const data=JSON.parse(await readFile(file,"utf8"));
  await writeFile(file,JSON.stringify({...data,headers:{...data.headers,etag:"changed"}}));
  await assert.rejects(readDistances(root,later),/changed/);
  await unlink(file);
  await assert.rejects(prepareDistances(root,request),/lost/);
  assert.equal(visited.length,6);
});

test("failed SEC matching does not pin a bad week or repeat the visit",async t=>{
  const {root,program,folder,request,visited}=await captureFixture(t);
  await writeFile(program,"raise ValueError()\n");
  await assert.rejects(prepareDistances(root,request),/SEC/);
  assert.deepEqual(await readdir(folder),["visit-2026-12-15.json"]);
  assert.equal((await prepareDistances(root,request)).status,"incomplete");
  assert.deepEqual(visited,[targetCsv]);
  await writeFile(join(folder,"visit-2026-12-15.json"),"null");
  await assert.rejects(prepareDistances(root,request),/Invalid analyst/);
  assert.deepEqual(visited,[targetCsv]);
});
