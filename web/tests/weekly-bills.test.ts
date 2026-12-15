import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { billReview,renderBillReview } from "../lib/consensus/private-bill-study.ts";
import { durableJSON } from "../lib/publication-storage.ts";
import { packTreasuryCatalogue,unpackTreasuryCatalogue,type AuctionNative } from "../lib/consensus/auction-dispersion-source.ts";
import { billShares,collectBillShares,replayBillShares } from "../lib/consensus/weekly-bill-source.ts";

const now = "2026-12-14T20:03:00.000Z";
const hash = (s:string) => createHash("sha256").update(s).digest("hex");
const dates = ["2026-11-16","2026-11-23","2026-11-30","2026-12-07","2026-12-14"];
const midnight = (d:string,days=0) => new Date(Date.parse(d)+days*86400000).toISOString().slice(0,19);
const pack = (rows:Record<string,string>[]) => {
  const text = JSON.stringify([...rows,{type:"CMB",securityType:"Bill",cashManagementBill:"Yes",securityTerm:"10-Day"},
    ...Array.from({length:249-rows.length},()=>({type:"Note"}))]);
  return packTreasuryCatalogue({text,sha256:hash(text),retrievedAt:now});
};
function make() {
  const originals:AuctionNative[] = [], rows:Record<string,string>[] = [];
  for (const [j,day] of dates.entries()) {
    const file = "R_"+day.replaceAll("-","")+"_1.xml";
    const info = {
      Technique:"Auction",SecurityTermDay:"91",SecurityType:"Bill",SecurityDescription:"13-Week Bill",
      CompetitiveAuctionCloseDate:day,CompetitiveAuctionCloseTime:"11:30 AM ET",CUSIP:"00000BIL"+j,
      Reopening:"Y",CashManagementBill:"N",IssueDate:midnight(day,3).slice(0,10),MaturityDate:midnight(day,94).slice(0,10),
      AnnouncementDate:midnight(day,-4).slice(0,10),TreasuryAuctionResultsPressReleaseFileName:file.replace(".xml",".pdf"),
      TreasuryRetailBidsAccepted:"Y",TreasuryRetailInsideOfOfferingAmount:"Y",FIMANoncompetitiveInsideOfOfferingAmount:"Y",
      SOMAInsideOfOfferingAmount:"N",PrimaryDealersInsideOfOfferingAmount:"Y",DirectParticipantsInsideOfOfferingAmount:"Y",
      IndirectParticipantsInsideOfOfferingAmount:"Y",OfferingAmount:"1000000000",
      PrimaryDealersCompetitiveParAwarded:"400000000",IndirectBiddersCompetitiveParAwarded:"300000000",
      DirectBiddersCompetitiveParAwarded:"200000000",SubtotalCompetitiveParAwardedInsideOfOfferingAmount:"900000000",
      PrimaryDealersNoncompetitiveParAwarded:"0",IndirectBiddersNoncompetitiveParAwarded:j===4?"30000000":"40000000",
      DirectBiddersNoncompetitiveParAwarded:"0",FIMANoncompetitiveParAwarded:"50000000",
      RetailNoncompetitiveParAwarded:j===4?"20000000":"10000000", SOMANoncompetitiveParAwarded:"70000000",
      SubtotalNoncompetitiveParAwardedInsideOfOfferingAmount:"100000000",TotalParAwardedInsideOfOfferingAmount:"1000000000",
      SubtotalNoncompetitiveParAwardedOutsideOfOfferingAmount:"70000000",SubtotalCompetitiveParAwardedOutsideOfOfferingAmount:"0",
      TotalParAwardedOutsideOfOfferingAmount:"70000000",GrandTotalParAwarded:"1070000000"
    };
    const text = "<Data><TreasuryAuctionResults>"+ Object.entries(info).map(([k,v])=>"<"+k+">"+v+"</"+k+">").join("") +
      "</TreasuryAuctionResults></Data>";
    originals.push({text,sha256:hash(text),url:"https://www.treasurydirect.gov/xml/"+file,
      retrievedAt:now,lastModified:new Date(day+"T16:33:00Z").toUTCString()});
    const r:Record<string,string> = {type:"Bill",securityTerm:"13-Week",securityTermWeek:"13",
      treasuryAuctionResultsXmlFileName:file,updatedTimestamp:day+"T11:33:26"};
    for (const [k,v] of Object.entries(info)) {
      const field = k.replace(/^SOMA/,"Soma").replace(/^FIMA/,"Fima").replace(/^CUSIP/,"Cusip").replace(/^./,s=>s.toLowerCase());
      r[field] = v==="Y"?"Yes":v==="N"?"No":k.endsWith("Date")?midnight(v):v.replace(/ ET$/,"");
    }
    rows.push(r);
  }
  const doc = {version:"ordinary-weekly-bills-1" as const, announced:pack(rows),awarded:pack(rows),originals};
  return {doc,rows};
}
test("current reporting counts FIMA and retail within the subtotal, excluding SOMA and CMB", () => {
  const {doc} = make();
  const result = replayBillShares(doc,now);
  assert.equal(result.date,"2026-12-14");
  assert.equal(result.readings[0].percent,2);
  assert.ok(Math.abs(result.participation-Math.log(2)) < 1e-12);
  assert.ok(Math.abs(result.readings[0].priorGeometricMean-1)<1e-12);
  assert.equal(result.supply,0);
});
test("announced and awarded catalogues must agree on all five sales, including amendments", () => {
  const {doc,rows} = make();
  for (const bad of [rows.slice(0,4),rows.slice(1),[...rows,rows[2]],rows.map((r,i)=>i===2?{...r,cusip:"ALTALTALT"}:r)]) {
    assert.throws(()=>replayBillShares({...doc,announced:pack(bad)},now));
  }
  const late = rows.map(r=>({...r,updatedTimestamp:"2026-12-16T12:00:00"}));
  assert.throws(()=>replayBillShares({...doc,announced:pack(late),awarded:pack(late)},now));
  assert.throws(()=>replayBillShares(doc,"2026-12-14T20:02:59.999Z"));
  assert.throws(()=>replayBillShares(doc,"2026-12-22T12:00:00.000Z"));
});
test("changed release identity, timing, repeated XML or one wrong category invalidates the entire reading", () => {
  const {doc} = make();
  const original=doc.originals[1];
  for (const text of [original.text.replace("300000000","300000100"), original.text.replace("00000BIL1","00000BIL0"),
    original.text.replace("11:30 AM","11:31 AM"), original.text.replace("<CUSIP>","<CUSIP>a</CUSIP><CUSIP>"),
    original.text.replace("Bill</SecurityType>","Note</SecurityType>"), "<!--x-->"+original.text]) {
    const altered=structuredClone(doc);
    altered.originals[1] = {...original,text,sha256:hash(text)};
    assert.throws(()=>replayBillShares(altered,now));
  }
  for (const field of [{sha256:"1".repeat(64)},{url:doc.originals[2].url},{lastModified:null},
    {lastModified:"Mon, 14 Dec 2026 21:00:00 GMT"},{retrievedAt:"2026-12-14T20:03:00.001Z"}]) {
    const changed=structuredClone(doc);
    changed.originals[1]={...original,...field};
    assert.throws(()=>replayBillShares(changed,now));
  }
});
test("a matching subtotal cannot hide double-counted retail or a missing party", () => {
  const {doc,rows} = make();
  rows[0].retailNoncompetitiveParAwarded="11000000";
  const first = doc.originals[0];
  first.text=first.text.replace(">10000000</Retail",">11000000</Retail");
  first.sha256=hash(first.text);
  assert.throws(()=>replayBillShares({...doc,announced:pack(rows),awarded:pack(rows)},now),/par totals/);
});
test("owner replay respects original capture, expiry and exact filename",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-bills-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir = join(root,".consensus/private-research/weekly-bill-shares");
  assert.equal(await billShares(root,now),null);
  await durableJSON(join(dir,"2026-12-14.json"),make().doc,true);
  assert.equal((await billShares(root,now))?.date,"2026-12-14");
  assert.equal(await billShares(root,"2026-12-14T20:02:00.000Z"),null);
  assert.equal(await billShares(root,"2026-12-20T00:00:00.000Z"),null);
  await durableJSON(join(dir,"2026-12-15.json"),make().doc,true);
  await assert.rejects(billShares(root,"2026-12-15T13:00:00.000Z"),/wrong receipt date/);
});

test("new sales use five originals, repeat visits use the verified local record and reject changed evidence",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-bill-repeat-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.timers.enable({apis:["Date"],now:Date.parse(now)});
  const {doc,rows}=make();
  const disclose=(packed:typeof doc.announced)=>({text:unpackTreasuryCatalogue(packed,now),
    sha256:packed.sha256,retrievedAt:now});
  const calendar=disclose(doc.announced);
  let deliveries=0;
  const one=await collectBillShares(root,calendar,async()=>disclose(doc.awarded),async url=>{
    const raw=doc.originals.find(r=>r.url===url)!;
    deliveries++;
    return new Response(raw.text,{headers:{"last-modified":raw.lastModified!}});
  });
  assert.equal(deliveries,5);
  const forbid=async()=>{throw Error("unexpected additional request");};
  assert.deepEqual(await collectBillShares(root,calendar,forbid,forbid),one);
  rows[2].retailNoncompetitiveParAwarded="15000000";
  await assert.rejects(collectBillShares(root,disclose(pack(rows)),forbid,forbid),/changed catalogue/);
  assert.deepEqual(await billShares(root,now),one);
});

test("the owner view can distinguish a source problem from a changed model replay",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-bill-board-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,".consensus/private-research");
  assert.equal(renderBillReview(await billReview(root,now)),"");
  const file=join(dir,"weekly-bill-shares/2026-12-14.json");
  await durableJSON(file,make().doc);
  const render=async()=>renderBillReview(await billReview(root,now));
  assert.match(await render(),/2\.000%/);
  await durableJSON(join(dir,"retail-bills-v1/result.json"),{promotion:true,results:["invalid data"]});
  const html=await render();
  assert.match(html,/Check the sealed features/);
  assert.match(html,/2\.000%/);
  assert.doesNotMatch(html,/invalid data/);
  await durableJSON(file,{originals:[]});
  assert.match(await render(),/Check the latest bill receipts/);
  assert.doesNotMatch(await render(),/2\.000%/);
});
