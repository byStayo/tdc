import {test} from "node:test";
import assert from "node:assert/strict";
import {bondWordingTag as check,bondWordingComparison,bondWordingMethod} from "../lib/consensus/bond-wording.ts";
import type {Original} from "../lib/consensus/stocktwits-tagged.ts";

test("a long Treasury yield call and a direct TLT call describe opposite price exposures",()=>{
  for(const phrase of ["$TLT 30-year Treasury yields will rise", "20 yr yields are going to surge $TLT",
    "$TLT: I expect the 30y yield to go higher tomorrow.", "$TLT US30Y headed up",
    "$TLT will fall as long-end yields will increase", "I am bearish on $TLT because 20-year yields will climb"]){
    assert.equal(check(phrase,"upward"),"downward",phrase);
  }
  for(const phrase of ["$TLT 30 year US Treasury yields will drop", "$TLT 20yr yields are heading down",
    "$TLT will rise tomorrow as 30-year yields will fall", "$TLT bullish because yields on the 20 year will decline",
    "$TLT: US20Y will move lower", "I expect $TLT to rise and the 30 year yield to fall"]){
    assert.equal(check(phrase,"downward"),"upward",phrase);
  }
  assert.equal(check("$TLT will climb and 20 yr yields will rise","upward"),"mixed");
  assert.equal(check("$TLT 30y yields will rise","mixed"),"mixed");
  assert.equal(check("$TLT solid week","upward"),"upward");
});

test("no inverse inference for generic macro comments, short maturities or uncertain statements",()=>{
  for(const text of ["$TLT the Fed will hike","$TLT dividends going up","$TLT job growth is great",
    "$TLT yields going lower","$TLT 2y yields will rise","$TLT 10-year yields will drop",
    "$TLT 30 year Treasury yields will rise?","$TLT 30y yields will not drop",
    "$TLT i doubt 20 year yields will rise","$TLT US30Y will fall, unless the market turns",
    "$TLT US30Y will sell off", "$TLT 30-year bonds will fall","$TLT 30y yields will rally",
    "$TLT maybe 30y yields will fall","$TLT rates will go up", "$TLT 4.5% interest",
    "$TLT $SPY going higher","$TLT 20-year yields will rise; I have a hedge",
    "$TLT calls $SPY","$TLT.US will go higher","$TLT-USD heading up", "$SPY bullish", "30Y yield will fall",
    "An analyst said $TLT will move higher", "$TLT I bought puts", "$TLT 30-year yields will rise, I like TMF"]){
    assert.equal(check(text,"downward"),"unclassified",text);
  }
});
const originals:Original[]=Array.from({length:20},(_,i)=>({
  author:i+1,id:i+101,at:17,text:"$TLT "+" ".repeat(i+1)+(i%2?"30y yields will move higher":"US20Y will fall"),
  tag:i%2?"downward":"upward"
}));
const owners=new Map(originals.map(r=>[r.text,r.author]));
test("pair the same authors without exposing tags or identities, and suppress small samples",()=>{
  const inspect=(r:Pick<Original,"text">)=>{
    assert.deepEqual(Object.keys(r),["text"]);
    return r.text.includes("higher")?"upward" as const:"downward" as const;
  };
  const result=bondWordingComparison(originals,owners,inspect);
  assert.deepEqual(result,{method:bondWordingMethod,paired:20,matched:20,majority:10,
    common:{paired:20,baseline:0,revised:20,majority:10,changed:{fixed:20,spoiled:0}}});
  assert.equal(bondWordingComparison(originals.slice(0,9),owners,inspect),null);
  assert.equal(bondWordingComparison(originals,owners,()=>"unclassified")?.common,null);
  const tenth=originals.slice(0,10);
  const dupe=[...tenth,{...tenth[0],at:18,id:321,tag:"downward" as const}];
  assert.equal(bondWordingComparison(dupe,owners,inspect)?.matched,9);
  const copied=new Map(owners);
  copied.set(tenth[0].text,-1);
  assert.equal(bondWordingComparison(dupe,copied,inspect),null);
  const shared=bondWordingComparison(tenth,owners,()=>"upward");
  assert.equal(shared?.common?.changed,null);
  assert.equal(shared?.common?.revised,10);
});
