import assert from "node:assert/strict";
import test from "node:test";
import { contractTerms, futuresMarkets, optionsTableURL, positionDifferences, validateAccountPairs,
  type AccountDocuments } from "../lib/consensus/cftc-account-pairs.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { observationDigest } from "../lib/consensus/history.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

const dates = ["2026-12-01","2026-12-08"], received = "2026-12-13T00:00:00.000Z";
const columns = [
  "dealer_positions_long_all","dealer_positions_short_all","dealer_positions_spread_all",
  "asset_mgr_positions_long","asset_mgr_positions_short","asset_mgr_positions_spread",
  "lev_money_positions_long","lev_money_positions_short","lev_money_positions_spread",
  "other_rept_positions_long","other_rept_positions_short","other_rept_positions_spread",
  "nonrept_positions_long_all","nonrept_positions_short_all",
];
function fixture() {
  const raw: Record<string,string>[] = [];
  const docs: AccountDocuments[] = dates.map(() => ({futures:"",combined:""}));
  for (const code of [...futuresMarkets.map(m=>m.code), "1170E1"]) {
    const [name, unit] = contractTerms(code);
    for (const [i,date] of dates.entries()) for (const combined of [false,true]) {
      const add = combined ? 8 + i * 2 : 0;
      const total = 100 + add;
      const values = [20,10,5,20+add,15,5,10,15,5,10,25,5,20,15+add];
      const changes = values.map((_,j)=>i && combined && [3,13].includes(j) ? 2 : 0);
      const at = (i ? "2026-12-11" : "2026-12-04") + "T20:30:01.000Z";
      raw.push({ id:date.slice(2).replaceAll("-","") + code + (combined?"C":"F"),
        cftc_contract_market_code:code, report_date_as_yyyy_mm_dd:date+"T00:00:00.000",
        market_and_exchange_names:name, contract_units:unit, futonly_or_combined:combined?"Combined":"FutOnly",
        open_interest_all:String(total), change_in_open_interest_all:String(i&&combined?2:0),
        tot_rept_positions_long_all:String(total-20), tot_rept_positions_short:String(total-15-add),
        ":created_at":at,":updated_at":at,
        ...Object.fromEntries(columns.flatMap((key,j)=>[[key,String(values[j])],
          ["change_in_"+key.replace("_positions_","_"),String(changes[j])]])),
      });
      const report = "Traders in Financial Futures - " + (combined?"Options and Futures Combined":"Futures Only") +
        " Positions as of December " + (i ? 8 : 1) + ", 2026\n" + name + "   " + unit + "\nCFTC Code #" + code +
        " Open Interest is " + total + "\nPositions\n " + values.join(" ") +
        "\nChanges from: " + (i ? "December 1" : "November 24") + ", 2026 Total Change is: " +
        (i&&combined?2:0) + "\n " + changes.join(" ") + "\n";
      docs[i][combined?"combined":"futures"]+=report;
    }
  }
  return {raw,docs};
}

test("six markets compare signed net, not gross positions, plus a separate volatility share",()=>{
  const {raw, docs}=fixture();
  const result=positionDifferences(raw.toReversed(),dates,docs,received);
  assert.equal(result.size,6);
  for (const [code, value] of result) {
    assert.deepEqual(value.options, {previous:[0,8,0,0,-8],current:[0,10,0,0,-10]});
    assert.equal(!!value.volatilityNetBps,code==="13874A");
    validateAccountPairs(value,code,[8,10]);
  }
  assert.deepEqual(result.get("13874A")?.volatilityNetBps?.current,[1000,500,-500,-1500,500]);
  const withoutVx=raw.filter(r=>r.cftc_contract_market_code!=="1170E1");
  assert.equal(positionDifferences(withoutVx,dates,docs,received).get("13874A")?.volatilityNetBps,undefined);
  for (const url of [optionsTableURL(true),optionsTableURL(false)]) validateSourceCitation(url);
});

test("both original formats must agree field by field even for a one-unit difference",()=>{
  const mutations: ((p:ReturnType<typeof fixture>)=>void)[] = [
    p=>{p.raw.pop();}, p=>{p.raw.push(p.raw[4]);},
    p=>{p.raw[2].id=p.raw[1].id;}, p=>{p.raw[1].contract_units="OTHER";},
    p=>{p.raw[3].market_and_exchange_names="OTHER";},
    p=>{p.raw[2][":updated_at"]="2026-12-14T01:01:00.000Z";},
    p=>{p.raw[2][":created_at"]=p.raw[0][":created_at"];},
    p=>{p.raw[3].other_rept_positions_long="11";},
    p=>{p.raw[1].tot_rept_positions_long_all="89";},
    p=>{p.raw[3].change_in_asset_mgr_long="1";},
    p=>{p.docs[1].combined=p.docs[1].combined.replace("30 15","31 15");},
    p=>{p.docs[1].combined=p.docs[1].combined.replace("December 1,","December 2,");},
    p=>{p.docs[0].futures+=p.docs[0].futures;},
    p=>{p.docs[0].combined=p.docs[0].futures;},
    p=>{p.docs[1].futures=p.docs[1].futures.replace("1170E1","1170E2");},
  ];
  for(const [index, edit] of mutations.entries()){
    const p=fixture();edit(p);
    assert.throws(()=>positionDifferences(p.raw,dates,p.docs,received),"change "+index);
  }
});

test("no alternate ticker, additional field, inflated contribution, malformed or partial breakdown",()=>{
  const {raw,docs}=fixture(), result=positionDifferences(raw,dates,docs,received).get("13874A")!;
  assert.throws(()=>validateAccountPairs(result,"209742",[8,10]));
  assert.throws(()=>validateAccountPairs({...result,arbitrary:"x"} as typeof result,"13874A",[8,10]));
  assert.throws(()=>validateAccountPairs(result,"13874A",[8,3]));
  assert.throws(()=>validateAccountPairs(result,"13874A",[10]));
  result.options.previous.length=4;
  assert.throws(()=>validateAccountPairs(result,"13874A",[8,10]));
});

test("a download alone cannot trigger a new issue but a net exposure change can",()=>{
  const {raw,docs}=fixture();
  const signal={source:{},id:"tff-options-13874A",metrics:[],
    optionInterestReports:dates.map(date=>({date,retrievedAt:received,sha256:"0".repeat(64)})),
    optionAccountPairs:positionDifferences(raw,dates,docs,received).get("13874A")};
  const digest=()=>observationDigest({signals:[signal]} as unknown as Snapshot);
  const old=digest();
  signal.optionInterestReports[0].retrievedAt="2026-12-13T11:00:00.000Z";
  signal.optionInterestReports[1].sha256="a".repeat(64);
  assert.equal(old,digest());
  signal.optionAccountPairs!.options.current[2]++;
  signal.optionAccountPairs!.options.current[0]--;
  assert.notEqual(old,digest());
});

import { createHash } from "node:crypto";
import { collectFuturesOptions, validateFuturesOptions } from "../lib/consensus/futures-options.ts";

for (const [start, end, posted1, posted2] of [
  ["14","16","2026-12-16T20:30:00.000Z","2026-12-18T20:30:00.000Z"],
  ["08","14","2026-12-11T20:30:10.527Z","2026-12-16T20:30:00.000Z"],
]) test("the December "+start+" to "+end+" option comparison needs both release clocks on both sides", async () => {
  const through = "2026-12-19T13:00:00.000Z", days = ["2026-12-"+start,"2026-12-"+end];
  const {raw, docs} = fixture();
  for (const row of raw) {
    const i = dates.indexOf(row.report_date_as_yyyy_mm_dd.slice(0,10));
    row.id = days[i].slice(2).replaceAll("-","") + row.id.slice(6);
    row.report_date_as_yyyy_mm_dd = days[i]+"T00:00:00.000";
    row[":created_at"]=row[":updated_at"]=i ? posted2 : posted1;
  }
  for (const doc of docs) for(const key of ["combined","futures"] as const)
    doc[key]=doc[key].replaceAll("December 8,","December "+Number(end)+",")
      .replaceAll("December 1,","December "+Number(start)+",");
  const collect = async () => {
    const text=JSON.stringify(raw),sha256=createHash("sha256").update(text).digest("hex");
    return collectFuturesOptions(async()=>({text,sha256,retrievedAt:through}),()=>through);
  };
  const delivered = await collect();
  assert.equal(delivered.length,6);
  assert.equal(positionDifferences(raw,days,docs,through).size,6);
  for (const s of delivered) {
    assert.equal(s.source.frequency,"twice weekly");
    assert.deepEqual(s.series.map(point=>point.date),days);
    assert.ok(Object.values(s.scores).every(x=>x===null));
    validateFuturesOptions(s);
    assert.throws(()=>validateFuturesOptions({...s,source:{...s.source,frequency:"weekly"}}));
  }
  for (const [key, value] of [["id","changed"],[":created_at","2026-12-16T20:29:59.999Z"],
      [":updated_at","2026-12-19T13:00:00.001Z"]]) {
    const old=raw[1][key];
    raw[1][key]=value;
    assert.throws(()=>positionDifferences(raw,days,docs,through));
    const revised=await collect();
    assert.equal(revised.filter(s=>s.status==="unavailable").length,1);
    raw[1][key]=old;
  }
});
