import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {dealerSurveyPair,parseDealerTable} from "../lib/consensus/dealer-auction-source.ts";
import {auctionGroups,dealerOutlookSignal,replaceDealerOutlook,validateDealerOutlook} from "../lib/consensus/dealer-auction-outlook.ts";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const cutoff="2026-12-13T09:42:00.000Z";
const stamp={retrievedAt:cutoff,sha256:"d".repeat(64)};
const index='Primary Dealer Auction Size Survey <a href=/system/files/276/auction_survey_20261026.pdf>4th Quarter</a> '+
  '<a href="/system/files/221/auction_survey_20260427.pdf">2nd Quarter</a>';
const make=(fall:boolean)=>{
  const fy=fall?["FY27","FY28","FY29"]:["FY26","FY27","FY28"];
  const table=auctionGroups.map((name,i)=>{
    const size=[18,15,25,22][i];
    const values=[0,1,2].flatMap(offset=>[size+offset,0.4,size+offset-2,1.2,size+offset+2,1.0]);
    return name+" "+values.map(v=>v.toFixed(1)).join(" ");
  });
  return ["Aggregated Perspectives on Treasury Auction Sizes, "+(fall?"October":"April")+" 2026",
    "Auction sizes ($bn) in all tenors by the end of "+fy[0]+", "+fy[1]+", and "+fy[2],
    "amount net of SOMA add-ons","surveyed all 24 primary dealers","trimmed mean","values of all 24 responses",
    "Size Expectations Range that would not surprise you ".repeat(3),
    "Tenor "+fy.map(s=>"for "+s+" Year-End Low High").join(" "),"MEAN STD ".repeat(9),"Coupons",
    ...table,"TIPS","30-year (new) 2.0 1.0 1.5 0.1 2.5 0.1"].join("\n");
};
const prior=parseDealerTable(make(false),"2026-04-30");
const recent=parseDealerTable(make(true),"2026-10-31");
test("match the nearest common FY end, excluding range columns and inflation-linked issues",()=>{
  const [fall,spring]=dealerSurveyPair(index);
  assert.equal(fall.date,"2026-10-31");
  assert.equal(spring.date,"2026-04-30");
  assert.equal(prior[1].target,recent[0].target);
  assert.deepEqual(prior[1].means,[19,16,26,23]);
  assert.deepEqual(recent[0].means,[18,15,25,22]);
  const row=dealerOutlookSignal(prior[1],recent[0],stamp,cutoff);
  assert.equal(row.series[0].value,-1);
  assert.equal(row.source.releasedAt,null);
  assert.deepEqual(row.directionalInstruments,[]);
  assert.equal(row.scores.daily,null);
  assert.throws(()=>dealerOutlookSignal(prior[0],recent[0],stamp,cutoff));
  assert.throws(()=>dealerOutlookSignal(prior[2],recent[1],stamp,cutoff));
});
test("the first PDF clock is independent of later index refreshes",()=>{
  const firstSeen="2026-11-05T13:08:24.682Z";
  const current=dealerOutlookSignal(prior[1],recent[0],stamp,cutoff,firstSeen);
  assert.equal(current.dealerFirstSeenAt,firstSeen);
  validateDealerOutlook([current],cutoff);
  assert.throws(()=>validateDealerOutlook([{...current,dealerFirstSeenAt:"2026-10-30T13:18:00.000Z"}],cutoff));
  assert.throws(()=>validateDealerOutlook([{...current,dealerFirstSeenAt:"2026-12-14T00:00:00.000Z"}],cutoff));
  assert.throws(()=>validateDealerOutlook([{...current,id:"other-survey"}],cutoff));
});

test("reject stale, mixed, late or duplicate Treasury surveys",()=>{
  assert.throws(()=>dealerSurveyPair(index.replace("2nd Quarter","4th Quarter")));
  assert.throws(()=>dealerSurveyPair(index.replace("20260427","20261026")));
  assert.throws(()=>dealerSurveyPair(index.replace("/system/files/221","https://elsewhere.invalid/system/files/221")));
  assert.throws(()=>dealerOutlookSignal(prior[1],recent[0],stamp,"2027-06-15T13:00:00.000Z"));
  assert.throws(()=>dealerOutlookSignal(prior[1],recent[0],stamp,"2026-12-11T12:00:00.000Z"));
  assert.throws(()=>dealerOutlookSignal(prior[1],{...recent[0],respondents:0},stamp,cutoff));
  assert.throws(()=>dealerOutlookSignal({...prior[1],date:"2025-04-30"},recent[0],stamp,cutoff));
});
test("damaged source columns, issuer units, missing or repeated nominal groups cannot be scored",()=>{
  for(const [a,b] of [["FY27","FY26"],["$bn","$m"],["for FY27","for FY28"],["MEAN STD","STD MEAN"],
    ["values of all 24","values of all 22"],["trimmed mean","median"],["20-year (new)","20-year (reop)"],
    ["30-year (reop)","30-year TIPS (reop)"],["18.0 0.4","18.0"],["18.0 0.4 16.0","18.0 0.4 26.0"]]){
    assert.throws(()=>parseDealerTable(make(true).replace(a,b),"2026-10-31"));
  }
});
test("the supply revision enters only the bond comparison on an eligible issue",async()=>{
  const s=dealerOutlookSignal(prior[1],recent[0],stamp,cutoff);
  const old:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T05-19-25-787Z.json",import.meta.url),"utf8"));
  const base={...old,issuedAt:cutoff,cutoff};
  const next=replaceDealerOutlook(base,s);
  assert.equal(directionalPanel(next,"TLT").find(r=>r.id==="analysts")?.score,1);
  assert.deepEqual(directionalPanel(next,"MARKET"),directionalPanel(base,"MARKET"));
  assert.deepEqual(replaceDealerOutlook(next,null).signals,base.signals);
  s.metrics[11].value++;
  assert.throws(()=>validateDealerOutlook([s],cutoff));
});
