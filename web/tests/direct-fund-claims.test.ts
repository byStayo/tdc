import assert from "node:assert/strict";
import test from "node:test";
import { directFundClaim } from "../lib/consensus/direct-fund-claims.ts";

for (const target of ["SPY","QQQ","IWM","DIA","TLT"] as const) {
  const f="$"+target;
  test(target+" direct calls can include a rationale without inferring the view from the rationale",()=>{
    const up=[
      "Still bullish on "+f+" now", "I am bullish "+f, f+" will rally because demand is strong.",
      f+" I think we'll see a bounce on Monday",f+" should gap up tomorrow. The weekend was quiet.",
      f+" will close higher. The tape looks very thin.", "I expect "+f+" to rise 2% on Friday.",
      f+" 👀 I&#39;m very bullish. https://example.org/chart", "I'm leaning bullish on "+f+" tomorrow.",
      f+"\nMy outlook is bullish. A busy week ahead.", f+". Big week ahead. I expect a green open on Monday.",
      f+" — I'm still bullish for next week.", f+" Tomorrow, it will rip. 🚀",
      f+" will move higher, since liquidity is back.", f+" will finish green on Monday.",
    ];
    const down=[
      "I'm bearish on "+f+" for now. Demand is weak.", f+" should tank.", f+" will drop by 2%.",
      f+" 🔴 I’m still bearish.",f+" I expect a selloff this week.", f+" will move lower to 200 tomorrow.",
      f+" is gonna fall due to heavy selling.", "Bearish on "+f+" into the close.",
      f+". I predict a red open.", "I believe "+f+" will fall tomorrow!",
      f+" — I am expecting a gap down tomorrow.",f+" I think we'll see a pullback.",
      f+" will decline given that liquidity is thin. Keep an eye on this.",
    ];
    for(const [expected,texts] of [["upward",up],["downward",down]] as const)
      assert.deepEqual(texts.filter(t=>directFundClaim(t,target)!==expected),[]);
    assert.equal(directFundClaim(f+" will rise Monday. "+f+" will decline Tuesday.",target),"mixed");
  });

  test(target+" quotations, contrary context, other subjects and open-ended predictions abstain",()=>{
    const other=target==="TLT"?"$SPY":"$TLT";
    const avoid=[
      "", "I am bearish",f+" 🔴", f+" green", f+" higher by 2%", f+" $433", f+" $433 Monday",
      f+" I was bullish", f+" has already rallied", "Still bullish yesterday. "+f,
      f+" I was bullish. Today I am not.",f+" will rise. I was wrong.",f+" will rise. I take it back.",
      f+" is up", f+" they're bullish",f+" yesterday I was bearish.", "Are you bullish on "+f+"?",
      "Rumor: "+f+" will rise", "She says "+f+" will rise", "Analysts: "+f+" will rise.",
      "I think "+f+" might rally", "I hope "+f+" will fall.", "I am not bullish on "+f,
      "&#x201c;"+f+" will rise&#x201d;", "&quot;"+f+" will drop&quot;", "I wasn’t bullish on "+f,
      f+" will rise. Or will it?", f+" will drop unless the Fed steps in", f+" will rally. If a deal happens.",
      f+" will fall given that "+other+" will also fall",f+" will rise. Gold will drop.",
      f+" will rise because rates are going down", f+" will rise, but it may stall",
      f+" will rise. Bearish chart though.", f+" I'm bullish. Red on Monday.", f+" will drop. 📈",
      f+" will rise 🙄",f+" will fall /s", f+" will drop. Just kidding.",
      f+" traders expect a rally", "I own "+f+" calls", f+" 400p will rise",f+" $4.75p will rise",
      "I am short "+f, f+" short", f+" long-term holder", "I expect a drop in yields. "+f,
      f+" earnings will rise", f+" futures will rise",f+" will rise. $AAPL",f+" bullish $TSLA",
      f+" will rise. "+other, "Bitcoin will crash. "+f, "S&P will rise. "+f, f+"x will fall",
      "abc"+f+" will rise",f+"_x will fall", f+" will fall on @someone",f+" will rise. #promoted",
      "https://ticker.invalid/"+f+" will fall",f+" will rise. "+"x".repeat(1250),
    ];
    assert.deepEqual(avoid.filter(t=>directFundClaim(t,target)!=="unclassified"),[]);
  });
}
