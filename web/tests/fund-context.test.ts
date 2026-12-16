import test from "node:test";
import assert from "node:assert/strict";
import {contextTag,contextCheck,validContext} from "../lib/consensus/fund-context.ts";
import {taggedCheck} from "../lib/consensus/stocktwits-tagged.ts";
import type {LanguageCue} from "../lib/consensus/bluesky.ts";

const base={direct:"unclassified",tone:"unclassified",words:"upward"} as const;
const at="2026-12-15T18:18:00.000Z";
test("long yield forecast and bond price are different subjects",()=>{
  for(const text of ["$TLT 30-year Treasury yields will rise.","$TLT: I expect the 20Y yield to move higher",
    "Long end yields are heading up $TLT","$TLT long-end yields will climb"])
    assert.equal(contextTag("TLT",text,base),"downward",text);
  for(const text of ["$TLT 20 year yields will fall","30yr yield heading lower $TLT","$TLT 30-year yields will drop"])
    assert.equal(contextTag("TLT",text,{...base,words:"downward"}),"upward",text);
  for(const text of ["$TLT Fed will cut rates","$TLT yield going up","$TLT the 2y yield will rise",
    "$TLT 20-year Treasury yields went higher","$TLT 30y yields are higher","$TLT dividend yield will rise",
    "$TLT my 30y mortgage rate will fall","$TLT yields will climb if inflation accelerates",
    "$TLT 30y yield will fall but then rebound","$TLT 30y yield will fall?","$TLT 20y yields will rise, 30y will fall",
    "$TLT a huge surprise, yields are so low","$TLT the 30 year Treasury yields 5%"])
    assert.equal(contextTag("TLT",text,base),"unclassified",text);
  assert.equal(contextTag("SPY","$SPY 20-year yields will fall",base),"unclassified");
  assert.equal(contextTag("TLT","$TLT 20-year yields will fall",{...base,direct:"downward"}),"mixed");
});

test("direct ETF outlook takes precedence over commentary about yields, absent conflicts",()=>{
  assert.equal(contextTag("TLT","Bullish on $TLT as 30-year yields decline",base),"upward");
  assert.equal(contextTag("TLT","I am bearish on $TLT because yields keep climbing",base),"downward");
  assert.equal(contextTag("DIA","$DIA is bullish",base),"upward");
  assert.equal(contextTag("QQQ","$QQQ bearish",{...base,direct:"upward"}),"mixed");
  assert.equal(contextTag("SPY","$SPY higher",{...base,words:"unclassified"}),"unclassified");
  assert.equal(contextTag("IWM","$IWM good morning",{...base,words:"unclassified"}),"unclassified");
  assert.equal(contextTag("IWM","$IWM nice breakout",base),"upward");
});

test("no inference about derivative value, mechanical hedges, sentiment polls or third party views",()=>{
  for(const text of ["$TLT 88p went up","$TLT 92.50C","$TLT sold covered calls","$TLT bought a call",
    "$TLT short interest is rising","$TLT is my hedge","$TLT bullish if yields drop","Bullish $TLT?",
    "They are bullish on $TLT","$TLT bullish but bearish on SPY","$TLT I am not bullish",
    "$TLT I was bullish","$TLT bearish according to the poll","$TLT bullish on inflation",
    "$TLT 30y yields will fall /s","$TLT I have a 0DTE straddle","$TLT bullish or bearish?","I am bullish on $QQQ",
    "$TLT 🚀 $TMF","$TLT up 5% yesterday","$TLT I would be bullish","$TLT put spread",
    "$TLT THE ２０Y yield will rise？","$TLT at 5% coupon","$TLT $QQQ","$TLT "+ "x".repeat(3020)])
    assert.equal(contextTag("TLT",text,base),"unclassified",text);
});

const rows=Array.from({length:20},(_,i)=>({text:"$TLT "+i,author:i+1,id:900+i,at:i+10,
  tag:i%2?"upward" as const:"downward" as const}));
function sample(n=20,limit=20,oldLimit=20){
  const selected=rows.slice(0,n);
  const owners=new Map(selected.map(x=>[x.text,x.author]));
  const pred=(body:{text:string}):LanguageCue=>+body.text.slice(5)<oldLimit?"upward":"unclassified";
  const tagged=taggedCheck("TLT",at,selected,owners,pred);
  const check=contextCheck("TLT",at,selected,owners,body=>{
    assert.deepEqual(Object.keys(body),["text"]);
    const i=+body.text.slice(5);
    return {original:pred(body),context:i<limit?(i%2?"upward":"downward"):"unclassified"};
  });
  return {tagged,check};
}

test("same people, same baseline, denominator and privacy floor",()=>{
  const {tagged,check}=sample(20,17,12);
  assert.deepEqual(check.result,{context:{paired:17,matched:17,majority:9},
    common:{paired:12,matched:12,majority:6,original:6}});
  assert(validContext(check,"TLT",at,tagged));
  assert(!validContext(check,"QQQ",at,tagged));
  assert(!validContext(check,"TLT",at.replace("18:18","18:19"),tagged));
  assert(!validContext(check,"TLT",at,sample(10).tagged));
  assert.equal(sample(20,9).check.result,null);
  assert.equal(sample(9).check.result,null);
  assert.equal(sample(20,10,7).check.result?.common,null);
  assert(!JSON.stringify(check).includes("$TLT"));
  check.result!.common!.matched--;
  assert(!validContext(check,"TLT",at,tagged));
});

test("don't replace an abstention with an older tag or another author's copied words",()=>{
  const candidates=[...rows,{...rows[0],id:1257,at:199,text:"newest unknown"}];
  const owners=new Map(candidates.map(x=>[x.text,x.author]));
  owners.set(rows[3].text,-1);
  const check=contextCheck("TLT",at,candidates,owners,({text})=>({original:"downward",
    context:text==="newest unknown"?"unclassified":"downward"}));
  assert.equal(check.result?.common?.paired,18);
});
