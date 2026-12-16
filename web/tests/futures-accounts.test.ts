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

import { mkdtemp, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { originalReportUrl } from "../lib/consensus/cftc-release-clocks.ts";
import { positioning } from "../lib/consensus/collector.ts";
import { applyScoringPolicy, calculateConsensus } from "../lib/consensus/engines/v2.ts";
import { verifyCftcOriginal } from "../lib/consensus/cftc-originals.ts";
import { validateFuturesAccounts } from "../lib/consensus/futures-evidence.ts";
import { attachFuturesAccounts,verifyFuturesAccounts } from "../lib/consensus/futures-source.ts";
import { observationDigest } from "../lib/consensus/history.ts";
import { safeURL } from "../lib/consensus/public-source.ts";
import { HORIZONS, INSTRUMENTS, type Signal, type Snapshot } from "../lib/consensus/types.ts";

const mini=(signals:Signal[])=>({signals,cutoff:capture,engineVersion:"consensus-rules-2.0.0"} as Snapshot);
async function fixture(run:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),"tdc-futures-pair-"));
  try {await run(root);} finally {await rm(root,{recursive:true,force:true});}
}
const table=(root:string,data=pair())=>positioning(async()=>new Response(JSON.stringify(data)),root);
const pages=async (url:string)=>{
  assert.ok([originalReportUrl(one),originalReportUrl(two)].includes(url));
  return new Response(url===originalReportUrl(one)?print("20","13"):print("27","20",5));
};
const attach=async(root:string)=>{
  const current=await table(root);
  const calls:string[]=[];
  const rows=await attachFuturesAccounts(root,current,async url=>{calls.push(url);return pages(url);});
  assert.deepEqual(calls,[originalReportUrl(one),originalReportUrl(two)]);
  return applyScoringPolicy(mini(rows)).signals;
};

test("only the exact dated CFTC futures-only file is a permitted public report",()=>{
  const link=originalReportUrl(two);
  assert.equal(safeURL(link),link);
  for(const invalid of [link+"?test=1",link+"#source",link.replace("102726","102725"),link.replace("102726","023126"),
      link.replace("futures/","combined/"),link.replace("/sites/","/files/../sites/"),"https://www.cftc.gov/"])
    assert.throws(()=>safeURL(invalid));
});

test("two retained originals extend existing fields with no additional signal or altered votes",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(capture)});
  await fixture(async root=>{
    const issued=await attach(root);
    const plain=issued.map(({futuresAccounts,...signal})=>signal);
    assert.equal(issued.filter(s=>s.futuresAccounts).length,5);
    assert.equal(issued.length,12);
    assert.deepEqual(issued.find(s=>s.futuresAccounts)!.futuresAccounts!.previous.netBps,[1000,500,-500,-1500,500]);
    await verifyFuturesAccounts(root,issued,capture);
    for(const fund of INSTRUMENTS){
      assert.ok(await verifyCftcOriginal(root,mini(issued),fund));
      for(const term of HORIZONS)assert.deepEqual(calculateConsensus(plain,fund,term,capture),
        calculateConsensus(issued,fund,term,capture));
    }
    const before=observationDigest(mini(issued));
    assert.notEqual(before,observationDigest(mini(plain)));
    const changed=structuredClone(issued);
    for(const s of changed)if(s.futuresAccounts){
      s.futuresAccounts.current.retrievedAt="2026-11-03T00:01:00.000Z";
      s.futuresAccounts.current.sha256="f".repeat(64);
    }
    assert.equal(observationDigest(mini(changed)),before);
    assert.throws(()=>validateFuturesAccounts(changed,capture));
    await assert.rejects(verifyFuturesAccounts(root,changed,"2026-11-03T00:01:00.000Z"));
    const first=issued.find(s=>s.futuresAccounts)!.futuresAccounts!;
    await unlink(join(root,".consensus/private-cftc-print/v1/bodies",first.previous.sha256+".json"));
    await assert.rejects(verifyFuturesAccounts(root,issued,capture));
  });
});

test("even balanced edits must match the exact report bytes at publication",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(capture)});
  await fixture(async root=>{
    const good=await attach(root);
    const mutations:((x:Signal)=>void)[]=[
      s=>{delete s.futuresAccounts;}, s=>{s.instruments=["MARKET"];},
      s=>{s.futuresAccounts!.previous.netBps[1]+=1;},s=>{s.futuresAccounts!.current.sha256="0".repeat(64);},
      s=>{s.futuresAccounts!.current.netBps[0]+=5;},s=>{s.futuresAccounts!.previous.date="2026-10-21";},
      s=>{Object.assign(s.futuresAccounts!.previous,{post:"omitted"});},s=>{s.futuresAccounts!.current.netBps[3]=0.1;},
    ];
    for(const edit of mutations){
      const copy=structuredClone(good);
      edit(copy.find(s=>s.futuresAccounts)!);
      assert.throws(()=>validateFuturesAccounts(copy,capture));
    }
    const balanced=structuredClone(good);
    const values=balanced.find(s=>s.futuresAccounts)!.futuresAccounts!.current.netBps;
    values[3]++;values[4]--;
    validateFuturesAccounts(balanced,capture);
    assert.notEqual(observationDigest(mini(balanced)),observationDigest(mini(good)));
    await assert.rejects(verifyFuturesAccounts(root,balanced,capture),/retained originals/);
  });
});

test("reject uncorroborated dealer counts, incomplete fund coverage and a failed second request",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(capture)});
  await fixture(async root=>{
    const bad=pair();
    bad[0].dealer_positions_long_all="21";
    await assert.rejects(attachFuturesAccounts(root,await table(root,bad),pages),/public table/);
    await assert.rejects(attachFuturesAccounts(root,await table(root,pair().slice(1)),pages));
    const current=await table(root);
    await assert.rejects(attachFuturesAccounts(root,current,
      async url=>url===originalReportUrl(two)?new Response(null,{status:503}):pages(url)));
    assert.ok(current.every(s=>!s.futuresAccounts));
  });
});

test("holiday capture is reviewable without relaxing the exact seven-day signed rule",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse(capture)});
  await fixture(async root=>{
    const shifted=[...rows("2026-10-19"),...rows(two,now,5)];
    const current=await table(root,shifted);
    const result=await attachFuturesAccounts(root,current,async url=>new Response(
      url===originalReportUrl(two)?print("27","19",5):print("19","12")));
    const issued=applyScoringPolicy(mini(result)).signals;
    await verifyFuturesAccounts(root,issued,capture);
    assert.equal(await verifyCftcOriginal(root,mini(issued),"SPY"),false);
  });
});

import { publishedAtNewCadence, reportFrequency, shorterReportPair } from "../lib/consensus/cftc-cadence.ts";

test("the announced schedule needs two exact dates and two New York publication clocks", () => {
  assert.equal(shorterReportPair("2026-12-08","2026-12-14"),true);
  assert.equal(shorterReportPair("2026-12-09","2026-12-14"),false);
  assert.equal(shorterReportPair("2026-12-08","2026-12-16"),false);
  assert.equal(publishedAtNewCadence("2026-12-09","2026-12-11T20:30:01.000Z"),false);
  const transition=(first:string,last:string)=>reportFrequency("2026-12-08","2026-12-14",first,last);
  assert.equal(transition("2026-12-11T20:30:10.527Z","2026-12-16T20:30:00.000Z"),"twice weekly");
  assert.equal(transition("2026-12-11T20:30:10.528Z","2026-12-16T20:30:00.000Z"),"weekly");
  assert.equal(transition("2026-12-11T20:30:10.527Z","2026-12-16T20:29:59.999Z"),"weekly");
  assert.equal(shorterReportPair("2026-10-26","2026-10-28"),false);
  assert.equal(shorterReportPair("2026-12-15","2026-12-17"),false);
  assert.equal(shorterReportPair("2026-12-14","2026-12-21"),false);
  assert.equal(shorterReportPair("2026-12-16","2026-12-14"),false);
  assert.equal(shorterReportPair("2026-12-16","2026-12-21"),true);
  assert.equal(publishedAtNewCadence("2026-12-14","2026-12-16T20:29:59.999Z"),false);
  assert.equal(publishedAtNewCadence("2026-12-14","2026-12-16T20:30:00.000Z"),true);
  assert.equal(publishedAtNewCadence("2027-06-14","2027-06-16T19:30:00.000Z"),true);
  assert.equal(publishedAtNewCadence("2027-06-14","2027-06-17T04:00:00.000Z"),false);
  assert.equal(reportFrequency("2026-12-14","2026-12-16",null,"2026-12-18T20:30:00.000Z"),"weekly");
  assert.equal(reportFrequency("2026-12-14","2026-12-16","2026-12-16T20:30:00.000Z","bad"),"weekly");
});

test("the transition and two new delivery intervals can show checked prints without entering seven-day comparisons", async t => {
  const asOf = "2026-12-24T13:00:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(asOf)});
  for (const [first,last,posted1,posted2] of [["08","14","11","16"],["14","16","16","18"],["16","21","18","23"]]) {
    await fixture(async root=>{
      const before = "2026-12-"+first, current = "2026-12-"+last;
      const data = [...rows(before,first==="08"?"2026-12-11T20:30:10.527Z":"2026-12-"+posted1+"T20:30:00.000Z"),
                    ...rows(current,"2026-12-"+posted2+"T20:31:00.000Z",5)];
      const raw = await table(root,data);
      const results = await attachFuturesAccounts(root,raw,async url=>new Response(
        (url===originalReportUrl(current)?print(last,String(Number(first)),5):print(String(Number(first)),first==="08"?"1":"9")).replaceAll("October","December")));
      const issued = applyScoringPolicy({...mini(results),cutoff:asOf}).signals;
      const accounts = issued.filter(s=>s.futuresAccounts);
      assert.equal(accounts.length,5);
      assert.ok(accounts.every(s=>s.source.frequency==="twice weekly" && s.futuresAccounts?.previous.date===before &&
        s.futuresAccounts.current.date===current && s.scores.daily===null));
      await verifyFuturesAccounts(root,issued,asOf);
      for (const fund of INSTRUMENTS) {
        assert.equal(await verifyCftcOriginal(root,{...mini(issued),cutoff:asOf},fund),false);
        for (const h of HORIZONS)
          assert.deepEqual(calculateConsensus(issued,fund,h,asOf),
            calculateConsensus(applyScoringPolicy({...mini(raw),cutoff:asOf}).signals,fund,h,asOf));
      }
      const altered = structuredClone(issued);
      for (const s of altered) s.source.frequency="weekly";
      await assert.rejects(verifyFuturesAccounts(root,altered,asOf));
    });
  }
});
