import test from "node:test";
import assert from "node:assert/strict";
import { STUDY_CONTRACTS, STUDY_ETFS, type StudyEtf } from "../lib/consensus/cftc-release-clocks.ts";
import { accountRow, accountWeeks, comparePrintedHistory, comparePrintedWeeks, extractPrinted,
  reconcileAccounts, termNames } from "../lib/consensus/futures-accounts.ts";
import { futuresCalendar } from "../lib/consensus/futures-calendar.ts";

const capture="2026-11-03T00:00:00.000Z";
function sample(day:string, published:string, fund:StudyEtf="SPY", add=0) {
  const code=STUDY_CONTRACTS[fund];
  return {
    id:day.replaceAll("-","").slice(2)+code+"F", cftc_contract_market_code:code,
    report_date_as_yyyy_mm_dd:day+"T00:00:00.000",market_and_exchange_names:termNames[fund][0],
    contract_units:termNames[fund][1],futonly_or_combined:"FutOnly",
    ":created_at":published,":updated_at":published,open_interest_all:String(100+add),
    dealer_positions_long_all:"20",dealer_positions_short_all:"10",dealer_positions_spread_all:"5",
    asset_mgr_positions_long:String(20+add),asset_mgr_positions_short:"15",asset_mgr_positions_spread:"5",
    lev_money_positions_long:"10",lev_money_positions_short:"15",lev_money_positions_spread:"5",
    other_rept_positions_long:"10",other_rept_positions_short:"25",other_rept_positions_spread:"5",
    nonrept_positions_long_all:"20",nonrept_positions_short_all:String(15+add),
    tot_rept_positions_long_all:String(80+add),tot_rept_positions_short:"85",
  };
}
const one="2026-10-20",two="2026-10-27",prior="2026-10-23T19:31:00.000Z",now="2026-10-30T19:32:00.000Z";
const rows=(d=one,p=prior,add=0)=>STUDY_ETFS.map(f=>sample(d,p,f,add));
const pair=()=>[...rows(),...rows(two,now,5)];

test("both sides of open interest include all spreads, with an unidentified residual",()=>{
  const item=sample(two,now);
  const r=accountRow(item,capture);
  assert.deepEqual(r.net,[10,5,-5,-15,5]);
  for (const bad of [{nonrept_positions_long_all:"21"},{dealer_positions_spread_all:"6"},
    {lev_money_positions_long:"-1"},{tot_rept_positions_short:"84"},{other_rept_positions_long:"10.00"},
    {market_and_exchange_names:"Other fund"},{contract_units:"10"},{id:"bad"},
    {":updated_at":"2026-11-04T00:00:00.000Z"}])assert.throws(()=>accountRow({...item,...bad},capture));
  assert.throws(()=>reconcileAccounts(100,Array(14)));
  assert.throws(()=>reconcileAccounts(100,r.values.slice(1)));
});

test("all five contracts must have one observation each on consecutive weeks",()=>{
  const p=pair();
  for (const bad of [[],p.slice(1),[...p,p[0]],[...rows("2026-10-13"),...p.slice(5)],Array(1400)])
    assert.throws(()=>accountWeeks(bad,capture));
  const ordered=accountWeeks(p,capture);
  assert.deepEqual(accountWeeks([...p].reverse(),capture),ordered);
  assert.deepEqual(ordered[1].accounts.map(r=>r.fund),STUDY_ETFS);
});

test("all contracts use the first common morning, with the correct New York clock after DST",()=>{
  const {rows:res}=futuresCalendar(accountWeeks(pair(),capture));
  assert.equal(res.length,1);
  assert.equal(res[0].at,"2026-11-02T13:00:00.000Z");
  assert.deepEqual(res[0].values[4],[10/105-5/100,-5/105+5/100,0/105-5/100]);
});

test("a single late, backfilled or revised row drops the entire paired test date",()=>{
  for (const [index,time] of [[0,"2026-10-30T16:00:00.000Z"],[9,"2026-11-02T13:00:00.000Z"]] as const){
    const items=pair();
    items[index][":updated_at"]=items[index][":created_at"]=time;
    assert.equal(futuresCalendar(accountWeeks(items,capture)).rows.length,0);
  }
  const revised=pair();
  revised[0][":updated_at"]="2026-11-02T13:00:00.000Z";
  assert.equal(futuresCalendar(accountWeeks(revised,capture)).excluded.revised,1);
  const early=accountWeeks([...rows("2023-06-20","2023-06-23T19:30:00.000Z"),
    ...rows("2023-06-27","2023-06-30T19:30:00.000Z")],capture);
  assert.equal(futuresCalendar(early).excluded.earlyClose,1);
});

function print(d:string,before:string,add=0) {
  return "Financial Traders in Markets (Futures Only)\n"+STUDY_ETFS.map(f=>
    "Traders in Financial Futures - Futures Only Positions as of October "+d+", 2026\n"+
    "Dealer : Asset Manager/ : Leveraged : Other : Nonreportable :\n"+
    "Long : Short : Spreading : Long : Short : Spreading : Long : Short : Spreading : "+
    "Long : Short : Spreading : Long : Short\n"+termNames[f].join(" ")+"\n"+
    "CFTC Code #"+STUDY_CONTRACTS[f]+"   Open Interest is "+(100+add)+"\nPositions\n"+
    "  20 10 5 "+(20+add)+" 15 5 10 15 5 10 25 5 20 "+(15+add)+"\n"+
    "Changes from: October "+before+", 2026  Total Change is: "+add+"\n"+
    " 0 0 0 "+add+" 0 0 0 0 0 0 0 0 0 "+add+"\n").join("\n");
}
test("the source document confirms all 14 columns, weekly differences and contract units",()=>{
  const weeks=accountWeeks(pair(),capture);
  const a=print("20","13"),b=print("27","20",5);
  const x=comparePrintedHistory(a,weeks[0]),y=comparePrintedHistory(b,weeks[1]);
  y.forEach((p,i)=>comparePrintedWeeks(p,x[i],one));
  for(const bad of [a+a,a.replace("$50","$5"),a.replace("October 20","October 21"),
    a.replace("Other","another"),a.replace("20 10 5 20","19 10 5 21"),
    a.replace("20 10 5 20","20 11 5 20"),a.replace("5 10 25 5 20","5 11 25 5 19")])
    assert.throws(()=>comparePrintedHistory(bad,weeks[0]));
  for(const bad of [b.replace("from: October 20","from: October 19"),
      b.replace("0 0 0 5 0","1 0 0 4 0")])
    assert.throws(()=>comparePrintedWeeks(extractPrinted(bad,two,STUDY_CONTRACTS.SPY),x[0],one));
});
