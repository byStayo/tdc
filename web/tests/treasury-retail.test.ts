import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { directionalPanel } from "../lib/consensus/directional-panel.ts";
import { packTreasuryCatalogue as pack, type AuctionNative } from "../lib/consensus/auction-dispersion-source.ts";
import { replaceRetailAuction,validateRetailAuction } from "../lib/consensus/treasury-retail.ts";
import { collectRetailSource,loadRetailSource,replayRetailSource,verifyRetailSource } from "../lib/consensus/treasury-retail-source.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const hash=(text:string)=>createHash("sha256").update(text).digest("hex");
const now="2026-12-12T22:00:00.000Z";
const disclosure=(text:string)=>({text,retrievedAt:now,sha256:hash(text)});
const original=(filename:string,text:string,day:string):AuctionNative=>({
  url:"https://www.treasurydirect.gov/xml/"+filename,...disclosure(text),
  lastModified:new Date(day+"T19:33:00.000Z").toUTCString()
});
const encode=(k:string,v:string|number)=>"<"+k+">"+v+"</"+k+">";
function build() {
  const rows:Record<string,string>[]=[], offers:AuctionNative[]=[], originals:AuctionNative[]=[];
  for (const m of ["03","06","09","12"]) for (const tenor of [30,10]) {
    const type=tenor===30?"Bond":"Note";
    const cusip="9120"+m+tenor+"A", month="2026-"+m;
    const day=month+(tenor===30?"-10":"-09");
    const announce=month+"-03",issue=month+"-15";
    const mature=(2026+tenor)+"-"+String(+m-1).padStart(2,"0")+"-15";
    const term=(tenor-1)+"-Year 11-Month",security=term+" "+type;
    const release="R_"+day.replaceAll("-","")+"_"+tenor+".xml";
    const offer="A_"+announce.replaceAll("-","")+"_"+tenor+".xml";
    const r=m==="12" ? (tenor===30?4000000:12000000) : (tenor===30?8000000:9000000);
    const amount=10000000000, non=30000000, soma=10000000;
    const d=(day:string)=>day+"T00:00:00";
    rows.push({
      cusip,type,securityType:type,securityTerm:term,securityDescription:security,originalSecurityTerm:tenor+"-Year",
      reopening:"Yes",inflationProtected:"No",floatingRate:"No",originalIssueDate:d((2026)+"-"+String(+m-1).padStart(2,"0")+"-15"),
      announcementDate:d(announce),competitiveAuctionCloseDate:d(day),competitiveAuctionCloseTime:"01:00 PM",
      issueDate:d(issue),maturityDate:d(mature),treasuryAuctionResultsXmlFileName:release,
      treasuryOfferingAnnouncementXmlFileName:offer,offeringAmount:String(amount),
      highYield:"4.975",medianYield:"4.905",bidToCoverRatio:"2.73",treasuryRetailBidsAccepted:"Yes",
      treasuryRetailInsideOfOfferingAmount:"Yes",fimaNoncompetitiveInsideOfOfferingAmount:"Yes",somaInsideOfOfferingAmount:"No",
      retailNoncompetitiveParAwarded:String(r),subtotalCompetitiveParAwardedInsideOfOfferingAmount:String(amount-non),
      subtotalNoncompetitiveParAwardedInsideOfOfferingAmount:String(non),somaNoncompetitiveParAwarded:String(soma),
      grandTotalParAwarded:String(amount+soma),fimaNoncompetitiveParAwarded:"0",
      primaryDealersCompetitiveParAwarded:"30000000",directBiddersCompetitiveParAwarded:"60000000",
      indirectBiddersCompetitiveParAwarded:String(amount-non-90000000),
    });
    const identity=encode("CUSIP",cusip)+encode("IssueDate",issue)+encode("MaturityDate",mature)+
      encode("AnnouncementDate",announce)+encode("CompetitiveAuctionCloseDate",day)+encode("SecurityType",type)+
      encode("Reopening","Y")+encode("FloatingRate","N")+encode("InflationProtected","N")+encode("TreasuryRetailBidsAccepted","Y");
    offers.push(original(offer,"<Data>"+encode("TreasuryOfferingAnnouncement",identity+encode("OfferingAmount",amount))+"</Data>",announce));
    const details=encode("Technique","Auction")+encode("SecurityDescription",security)+
      encode("TreasuryAuctionResultsPressReleaseFileName",release.replace(".xml",".pdf"))+
      encode("CompetitiveAuctionCloseTime","01:00 PM ET")+encode("Yields",
        encode("HighYield","4.975")+encode("MedianYield","4.905")+encode("LowYield","4.000"))+
      encode("AuctionResultsBreakdown",encode("BidToCoverRatio","2.73"))+encode("TreasuryRetailInsideOfOfferingAmount","Y")+
      encode("FIMANoncompetitiveInsideOfOfferingAmount","Y")+encode("SOMAInsideOfOfferingAmount","N")+
      encode("RetailNoncompetitiveParAwarded",r)+encode("SubtotalCompetitiveParAwardedInsideOfOfferingAmount",amount-non)+
      encode("SubtotalNoncompetitiveParAwardedInsideOfOfferingAmount",non)+encode("SOMANoncompetitiveParAwarded",soma)+
      encode("GrandTotalParAwarded",amount+soma)+encode("FIMANoncompetitiveParAwarded",0)+
      encode("TotalParAwardedOutsideOfOfferingAmount",soma)+encode("TotalParAwardedInsideOfOfferingAmount",amount)+
      encode("PrimaryDealersNoncompetitiveParAwarded",0)+encode("IndirectBiddersNoncompetitiveParAwarded",non-r)+
      encode("DirectBiddersNoncompetitiveParAwarded",0);
    originals.push(original(release,"<Data>"+encode("TreasuryAuctionResults",identity+details)+"</Data>",day));
  }
  const catalogue=(records:Record<string,string>[])=>disclosure(JSON.stringify([...records,
    ...Array.from({length:250-records.length},()=>({type:"Bill"}))]));
  const raw={schema:"treasury-retail-primary-v1" as const,announced:pack(catalogue(rows.slice(-2))),
    awarded:pack(catalogue(rows)),offers,originals};
  return {raw,rows,catalogue};
}

test("compare matched issuance stages, exclude SOMA and keep the result private to a TLT research reading",()=>{
  const {signal}=replayRetailSource(build().raw,now);
  assert.deepEqual(signal.metrics.slice(0,4).map(m=>m.value),[4,8,12,9]);
  assert.equal(signal.source.observedAt,"2026-12-10");
  assert.equal(signal.source.releasedAt,null);
  assert.equal(signal.source.retrievedAt,now);
  assert.deepEqual(signal.scores,{daily:null,weekly:null,monthly:null});
  assert.deepEqual(signal.directionalInstruments,[]);
  const original:Snapshot=JSON.parse(readFileSync(new URL("../public/consensus/2026-12-13T00-14-03-125Z.json",import.meta.url),"utf8"));
  const updated=replaceRetailAuction(original,signal);
  for (const ticker of ["SPY","QQQ","IWM","DIA","MARKET"] as const)
    assert.deepEqual(directionalPanel(updated,ticker),directionalPanel(original,ticker));
  const retail=directionalPanel(updated,"TLT").find(r=>r.id==="retail")!;
  assert.equal(retail.kind,"observed");
  assert.match(retail.reason,/-7 bp/);
  assert.equal(retail.score,-1);
  assert.equal(directionalPanel(updated,"TLT","2027-02-01T14:30:00.000Z").find(r=>r.id==="retail")!.score,null);
  assert.deepEqual(replaceRetailAuction(updated,null),original);
  assert.throws(()=>validateRetailAuction([signal,signal],now));
  assert.throws(()=>validateRetailAuction([{...signal,source:{...signal.source,
    retrievedAt:"2026-12-10T17:59:59.999Z"}}],now),/late or stale/);
  for(const altered of [{...signal,summary:"other"},{...signal,scores:{...signal.scores,daily:1}},
    {...signal,metrics:signal.metrics.slice(0,4)},{...signal,series:signal.series.slice().reverse()}])
    assert.throws(()=>validateRetailAuction([altered],now));
});

test("the original result, offering, totals, clock, nominal issue class and both catalogues are required",()=>{
  for (const mutate of [
    (r:ReturnType<typeof build>["raw"])=>r.offers.pop(),
    (r:ReturnType<typeof build>["raw"])=>r.originals.reverse(),
    (r:ReturnType<typeof build>["raw"])=>{r.offers[1].sha256="a".repeat(64);},
    (r:ReturnType<typeof build>["raw"])=>{r.originals[2].retrievedAt="2026-12-13T00:01:00.000Z";},
    (r:ReturnType<typeof build>["raw"])=>{r.originals[3].lastModified=null;},
  ]) {
    const {raw}=build();mutate(raw);
    assert.throws(()=>replayRetailSource(raw,now));
  }
  for(const [field,value] of [
    ["CUSIP","other"],["RetailNoncompetitiveParAwarded","1000"],["GrandTotalParAwarded","0"],
    ["FIMANoncompetitiveParAwarded","100"],["TotalParAwardedOutsideOfOfferingAmount","0"],
    ["IndirectBiddersNoncompetitiveParAwarded","30000000"],["TreasuryRetailInsideOfOfferingAmount","N"],
    ["SOMAInsideOfOfferingAmount","Y"],["SOMANoncompetitiveParAwarded","0"],["BidToCoverRatio","2.74"]
  ]) {
    const {raw}=build(),doc=raw.originals[0];
    doc.text=doc.text.replace(new RegExp("<"+field+">[^<]+</"+field+">"),encode(field,value));
    doc.sha256=hash(doc.text);
    assert.throws(()=>replayRetailSource(raw,now),field);
  }
  for(const change of [{securityTerm:"30-Year"},{reopening:"No"},{inflationProtected:"Yes"},
    {retailNoncompetitiveParAwarded:"10"},{grandTotalParAwarded:"10000000000"},
    {treasuryRetailBidsAccepted:"No"},{competitiveAuctionCloseDate:"2026-11-10T00:00:00"}]) {
    const {raw,rows,catalogue}=build();
    Object.assign(rows[6],change);
    raw.announced=pack(catalogue(rows));
    assert.throws(()=>replayRetailSource(raw,now));
  }
  assert.throws(()=>replayRetailSource(build().raw,"2027-02-10T20:00:00.000Z"));
});

test("the rolling catalogue must match prior quarters, including a partial boundary pair",()=>{
  const {raw,rows,catalogue}=build();
  const reference=replayRetailSource(raw,now).signal;
  raw.announced=pack(catalogue(rows.slice(3)));
  assert.deepEqual(replayRetailSource(raw,now).signal.metrics,reference.metrics);
  raw.announced=pack(catalogue(rows.filter((_,i)=>i!==4)));
  assert.throws(()=>replayRetailSource(raw,now),/differ/);
  rows[3].retailNoncompetitiveParAwarded="11000000";
  raw.announced=pack(catalogue(rows.slice(3)));
  assert.throws(()=>replayRetailSource(raw,now),/differ/);
});

test("new Treasury comparison replays offline and refuses a changed announcement or a missing original",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(now)});
  const root=await mkdtemp(join(tmpdir(),"retail-tests-"));
  try {
    const {raw,rows,catalogue}=build(),calendar=catalogue(rows.slice(-2));
    let requests=0;
    const signal=await collectRetailSource(root,calendar,async()=>catalogue(rows),async url=>{
      requests++;
      return [...raw.offers,...raw.originals].find(row=>row.url===url)!;
    });
    assert.equal(requests,16);
    const deny=async():Promise<never>=>{throw Error("Unexpected fetch");};
    assert.deepEqual(await collectRetailSource(root,calendar,deny,deny),signal);
    await verifyRetailSource(root,[signal],now);
    assert.equal(await loadRetailSource(root,"2026-12-12T21:59:59.000Z"),null);
    await assert.rejects(verifyRetailSource(root,[{...signal,summary:"changed"}],now));
    rows[7].retailNoncompetitiveParAwarded="11000000";
    await assert.rejects(collectRetailSource(root,catalogue(rows.slice(-2)),deny,deny),/differ/);
    await rm(join(root,".consensus/private-treasury-retail/2026-12.json"));
    await assert.rejects(verifyRetailSource(root,[signal],now));
  } finally { await rm(root,{recursive:true,force:true}); }
});
