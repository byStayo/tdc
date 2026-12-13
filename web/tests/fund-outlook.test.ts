import assert from "node:assert/strict";
import test from "node:test";
import { fundOutlook } from "../lib/consensus/fund-outlook.ts";

for (const target of ["SPY","DIA","QQQ","IWM","TLT"] as const) {
  const f="$"+target;
  test(target+" explicit views, headings and forecasts with a trailing ticker",()=>{
    for (const [cue,texts] of [
      ["upward", [
        f+" – I'm bullish heading into next week.",
        "Very bullish on "+f+" for tomorrow.",
        f+". Big week ahead. I expect a green open on Monday.",
        "We gap up tomorrow! "+f,
        "Next week will be green. "+f,
        f+" I think we go higher into the close.",
        f+" heading higher next week",f+" should bounce.",
        "Still bullish.\n"+f, "I&#39;m expecting "+f+" to rally.",
        f+" will close higher.", f+" is gonna rip tomorrow!",
        "I'm bullish. "+f+" will rally on Friday.", f+" My outlook is bullish.",
        f+" will open up 2% on Monday. https://example.com/post?x=y",
      ]],
      ["downward",[
        "Bearish into the close "+f,
        f+" will sell off",
        f+" on Monday we dump.", "Tomorrow will be red! "+f,
        f+" Big week ahead. I expect red tomorrow.",
        "I expect "+f+" to plunge 2% this week",
        f+" I’m still bearish.", f+" gap down tomorrow.",
        f+" we&#39;re going lower next week!", "I think "+f+" goes lower.",
        f+" Next week, it's going to tank.",
        "My prediction: red on Monday. "+f,
        f+" going to sell off Monday morning", f+"\nI am very bearish!",
      ]],
    ] as const) {
      assert.deepEqual(texts.filter(t=>fundOutlook(t,target).cue!==cue),[]);
    }
    assert.equal(fundOutlook(f+" bullish today. Bearish next week.",target).cue,"mixed");
  });
  test(target+" abstains for context, other subjects, historical moves and ambiguous language",()=>{
    for (const t of [
      "Is "+f+" bullish?", f+" will rise. Or will it?", "&#34;"+f+" will rise&#34;",
      "not bullish on "+f, f+" I’m not bearish.", "Bullish on "+f+" if we reclaim 500.",
      f+" could go higher. I'm bullish.", f+" I think it won't drop.", f+" I doubt it. Bearish.",
      "I was bullish yesterday. "+f, f+" is up today", f+" now selling off", f+" volume up",
      f+" green candles", f+" bulls win", f+" going up today.", f+" I see it down today.", f+" is going down now.",f+" bears are cooked",
      "Analysts predict "+f+" will rise", f+" He says: bullish.", f+" Someone said. I'm bullish.",
      f+" Goldman Sachs says we will rally tomorrow", f+" I expect a rally in gold.",
      "I am bearish on bonds "+f,"Bitcoin will crash. "+f,f+" futures will fall",f+" calls going up",
      f+" 510c will rise", f+" my calls will print", f+" puts. Going higher.",
      f+" bullish on $TSLA", "$MSFT will rally. "+f,f+" $VIX. I'm bearish.",
      "I may be biased. "+f+" going down.", "I hope "+f+" is going up",
      "I'm bullish but nervous. "+f, f+" going higher then lower", f+" I think we go lower unless the market holds",
      f+" will rise? Maybe.",f+" going higher! /s", f+" https://example.com/bearish", f+" $600 this week",
      f+" I'm short", f+" long term holder", "Green tomorrow, red today. "+f,
      "Bearish chart on gold. "+f, f+" will drop prices in the store.", "The analyst was wrong. "+f+" bearish",
      f+" not sure. Bullish.", f+" &#x201c;Bearish&#x201d;", f+" earnings will rise",
      f+" bearish divergence", "I expect a green open tomorrow", "🚀 "+f+" 📈",
      f+" Next week will be green if rates fall.", f+" hoping for red.", f+" up 10% tomorrow?",
      f+" is green today.", f+" I think it's up.", f+" Everybody is bullish.", f+" bullish. Isn't everyone?", f+" no longer bearish.",
    ]) assert.equal(fundOutlook(t,target).cue,"unclassified",t);
  });
}
