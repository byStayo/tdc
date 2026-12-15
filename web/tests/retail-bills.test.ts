import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import test from "node:test";
import { extendedResearchSession } from "../lib/consensus/extended-research-calendar.ts";
import { newYorkTimestamp } from "../lib/consensus/time.ts";
import { billTestInputs } from "../scripts/research-retail-bills.ts";
import { weeklyChange } from "../lib/consensus/weekly-bill-change.ts";
import { full, verifyWeeklySale } from "../scripts/treasury-bill-window.ts";
import { weeklySales, type Fiscal } from "../scripts/treasury-bill-sources.ts";

const row:Fiscal = {
  record_date:"2026-02-05", issue_date:"2026-02-05", maturity_date:"2026-05-07", auction_date:"2026-02-02",
  cusip:"SYNTHETIC", security_type:"Bill", security_term:"13-Week", original_security_term:"26-Week",
  closing_time_comp:"11:30 AM", cash_management_bill_cmb:"No", offering_amt:"1000000000",
  primary_dealer_accepted:"200000000", direct_bidder_accepted:"100000000", indirect_bidder_accepted:"600000000",
  comp_accepted:"900000000", noncomp_accepted:"90000000", fima_noncomp_accepted:"10000000", treas_retail_accepted:"20000000",
  treas_retail_tenders_accepted:"Yes", noncomp_tenders_accepted:"Yes", soma_accepted:"85000000",
  soma_included:"No", total_accepted:"1085000000", xml_filenm_comp_results:"R_20260202_1.xml",
};
const tags = (pairs:Record<string,string>) => Object.entries(pairs).map(([k,v]) => "<"+k+">"+v+"</"+k+">").join("\r\n");

function xml(channel = "TreasuryRetail") {
  const offer = { CUSIP:row.cusip, AuctionDate:row.auction_date, IssueDate:row.issue_date, MaturityDate:row.maturity_date,
    SecurityType:"BILL", SecurityTermWeekYear:"13-WEEK", OfferingAmount:"1.000", CompetitiveClosingTime:"11:30",
    SOMAIncluded:"N", NonCompetitiveTenderAccepted:"Y", CompetitiveTenderAccepted:"Y", [channel+"TenderAccepted"]:"Y" };
  const award = { ResultsPDFName:"R_20260202_1.pdf", ReleaseTime:"11:33", PrimaryDealerAccepted:row.primary_dealer_accepted,
    DirectBidderAccepted:row.direct_bidder_accepted, IndirectBidderAccepted:row.indirect_bidder_accepted,
    CompetitiveAccepted:row.comp_accepted, NonCompetitiveAccepted:row.noncomp_accepted, FIMAAccepted:row.fima_noncomp_accepted,
    SOMAAccepted:row.soma_accepted, TotalAccepted:row.total_accepted, [channel+"Accepted"]:row.treas_retail_accepted };
  return '<td:AuctionData xmlns:td="http://www.treasurydirect.gov/"><AuctionAnnouncement>' + tags(offer) +
    "</AuctionAnnouncement><AuctionResults>" + tags(award) + "</AuctionResults></td:AuctionData>";
}
function receipt(body = xml()) {
  return { body, sha:createHash("sha256").update(body).digest("hex"), received:"2026-10-02T16:05:23.000Z",
    url:"https://www.treasurydirect.gov/xml/R_20260202_1.xml" };
}

test("reopened bills match by offered term and both official retail field names", () => {
  for (const key of ["TreasuryRetail","TreasuryDirect"]) {
    const b = verifyWeeklySale(row,receipt(xml(key)));
    assert.equal(b.issued,1e9);
    assert.equal(b.retail / b.issued,0.02);
    assert.equal(b.publication,"2026-02-02T16:34:00.000Z");
    assert.equal(b.term,"13-Week");
  }
});

test("changed XML, host, code, file identity and stale provenance cannot pass", () => {
  const doc = receipt();
  for (const update of [{sha:"0".repeat(64)}, {url:doc.url+"?preview"}, {received:"2025-12-01T00:00:00.000Z"},
    {received:"2105-12-02T00:00:00.000Z"}]) assert.throws(()=>verifyWeeklySale(row,{...doc,...update}));
  for (const body of [xml().replace(row.cusip,"DIFFERENT"), xml().replace("_1.pdf","_2.pdf"),
    "<!DOCTYPE xml>"+xml(),xml().replace("1.000","1.000000001"),xml().replace("13-WEEK","26-WEEK")]) {
    assert.throws(()=>verifyWeeklySale(row,receipt(body)));
  }
  assert.throws(()=>weeklySales(doc));
});

test("maturity, CMB, SOMA, noncompetitive and deadline flags cannot drift", () => {
  for (const update of [{security_type:"Note"}, {maturity_date:"2026-08-06"}, {cash_management_bill_cmb:"Yes"},
    {soma_included:"Yes"}, {noncomp_tenders_accepted:"No"}, {closing_time_comp:"11:30 PM"}]) {
    assert.throws(()=>verifyWeeklySale({...row,...update},receipt()));
  }
});

test("reject a mismatch even if both documents repeat the same impossible figures", () => {
  for (const [field,value] of [["total_accepted","990000000"],["treas_retail_accepted","90000001"],
    ["primary_dealer_accepted","200000001"],["fima_noncomp_accepted","10000001"]] as const) {
    const update = {...row,[field]:value};
    assert.throws(()=>verifyWeeklySale(update,receipt(xml().replace(">"+row[field]+"<",">"+value+"<"))),/unbalanced/);
  }
  assert.throws(()=>verifyWeeklySale(row,receipt(xml().replace("20000000</TreasuryRetail","20000001</TreasuryRetail"))));
});

test("never count conflicting tags twice or treat a revised report as the initial print", () => {
  for (const tag of ["TreasuryDirectAccepted","TreasuryRetailAccepted","FIMAAccepted"]) {
    assert.throws(()=>verifyWeeklySale(row,receipt(xml().replace("</AuctionResults>",tags({[tag]:"20000000"})+"</AuctionResults>"))));
  }
  for (const tag of ["Revised","AmendmentDate","Correction"]) {
    const doc = receipt(xml().replace("</AuctionResults>",tags({[tag]:"Y"})+"</AuctionResults>"));
    assert.equal(verifyWeeklySale(row,doc).publication,null);
  }
  assert.equal(verifyWeeklySale(row,receipt(xml().replace(tags({ReleaseTime:"11:33"}),""))).publication,null);
  for (const time of ["11:29","23:04","11:60"]) assert.throws(()=>verifyWeeklySale(row,receipt(xml().replace("11:33",time))));
});

test("four weekly log shares use the same term and keep supply separate", () => {
  const b = verifyWeeklySale(row,receipt());
  const items = ["2026-01-05","2026-01-12","2026-01-20","2026-01-26",b.date].map(date=>({...b,date}));
  items[4].retail *= 2;
  const result = weeklyChange(items);
  assert.ok(Math.abs(result.participation - Math.log(2)) < 1e-12);
  assert.equal(result.supply,0);
  assert.throws(()=>weeklyChange(items.slice(1)));
  for (const wrong of [{date:"2026-01-24"},{date:"2026-01-12"},{term:"17-Week"},{retail:0}]) {
    assert.throws(()=>weeklyChange(items.map((v,i)=> i===2?{...v,...wrong}:v)));
  }
});

function panel(target:string) {
  const i = full.indexOf(target);
  const sample = { target, date:full[i-1], at:newYorkTimestamp(target.replaceAll("-","")+"T080000")!,
    terms:["13-Week"], evidence:"a".repeat(64), supply:0.2, participation:0.3 };
  const bars = full.slice(i-5,i+1).map((date,j)=>({...extendedResearchSession(date)!, open:100, close:99+j}));
  return {sample,bars};
}
test("polarity and clock are fixed, target close affects only the label", () => {
  const {sample,bars} = panel("2026-02-03");
  const [base] = billTestInputs("SPY",[sample],bars);
  for (const fund of ["SPY","QQQ","IWM","DIA","TLT"] as const) {
    const [r] = billTestInputs(fund,[sample],bars);
    assert.deepEqual(r.features.slice(3),[0.2,fund==="TLT"?0.3:-0.3]);
    assert.equal(r.up,1);
  }
  bars.at(-1)!.close = 100;
  const [flat] = billTestInputs("SPY",[sample],bars);
  assert.equal(flat.up,0);
  assert.deepEqual(flat.features,base.features);
  assert.equal(base.labelKnownAt,bars.at(-1)!.closeAt);
});

test("exclude roll across a shortened day, wrong decision time and duplicated or missing prices", () => {
  const {sample,bars} = panel("2025-12-01");
  assert.throws(()=>billTestInputs("SPY",[sample],bars));
  const ok = panel("2026-02-03");
  for (const at of ["2026-02-03T14:15:00.000Z","2026-02-03T14:30:00.000Z","2026-02-02T20:59:00.000Z"])
    assert.throws(()=>billTestInputs("SPY",[{...ok.sample,at}],ok.bars));
  for (const invalid of [ok.bars.slice(1),[...ok.bars,ok.bars[2]],ok.bars.map(b=>({...b,openAt:b.closeAt}))])
    assert.throws(()=>billTestInputs("SPY",[ok.sample],invalid));
  assert.throws(()=>billTestInputs("SPY",[ok.sample,ok.sample],ok.bars));
});
