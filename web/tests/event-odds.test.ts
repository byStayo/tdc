import { seedReleaseBook } from "./publisher-fixture.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { durableJSON } from "../lib/publication-storage.ts";
import { CORE_ODDS, FED_ODDS, FOMC_URL, ODDS_CITATIONS, coreThreshold, lastOddsSession, nextDecision,
  validateEventOdds, oddsSignal, type CoreAnchor } from "../lib/consensus/event-odds.ts";
import { attachEventOdds, captureEventOdds, coreReference, ODDS_ENDPOINT, verifiedOdds,
  verifyOddsOriginals, type OddsReceipt } from "../lib/consensus/event-odds-source.ts";
import { directionalPanel } from "../lib/consensus/directional-panel.ts";
import { effectiveStatus } from "../lib/consensus/engine.ts";
import { digest, validateSnapshot, observationDigest, publishSnapshot } from "../lib/consensus/history.ts";
import { exchangeCalendarVersion, exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import { FIRST_RATE_SOURCE } from "../lib/consensus/firstrate-technicals.ts";
import { inflationOddsInput, inflationOddsStudy } from "../lib/consensus/inflation-odds-study.ts";
import { recordPreopenReceipt } from "../lib/consensus/preopen-receipt.ts";
import { OUTCOME_PRICE_BASIS } from "../lib/consensus/price-basis.ts";
import { publisherSecondaryStudies } from "../lib/consensus/secondary-studies.ts";
import { missingSignals } from "../lib/consensus/registry.ts";
import { verifyDevelopmentSource } from "../lib/consensus/review-sources.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const body = "Embargoed until 8:30 a.m. (ET) Thursday, December 10, 2026 CONSUMER PRICE INDEX - NOVEMBER 2026. "+
  "The index for all items less food and energy rose 2.9 percent over the past 12 months. "+
  "The Consumer Price Index news release for December 2026 is scheduled to be published on Wednesday, January 13, 2027, at 8:30 a.m. (ET).";
const cutoff = "2026-12-13T03:00:00.000Z";
const releaseAt = "2026-12-10T13:30:00.000Z";
const quoteAt = "2026-12-13T02:00:00.437Z";
const sha = (raw:string) => createHash("sha256").update(raw).digest("hex");
const candidate = { day:"2026-12-10",kind:"cpi" as const,scheduled:releaseAt,
  url:"https://www.bls.gov/news.release/archives/cpi_12102026.htm" };
const release = (html=body) => verifyDevelopmentSource(candidate,{
  retrievedAt:"2026-12-10T13:31:00.000Z",bytes:Buffer.from(html),sha256:sha(html),
});
const anchor = coreReference(release(),Buffer.from(body));
const cpi = () => ({slug:"inflation-tracker",title:"CPI Inflation Probability Tracker",section:"macro",updated_at:quoteAt,
  data:["Core >2.9% (26DEC)",">2.9% (26DEC)","Core >2.8% (26DEC)","Core >2.9% (27JAN)"]
    .map((outcome,i)=>({outcome,source:"kalshi",probability:i===0 ? 0.20 : 0.95,volume_24h:i===0 ? 125 : 9000,snapshot_at:quoteAt}))});
const fed = () => ({
  source:"PredictionMarketsPicks.com — Free to use with attribution",toolUrl:ODDS_CITATIONS[FED_ODDS],
  attribution:"Link back to "+ODDS_CITATIONS[FED_ODDS],basis:"per_meeting",basisNote:"KXFEDDECISION",
  meeting:{date:"2027-01-27",decision:null},venueLabels:{kalshi:"Kalshi",polymarket:"Polymarket"},coverage:{rows:5},
  outcomes:["HOLD"],series:["kalshi","kalshi","futures","kalshi","polymarket"].map((venue,i)=>({
    day:i===3 ? "2026-12-12" : i===0 ? "2026-12-10" : "2026-12-11",outcome:"HOLD",venue,source:"live",probability:[0.22,0.24,0,0.9,0.3][i],
  })),
});
function receipt(payload:unknown,isFed=false):OddsReceipt {
  const raw=JSON.stringify(payload);
  return {url:ODDS_ENDPOINT[isFed ? FED_ODDS : CORE_ODDS],serverDate:new Date(cutoff).toUTCString(),
    attribution:"PredictionMarketsPicks.com - "+(isFed ? ODDS_CITATIONS[FED_ODDS] : "https://predictionmarketspicks.com"),
    receivedAt:cutoff,raw,sha256:sha(raw)};
}
function fixture(): Snapshot {
  const generic=missingSignals(cutoff).find(x=>x.id==="prediction-markets")!;
  return { id:cutoff.replace(/[:.]/g,"-"),issuedAt:cutoff,cutoff,origin:"prospective",schemaVersion:1,
    engineVersion:"consensus-rules-2.0.0",signals:[generic,{...generic,id:"fomc-calendar",title:"Calendar",status:"available",
      source:{...generic.source,url:FOMC_URL,name:"Federal Reserve",sha256:sha("calendar"),frequency:"scheduled events",observedAt:cutoff}}],
    catalysts:[{ id:"fomc-2027-01-27", at:"2027-01-27", title:"FOMC meeting concludes", kind:"scheduled",
      source:"Federal Reserve",url:FOMC_URL,importance:"major"}],sourcesAttempted:1,collectionErrors:["prediction-markets: Missing"] };
}
test("the same decision calendar accepts exactly both meeting labels",()=>{
  const s=fixture();
  const first=s.catalysts[0];
  assert.equal(nextDecision(s),first.at);
  first.title+=" · economic projections";
  assert.equal(nextDecision(s),first.at);
  first.title+=" (estimate)";
  assert.throws(()=>nextDecision(s),/Unconfirmed/);
  first.title="FOMC meeting concludes · economic projections";
  s.catalysts.push({...first});
  assert.throws(()=>nextDecision(s),/Unconfirmed/);
  s.catalysts.pop();
  first.url="https://example.org";
  assert.throws(()=>nextDecision(s),/Unconfirmed/);
});

function clock(t:TestContext) { t.mock.timers.enable({apis:["Date"],now:Date.parse(cutoff)}); }

test("uses the prior reported core rate and the official month and clock, including the year boundary",()=>{
  assert.deepEqual(coreThreshold(anchor,quoteAt),{contract:"KXCPICOREYOY-26DEC-T2.9",label:"Core >2.9% (26DEC)"});
  assert.equal(anchor.nextRelease,"2027-01-13T13:30:00.000Z");
  const invalid = [body.replace("2.9","2.9%"),body.replace("NOVEMBER","OCTOBER"),
    body.replace("January 13","January 12"),body.replace("for December","for November"),body+body];
  for(const doc of invalid)assert.throws(()=>coreReference(release(doc),Buffer.from(doc)));
  assert.throws(()=>coreReference(release(),Buffer.from(body+" ")),/Changed/);
  assert.throws(()=>coreThreshold(anchor,anchor.nextRelease));
  assert.throws(()=>coreThreshold(anchor,"2026-12-10T13:29:59.000Z"));
});

test("one exact core contract with positive activity is required independent of higher volume elsewhere",t=>{
  clock(t);
  const signal = verifiedOdds(CORE_ODDS,receipt(cpi()),anchor);
  assert.deepEqual(signal.metrics.map(m=>m.value),[20,125]);
  assert.equal(signal.source.observedAt,quoteAt);
  assert.equal(signal.scores.daily,null);
  assert.equal(effectiveStatus(signal,"2026-12-14T02:00:00.437Z"),"stale");
  for (const change of [{volume_24h:0},{volume_24h:0.5},{probability:1.1},{probability:null},
    {outcome:"Core >3.0% (26DEC)"},{snapshot_at:releaseAt},{source:"foreign"}]) {
    const bad=cpi();Object.assign(bad.data[0],change);
    assert.throws(()=>verifiedOdds(CORE_ODDS,receipt(bad),anchor));
  }
  const twice=cpi();twice.data.push(twice.data[0]);
  assert.throws(()=>verifiedOdds(CORE_ODDS,receipt(twice),anchor));
  assert.throws(()=>verifiedOdds(CORE_ODDS,receipt(cpi()),{...anchor,threshold:NaN} as CoreAnchor));
  for(const change of [{attribution:""},{sha256:"0".repeat(64)},{url:ODDS_ENDPOINT[FED_ODDS]},
    {receivedAt:releaseAt},{serverDate:"Sun, 13 Dec 2026 03:01:00 GMT"}])
    assert.throws(()=>verifiedOdds(CORE_ODDS,{...receipt(cpi()),...change},anchor));
});

test("Fed comparison excludes the weekend and futures, and rejects differing bases, missing or repeated quotes and reconstructed history",t=>{
  clock(t);
  const run=(d:ReturnType<typeof fed>)=>verifiedOdds(FED_ODDS,receipt(d,true));
  assert.equal(lastOddsSession("2026-12-14T13:00:00.000Z"),"2026-12-11");
  assert.deepEqual(run(fed()).metrics.map(m=>m.value),[22,24]);
  const zero=fed();zero.series[0].probability=0;
  assert.equal(run(zero).metrics[0].value,0);
  for (const change of [{venue:"polymarket"},{venue:"futures"},{outcome:"HIKE-25"},{source:"exchange_archive"},
    {day:"2026-12-10"},{day:"2026-12-14"},{probability:-0.1}]) {
    const bad=fed();Object.assign(bad.series[1],change);
    assert.throws(()=>run(bad));
  }
  assert.throws(()=>run({...fed(),basis:"cumulative"}));
  assert.throws(()=>run({...fed(),basisNote:"KXFED"}));
  const input = fixture();
  const signal = run(fed());
  validateEventOdds(signal,{...input,signals:input.signals.slice(1)});
  const wrong=fixture();wrong.catalysts[0].at="2027-01-26";
  assert.equal(attachEventOdds(wrong,[{ id:FED_ODDS,value:signal }]).signals.at(-1)!.status,"unavailable");
  const missing=fixture();missing.signals=missing.signals.slice(0,1);
  assert.equal(attachEventOdds(missing,[{ id:FED_ODDS,value:signal }]).signals.at(-1)!.status,"unavailable");
});

function twoSided() {
  const source=fed();
  source.outcomes.push("CUT-25","HIKE-25","CUT-50","HIKE-50");
  for(const [i,day] of ["2026-12-10","2026-12-11"].entries()){
    for(const [outcome,probability] of Object.entries({"CUT-25":0.005,"HIKE-25":i?0.74:0.645,
        "HIKE-50":0.025,"CUT-50":0.005}))
      source.series.push({day,outcome,venue:"kalshi",source:"live",probability});
    source.series.push({day,outcome:"CUT-25",venue:"futures",source:"live",probability:0.8});
  }
  source.coverage.rows=source.series.length;
  return source;
}

test("matches two quarter-point contracts on the same completed dates without normalizing separate markets",t=>{
  clock(t);
  const row=verifiedOdds(FED_ODDS,receipt(twoSided(),true));
  assert.equal(row.eventOdds?.method,"pmp-fed-decision-v2");
  assert.deepEqual(row.metrics.map(m=>m.value),[22,24,0.5,0.5,64.5,74,-9.5]);
  const active=attachEventOdds(fixture(),[{id:FED_ODDS,value:row},{id:CORE_ODDS,value:verifiedOdds(CORE_ODDS,receipt(cpi()),anchor)}]);
  validateSnapshot(active);
  assert.deepEqual(row.scores,{daily:null,weekly:null,monthly:null});
  for(const fund of ["QQQ","DIA","IWM","TLT"] as const){
    const get=(at?:string)=>directionalPanel(active,fund,at).find(r=>r.id==="events");
    assert.equal(get()?.kind,"observed");
    assert.equal(get()?.score,-1);
    assert.equal(get("2026-12-14T14:30:00.000Z")?.score,-1);
    assert.equal(get("2026-12-15T14:30:00.000Z")?.score,null);
  }
  assert.equal(directionalPanel(active,"SPY").find(r=>r.id==="events")?.rule,"core-cpi-acceleration");
  assert.equal(directionalPanel(active,"MARKET").find(r=>r.id==="events")?.score,null);
  const changed=structuredClone(row);
  changed.metrics[4].value=30;
  assert.throws(()=>validateEventOdds(changed,active));
  assert.throws(()=>validateEventOdds({...row,eventOdds:{...row.eventOdds!,method:"pmp-fed-decision-v2",hike:NaN} as typeof row.eventOdds},active));
});

test("a missing price cannot become zero and a duplicated, revised or invalid price fails",t=>{
  clock(t);
  const page=twoSided();
  const match=page.series.find(r=>r.day==="2026-12-11" && r.venue==="kalshi" && r.outcome==="CUT-25")!;
  const run=()=>verifiedOdds(FED_ODDS,receipt(page,true));
  match.probability=0;
  assert.equal(run().eventOdds?.method,"pmp-fed-decision-v2");
  match.source="reconstructed";assert.throws(run);
  match.source="live";match.probability=1.001;assert.throws(run);
  match.probability=0.1;page.series.push(match);page.coverage.rows++;assert.throws(run);
  page.series=page.series.filter(r=>r!==match);page.coverage.rows=page.series.length;
  assert.equal(run().eventOdds?.method,"pmp-fed-decision-v1");
  const partial=attachEventOdds(fixture(),[{id:FED_ODDS,value:run()}]);
  assert.equal(directionalPanel(partial,"QQQ").find(r=>r.id==="events")?.score,null);
});

test("an earlier hold-only archive replays from an original containing both sides without retrofitting the spread",async t=>{
  clock(t);
  const root=await mkdtemp(join(tmpdir(),"tdc-old-fed-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const doc=receipt(twoSided(),true);
  const source={observedAt:"2026-12-11",retrievedAt:cutoff,sha256:sha(JSON.stringify(doc))};
  await durableJSON(join(root,".consensus/private-event-odds-v1",source.sha256+".json"),doc,true);
  const prior=oddsSignal({method:"pmp-fed-decision-v1",previous:0.22,previousDay:"2026-12-10",
    kalshi:0.24,meeting:"2027-01-27"},source);
  const old=attachEventOdds(fixture(),[{id:FED_ODDS,value:prior}]);
  await verifyOddsOriginals(root,old);
  assert.equal(directionalPanel(old,"DIA").find(r=>r.id==="events")?.score,null);
  const revised=verifiedOdds(FED_ODDS,doc);
  await verifyOddsOriginals(root,attachEventOdds(fixture(),[{id:FED_ODDS,value:revised}]));
  if(revised.eventOdds?.method!=="pmp-fed-decision-v2")throw Error("Expected two sides");
  const mismatch=oddsSignal({...revised.eventOdds,hike:0.2},source);
  await assert.rejects(verifyOddsOriginals(root,attachEventOdds(fixture(),[{id:FED_ODDS,value:mismatch}])));
});

test("both observations are nonvoting, fail closed at expiry and bind price, scope, attribution, release and calendar",t=>{
  clock(t);
  const active=attachEventOdds(fixture(),[
    {id:CORE_ODDS,value:verifiedOdds(CORE_ODDS,receipt(cpi()),anchor)},
    {id:FED_ODDS,value:verifiedOdds(FED_ODDS,receipt(fed(),true))}]);
  assert.equal(active.signals.filter(x=>x.eventOdds).length,2);
  assert.deepEqual(active.collectionErrors,[]);
  assert.equal(active.signals.some(x=>x.id==="prediction-markets"),false);
  validateSnapshot(active);
  const unchanged=structuredClone(active);
  unchanged.signals.at(-1)!.source.sha256=sha("another fetch");
  const neutral=unchanged.signals.at(-2)!.eventOdds!;
  assert.equal(neutral.method,"pmp-core-price-v1");
  neutral.anchor.source.retrievedAt="2026-12-11T13:30:00.000Z";
  neutral.anchor.source.sha256=sha("header change");
  assert.equal(observationDigest(active),observationDigest(unchanged));
  const f=active.signals.at(-1)!;
  assert.equal(effectiveStatus(f,"2026-12-15T04:59:59.000Z"),"available");
  assert.equal(effectiveStatus(f,"2026-12-15T05:00:00.000Z"),"stale");
  for (const change of [{scores:{daily:1,weekly:null,monthly:null}},{instruments:["SPY"]},{summary:"unverified"},
    {staleAfterDays:20},{id:"unreviewed"},{eventOdds:undefined},{metrics:[]}]){
    const altered=structuredClone(active);Object.assign(altered.signals.at(-1)!,change);
    assert.throws(()=>validateSnapshot(altered));
  }
  const later=attachEventOdds({...active,cutoff:"2026-12-16T14:30:00.000Z"});
  assert.equal(later.signals.filter(x=>x.eventOdds).length,0);
  for(const url of Object.values(ODDS_CITATIONS))validateSourceCitation(url);
  assert.throws(()=>validateSourceCitation(ODDS_ENDPOINT[CORE_ODDS]));
});

test("publication rechecks the owner-only source and BLS bytes offline and isolates a failed feed",async t=>{
  clock(t);
  const root=await mkdtemp(join(tmpdir(),"tdc-event-odds-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const source=release();
  const filename=join(root,".editorial/release-review",source.id+"-"+source.sha256+".json");
  await durableJSON(filename,{schema:1,source,candidate,base64:Buffer.from(body).toString("base64")},true);
  let attempts=0;
  const mock:typeof fetch=async(url,init)=>{
    const isFed=String(url)===ODDS_ENDPOINT[FED_ODDS],doc=receipt(isFed ? fed() : cpi(),isFed);
    assert.equal(String(url),doc.url);
    assert.equal(init?.redirect,"error");
    assert.equal(init?.credentials,"omit");
    assert.match(new Headers(init?.headers).get("user-agent")!,/thedailyconsensus\.com/);
    attempts++;
    return new Response(doc.raw,{headers:{"content-type":"application/json",date:doc.serverDate,"x-attribution":doc.attribution}});
  };
  const fresh=await captureEventOdds(root,[source],null,mock);
  const active=attachEventOdds(fixture(),fresh);
  assert.equal(attempts,2);
  assert.equal(active.signals.filter(x=>x.eventOdds).length,2);
  await verifyOddsOriginals(root,active);
  const mixed=await captureEventOdds(root,[],active,(u,i)=>String(u)===ODDS_ENDPOINT[FED_ODDS] ?
    Promise.resolve(new Response(null,{status:503})):mock(u,i));
  const impaired=attachEventOdds(fixture(),mixed);
  assert.equal(impaired.signals.at(-1)!.failureKind,"transport");
  assert.equal(impaired.signals.at(-2)!.status,"available");
  // Once the story rolls off the editorial packet and an outage has
  // removed the previous quote, recover only the prior reviewed anchor.
  const gap=attachEventOdds({...active,id:"2026-12-13T03-00-01-000Z",issuedAt:"2026-12-13T03:00:01.000Z"},[]);
  const index=[active,gap].map(s=>({id:s.id,issuedAt:s.issuedAt,engineVersion:s.engineVersion,sha256:digest(s)}));
  const path=join(root,"public/consensus/",active.id+".json");
  await durableJSON(path,active,false);
  await durableJSON(join(root,"public/consensus/index.json"),index,false);
  t.mock.timers.tick(2000);
  const retry={...gap,cutoff:new Date().toISOString(),issuedAt:new Date().toISOString()};
  const recovered=attachEventOdds(retry,await captureEventOdds(root,[],gap,mock));
  assert.equal(recovered.signals.at(-2)!.status,"available");
  await writeFile(path,"{}");
  const damaged=attachEventOdds(retry,await captureEventOdds(root,[],gap,mock));
  assert.equal(damaged.signals.at(-2)!.status,"unavailable");
  assert.equal(damaged.signals.at(-1)!.status,"available");
  const altered=structuredClone(active);altered.issuedAt="2026-12-14T10:00:00.000Z";
  await assert.rejects(verifyOddsOriginals(root,altered),/expired/);
  const original=join(root,".consensus/private-event-odds-v1",active.signals.at(-1)!.source.sha256+".json");
  assert.equal((await stat(original)).mode&0o777,0o600);
  const saved=await readFile(original,"utf8");
  await writeFile(original,"{}");
  await seedReleaseBook(root);
  await assert.rejects(publishSnapshot(root,active),/original|attribution/);
  await writeFile(original,saved);
  await writeFile(filename,"{}");
  await assert.rejects(verifyOddsOriginals(root,active),/release original/);
  assert.equal(attempts,6);
});

test("SPY only enrolls fresh, post-registration, witnessed odds and sees one eligible native label",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-13T08:00:00.000Z")});
  const root=await mkdtemp(join(tmpdir(),"tdc-inflation-test-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const source=release();
  const filename=join(root,".editorial/release-review",source.id+"-"+source.sha256+".json");
  await durableJSON(filename,{schema:1,source,candidate,base64:Buffer.from(body).toString("base64")},true);
  assert.equal(publisherSecondaryStudies.find(e=>e.name==="inflation-odds")?.study,inflationOddsStudy);
  const {registeredAt}=await inflationOddsStudy.register(root);
  const target="2026-12-14", issuedAt=target+"T13:00:00.000Z";
  const edition=issuedAt.replace(/[:.]/g,"-"), timestamp=target+"T12:20:00.000Z";
  const data=cpi(); data.updated_at=timestamp;
  for(const row of data.data) row.snapshot_at=timestamp;
  t.mock.timers.setTime(Date.parse(issuedAt));
  const fresh=await captureEventOdds(root,[source],null,async url=>{
    if (String(url)!==ODDS_ENDPOINT[CORE_ODDS]) return new Response(null,{status:503});
    return new Response(JSON.stringify(data),{headers:{"content-type":"application/json",
      date:new Date(issuedAt).toUTCString(),"x-attribution":receipt(data).attribution}});
  });
  const snap=attachEventOdds({...fixture(),id:edition,issuedAt,cutoff:issuedAt},fresh);
  validateSnapshot(snap);
  const feature=await inflationOddsInput(root,snap,target,registeredAt);
  assert.equal(feature.reason,null);
  assert.equal(feature.control,2.9);
  assert.equal(feature.candidate,30);
  const contrast=directionalPanel(snap,"SPY").find(r=>r.id==="events")!;
  assert.deepEqual([contrast.rule,contrast.score,contrast.sources[0].id],["core-cpi-acceleration",1,CORE_ODDS]);
  assert.equal(directionalPanel(snap,"QQQ").find(r=>r.id==="events")!.score,null);
  assert.equal(directionalPanel(snap,"SPY","2026-12-15T14:30:00.000Z").find(r=>r.id==="events")!.score,null);
  assert.equal(snap.signals.at(-2)!.scores.daily,null);
  assert.equal((await inflationOddsInput(root,snap,target,timestamp)).reason,"clock");
  assert.equal((await inflationOddsInput(root,snap,"2026-12-15",registeredAt)).reason,"clock");
  assert.equal((await inflationOddsInput(root,snap,"2026-12-24",registeredAt)).reason,"calendar");
  assert.equal((await inflationOddsInput(root,snap,"2027-01-13",registeredAt)).reason,"release");
  const changed=structuredClone(snap);
  changed.signals.at(-2)!.source.sha256=sha("foreign receipt");
  await assert.rejects(inflationOddsInput(root,changed,target,registeredAt),/original/);
  const dir=join(root,"public/consensus"), issues=[{id:edition,issuedAt,engineVersion:snap.engineVersion,sha256:digest(snap)}];
  await durableJSON(join(dir,edition+".json"),snap,false);
  await durableJSON(join(dir,"index.json"),issues,false);
  await durableJSON(join(dir,"outcomes.json"),[],false);
  t.mock.timers.setTime(Date.parse(target+"T13:02:00.000Z"));
  await assert.rejects(inflationOddsStudy.enroll(root,target,edition),/receipt|witness/i);
  await recordPreopenReceipt(root,target,edition,await readFile(join(dir,edition+".json")),await readFile(join(dir,"index.json")),target+"T13:01:00.000Z");
  assert.equal((await inflationOddsStudy.enroll(root,target,edition)).enrolled,1);
  const stored=JSON.parse(await readFile(join(root,dirname(inflationOddsStudy.registrationPath),"SPY/events",edition+".json"),"utf8")).value;
  assert.deepEqual([stored.control,stored.candidate,stored.phase,stored.sourceReleasedAt],[2.9,30,"train",timestamp]);
  t.mock.timers.setTime(Date.parse(target+"T22:00:00.000Z"));
  const tx="11111111-2222-4333-8444-555555555555", us=exchangeSession(target)!;
  await durableJSON(join(root,".consensus/evaluation-transaction.json"),{schemaVersion:1,id:tx,synthetic:true},true);
  let reads=0;
  const row={snapshotId:edition,instrument:"SPY" as const,horizon:"daily" as const,issuedAt,entryAt:us.openAt,exitAt:us.closeAt,
    source:FIRST_RATE_SOURCE,adjustment:OUTCOME_PRICE_BASIS,calendarVersion:exchangeCalendarVersion(target,target),
    direction:()=>{reads++;return 1 as const;}};
  await inflationOddsStudy.stage(root,tx,[{...row,source:"guest"},{...row,instrument:"DIA"},{...row,horizon:"weekly"}],issues,[]);
  await inflationOddsStudy.stage(root,tx,[row],[...issues,{id:"later",issuedAt:target+"T13:40:00.000Z"}],[]);
  assert.equal(reads,0);
  await inflationOddsStudy.stage(root,tx,[row],issues,[]);
  await inflationOddsStudy.stage(root,tx,[row],issues,[]);
  assert.equal(reads,1);
});
