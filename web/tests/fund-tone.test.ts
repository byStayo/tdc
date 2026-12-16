import test from "node:test";
import assert from "node:assert/strict";
import { fundTone, toneCheck, toneStatus, toneResult, FUND_TONE_METHOD } from "../lib/consensus/fund-tone.ts";

test("single-fund tone includes discourse that makes no explicit forecast",()=>{
  for(const fund of ["SPY","QQQ","IWM","TLT","DIA"] as const){
    const name="$"+fund;
    for(const phrase of ["big rally today","all-time high","🚀","bears are cooked","Buying every dip","I'm still long","higher highs"])
      assert.equal(fundTone(name+": "+phrase,fund),"upward",phrase);
    for(const phrase of ["Bulls are trapped","breaking down","gap lower","correction","free fall","📉","will sell off","going short"])
      assert.equal(fundTone(name+" "+phrase,fund),"downward",phrase);
    assert.equal(fundTone(name+" rally before a sell-off",fund),"mixed");
    assert.equal(fundTone("bullish "+name+" 📉",fund),"mixed");
    assert.equal(fundTone(name+" https://test.invalid/bullish",fund),"unclassified");
  }
});

test("tone withholds compound subjects, quoted, conditional and ambiguous statements",()=>{
  for (const msg of ["SPY rally","$SPY0 rally","$SPY.B rally","$SPY-A rally","$SPY bearish on $TSLA",
    "$SPY bullish?","$SPY if this goes up","$SPY could climb","$SPY not bearish","$SPY I don’t expect a rally",
    "$SPY bonds downtrend","$SPY sell off in oil","$SPY volatility. Volume gains","$SPY the analysts expect a rally",
    "$SPY he thinks bullish","$SPY says buy the dip","$SPY “bullish”","$SPY upside calls","$SPY $QQQ green week",
    "$SPY TLT green week","$SPY I wish for a rally","$SPY 592 tomorrow","$SPY short interest","$SPY 440c 📈",
    "$SPY earnings beat","$SPY sentiment is bearish","$SPY will rise /s","$SPY was wrong. rally","$SPY 🚀"+"x".repeat(3000)])
    assert.equal(fundTone(msg,"SPY"),"unclassified",msg);
});

test("tone agreement requires both a full window and ten distinct author pairs",()=>{
  const group=toneCheck();
  for(let n=0;n<9;n++) group.add("downward","unclassified","upward");
  assert.equal(group.finish(true),null);
  group.add("upward","upward",null);
  assert.equal(group.finish(true)?.comparison,null);
  group.add("mixed","downward","downward");
  assert.deepEqual(group.finish(true)?.comparison,{tagged:10,strictCovered:1,toneCovered:9,tagVsTone:null});
  group.add("upward","upward","upward");
  assert.equal(group.finish(false),null);
  assert.deepEqual(group.finish(true),{text:{upward:2,downward:9,mixed:1,unclassified:0},
    comparison:{tagged:11,strictCovered:2,toneCovered:10,
      tagVsTone:{upward:{upward:1,downward:9},downward:{upward:0,downward:0}}}});
});

test("verify both tag margins and the number of common authors before reporting a comparison",()=>{
  const check=toneCheck();
  for(let i=0;i<20;i++) check.add(i<9?"upward":i===9?"downward":"unclassified","unclassified",i<10?"upward":"downward");
  const score=check.finish(true)!;
  const tag={upward:0,downward:0,mixed:0,unclassified:10};
  const row={complete:true,state:"end",participants:20,taggedParticipants:20,tone:score,tagVsText:{upward:tag,downward:tag}};
  assert.equal(toneStatus(row,FUND_TONE_METHOD),"Tag comparison available");
  assert.deepEqual(toneResult(row,FUND_TONE_METHOD),{tagged:20,strictCovered:0,toneCovered:10,coveragePct:50,agreementPct:90});
  for(const edit of [{taggedParticipants:19},{participants:19},{complete:false},{state:"page_limit"},
    {tone:null},{tagVsText:null},{tagVsText:{upward:{...tag,unclassified:9},downward:{...tag,unclassified:11}}}])
    assert.equal(toneStatus({...row,...edit},FUND_TONE_METHOD),"Withheld");
  score.comparison!.tagVsTone!.upward.downward++;
  assert.equal(toneStatus(row,FUND_TONE_METHOD),"Withheld");
});
