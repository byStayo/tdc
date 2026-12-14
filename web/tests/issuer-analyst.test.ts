import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, rm, readFile, stat, writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {durableDirectory, durableJSON} from "../lib/publication-storage.ts";
import {missingSignals} from "../lib/consensus/registry.ts";
import {validateSourceCitation} from "../lib/consensus/source-citation.ts";
import {ANALYST_CITATION,ANALYST_NAMES,GUIDED_NAMES,REVENUE_ID,TARGET_ID,targetWindow,
  validateAnalystPanel,replaceAnalystPanel, type AnalystName} from "../lib/consensus/issuer-analyst.ts";
import {analystRoute,collectIssuerAnalysts,issuerPanel,loadRevenueExpectations,loadTargetBreadth,readForecast,readTargets,
  verifyIssuerAnalystOriginals} from "../lib/consensus/issuer-analyst-source.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const at="2026-12-13T06:46:00.000Z", digest=(s:string)=>createHash("sha256").update(s).digest("hex");
const period:Record<AnalystName,string>={
  AAPL:"Q1 2027",AMD:"Q4 2026",MSFT:"Q2 2027",NVDA:"Q4 2027",QCOM:"Q1 2027",
};
const latest:Record<AnalystName,string>={
  AAPL:"2026-09-26",AMD:"2026-09-26",MSFT:"2026-09-30",NVDA:"2026-10-25",QCOM:"2026-09-27",
};
const end:Record<AnalystName,string>={
  AAPL:"2026-12-26",AMD:"2026-12-26",MSFT:"2026-12-31",NVDA:"2027-01-31",QCOM:"2026-12-27",
};
const issue="2026-11-29T16:50:09.000Z";
function context():Snapshot {
  const gap=missingSignals(at);
  return {cutoff:at,collectionErrors:["analyst-revisions: missing","other: issue"],sourcesAttempted:1,
    signals:[...gap,...GUIDED_NAMES.map(ticker=>({...gap[0],status:"available",id:"earnings-"+ticker,series:[{date:latest[ticker],value:27}],
      source:{...gap[0].source,retrievedAt:issue}}))],
    review:{guidance:GUIDED_NAMES.map(ticker=>({ticker,sourceId:ticker,fiscalPeriod:"FY"+period[ticker].slice(3)+" "+period[ticker].slice(0,2),
        revenue:{kind:"range",low:10,high:11}})),
      sources:GUIDED_NAMES.map(id=>({id,sha256:digest(id),publishedAt:issue,retrievedAt:issue}))}} as unknown as Snapshot;
}
const row = (snapshotDate:string,targetMean:number,numberOfAnalysts=8) => {
  const observedAt=snapshotDate+"T16:00:00Z";
  return {snapshotDate,targetMean,observedAt,observedAtEpoch:Date.parse(observedAt)/1000,numberOfAnalysts,targetLow:90,targetHigh:120};
};
function sample(ticker:AnalystName="AMD"){
  return {
    history:{ticker,from:"2026-11-13",to:"2026-12-12",count:2,
      history:[row("2026-12-04",101),row("2026-12-11",ticker==="MSFT"?99:ticker==="QCOM"?101:103,ticker==="NVDA"?7:8)]},
    estimates:{ticker,estimates:[{periodType:"CURRENT_QUARTER",periodLabel:"2027-02-08",fiscalPeriodEnd:end[ticker],
      fiscalQuarter:period[ticker],revenueLow:8e9,revenueHigh:13e9,numberOfAnalystsRevenue:9,
      revenueMean:ticker==="MSFT"?9.7e9:ticker==="NVDA"?11.7e9:11e9}]},
  };
}
const doc=(data:ReturnType<typeof sample>[keyof ReturnType<typeof sample>])=>{
  const kind="history" in data?"history":"estimates";
  const text=JSON.stringify({data,isPreview:true,previewReason:"PRO_REQUIRED",totalCount:2});
  return {text,route:analystRoute(data.ticker,kind,at),sha256:digest(text),retrievedAt:at};
};
async function setup(t:TestContext){
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)});
  const root=await mkdtemp(join(tmpdir(),"tdc-analysts-"));
  const dir=join(root,".consensus/private-sentisense");
  await durableDirectory(dir,0o700);
  const env=process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(async()=>{if(env!==undefined) process.env.SENTISENSE_API_KEY=env;await rm(root,{recursive:true,force:true});});
  const fake="ss_live_synthetic_example";
  await durableJSON(join(dir,"temporary-access.json"),{apiKey:fake,expiresAt:Date.now()/1000+7200});
  const snapshot=context();
  const requests:string[]=[];
  const receive=async(route:string,key:unknown)=>{
    assert.equal(key,fake);
    const issuer=route.split("/")[1] as AnalystName;
    assert.ok(ANALYST_NAMES.includes(issuer));
    const data=doc(sample(issuer)[route.endsWith("estimates")?"estimates":"history"]);
    assert.equal(route,data.route);
    requests.push(route);
    return {...data,body:Buffer.from(data.text),temporary:true};
  };
  return {root,dir,snapshot,requests,options:{pause:async()=>{},receive,scheduled:false}};
}

test("the same original five target histories and USD revenue expectations reproduce without credentials at issue",async t=>{
  const {root,dir,snapshot,requests,options}=await setup(t);
  const skipped=await collectIssuerAnalysts(root,{...options,scheduled:true});
  assert.equal(skipped.attempted,0);
  assert.deepEqual(skipped.states,{history:"access",estimates:"access"});
  const result=await collectIssuerAnalysts(root,options);
  assert.deepEqual(result.states,{history:"checked",estimates:"checked"});
  assert.equal(requests.length,10);
  assert.equal((await collectIssuerAnalysts(root,options)).attempted,0);
  const file=join(dir,"issuer-estimates-v1/2026-12-13-history.json");
  assert.equal((await stat(file)).mode & 0o777,0o600);
  const panel=await issuerPanel(root,snapshot);
  assert.deepEqual(panel.map(s=>s.id),[TARGET_ID,REVENUE_ID]);
  const [targets,revenue]=panel;
  assert.deepEqual(targets.metrics.map(m=>m.value),[2,1,1,1]);
  assert.equal(targets.series[0].value,25);
  assert.deepEqual(revenue.metrics.map(m=>m.value),[1,2,1]);
  assert.equal(revenue.series[0].value,50);
  for(const s of panel) {
    assert.deepEqual(s.instruments,["MARKET","SPY","QQQ"]);
    assert.deepEqual(s.directionalInstruments,[]);
    assert.deepEqual(Object.values(s.scores),[null,null,null]);
    assert.doesNotMatch(JSON.stringify(s),/ss_live|targetMean|targetLow|revenueMean|revenueHigh|PRO_REQUIRED|numberOfAnalysts|api\/v1/);
  }
  const live=replaceAnalystPanel(snapshot,panel);
  assert.deepEqual(live.signals.find(s=>s.id==="analyst-revisions")?.instruments,["IWM","DIA","TLT"]);
  assert.match(live.signals.find(s=>s.id==="earnings-expectations")!.summary,/later filing/);
  assert.ok(live.collectionErrors.includes("other: issue"));
  await verifyIssuerAnalystOriginals(root,live);
  assert.throws(()=>validateAnalystPanel({...live,cutoff:"2026-12-13T06:45:59.999Z"}));
  assert.throws(()=>validateAnalystPanel({...live,cutoff:"2026-12-14T13:00:00.000Z"}));
  assert.throws(()=>replaceAnalystPanel(live,[targets,targets]));
  assert.throws(()=>replaceAnalystPanel(live,[{...targets,scores:{...targets.scores,daily:0}}]));
  assert.throws(()=>validateAnalystPanel({...snapshot,signals:[...snapshot.signals,targets]}));
  assert.deepEqual(replaceAnalystPanel(live,panel).signals,live.signals);
  const altered=structuredClone(live);
  altered.signals.find(s=>s.id===TARGET_ID)!.source.sha256=digest("alternate source");
  await assert.rejects(verifyIssuerAnalystOriginals(root,altered));
  assert.equal((await issuerPanel(root,{...snapshot,cutoff:"2026-12-14T12:00:00.000Z"})).length,0);
  const raw=JSON.parse(await readFile(file,"utf8"));
  raw.packet.originals[0].text+=" ";
  await writeFile(file,JSON.stringify(raw));
  await assert.rejects(loadTargetBreadth(root,at));
  assert.deepEqual((await issuerPanel(root,snapshot)).map(s=>s.id),[REVENUE_ID]);
});

test("a different quarter, premature statement, mismatched issuer release or later financial report withholds the comparison",async t=>{
  const {root,snapshot,options}=await setup(t);
  await collectIssuerAnalysts(root,options);
  for(const change of [
    (s:Snapshot)=>{s.review!.guidance![0].fiscalPeriod="FY2026 Q3";},
    (s:Snapshot)=>{s.review!.sources[0].publishedAt=at.slice(0,10);},
    (s:Snapshot)=>{s.review!.sources[0].publishedAt="2026-12-13T20:00:00.000Z";},
    (s:Snapshot)=>{s.signals.find(x=>x.id==="earnings-AMD")!.series[0].date="2026-12-26";},
    (s:Snapshot)=>{s.signals.find(x=>x.id==="earnings-MSFT")!.series[0].date="2026-09-27";},
    (s:Snapshot)=>{s.review!.guidance!.pop();},
  ]){
    const modified=structuredClone(snapshot);
    change(modified);
    await assert.rejects(loadRevenueExpectations(root,modified));
  }
  const modified=replaceAnalystPanel(snapshot,await issuerPanel(root,snapshot));
  modified.review!.sources[0].sha256=digest("altered");
  await assert.rejects(verifyIssuerAnalystOriginals(root,modified));
});

test("partial access spends one attempt, sends no further queries, and never seals a partial group",async t=>{
  const {root,snapshot,options}=await setup(t);
  let calls=0;
  const failed=await collectIssuerAnalysts(root,{...options,receive:async (route,key)=>{
    if (++calls===3) throw Error("rate limit");
    return options.receive(route,key);
  }});
  assert.equal(failed.attempted,3);
  assert.equal((await collectIssuerAnalysts(root,options)).attempted,0);
  assert.deepEqual(await issuerPanel(root,snapshot),[]);
});

test("time, panel, fiscal period, source, and issuer checks reject inexact inputs",()=>{
  assert.deepEqual(targetWindow(at),{from:"2026-11-13",to:"2026-12-12",session:"2026-12-11",previous:"2026-12-04"});
  assert.equal(targetWindow("2026-11-30T13:00:00.000Z").previous,"2026-11-19");
  validateSourceCitation(ANALYST_CITATION);
  for(const bad of [ANALYST_CITATION+"?x=y","https://sentisense.ai/", "https://app.sentisense.ai/api/v1/analyst/AMD/estimates"])
    assert.throws(()=>validateSourceCitation(bad));
  const {estimates,history}=sample();
  for(const malformed of [{periodType:"NEXT_QUARTER"},{periodLabel:"0q"},{numberOfAnalystsRevenue:2},
    {revenueMean:null},{revenueMean:56e9},{periodLabel:"2026-12-13"},{fiscalPeriodEnd:"2026-02-29"},{fiscalQuarter:null}]){
    const d=structuredClone(estimates);
    Object.assign(d.estimates[0],malformed);
    assert.throws(()=>readForecast(doc(d),"AMD",at));
  }
  assert.throws(()=>readTargets(doc(history),"NVDA",at));
  assert.throws(()=>readTargets({...doc(history),sha256:digest("different")},"AMD",at));
  for(const malformed of [{snapshotDate:"2026-12-10"},{observedAtEpoch:1},{targetMean:30},{numberOfAnalysts:2}]){
    const d=structuredClone(history);
    Object.assign(d.history[1],malformed);
    assert.throws(()=>readTargets(doc(d),"AMD",at));
  }
});
