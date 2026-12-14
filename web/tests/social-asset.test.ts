import assert from "node:assert/strict";
import test from "node:test";
import { marketInstruments, marketStances, xStanceAnalysis } from "../lib/consensus/bluesky.ts";
import { additionalTopics } from "../lib/consensus/bluesky-subjects.ts";
import { currentCommunity, validateCommunity } from "../lib/community.ts";
import { INSTRUMENTS } from "../lib/consensus/types.ts";

test("crypto pairs and other listings cannot supply ETF participants or calls", () => {
  for (const text of [
    "$DIA will rise on the new oracle staking launch", "Bearish on $DIA. Crypto tokens will struggle.",
    "Bullish on $DIA/USDT", "Bullish on $DIA-USD", "Bullish on $DIA.X", "Bullish on $SPY.AX",
    "$SPX bullish #SPX6900", "Bullish on $SPX #memecoin", "$SPX will go up. $btc and $eth too",
    "$TLT will drop #xStocks", "Bullish on $IWM.PERP", "$QQQ will rally #tokenized",
    "DIA ETF token on the new blockchain", "$DIA bullish on #DeFi", "$QQQ:USDT will fall",
    "$DIA bullish @DIAdata_org", "Ethereum oracle $DIA is bullish", "Bullish on $SPY.USDT",
    "Bullish on $DIA at https://diadata.org/token/", "$DIA bullish #DIAUSDT"
  ]) {
    assert.deepEqual(additionalTopics(text), [], text);
    for (const method of [undefined, "x"] as const) {
      assert.deepEqual(marketInstruments(text, method), [], text);
      assert.deepEqual(marketStances(text, method), {}, text);
    }
  }
});

test("retain ordinary fund mentions without requiring a finance keyword", () => {
  for (const [text, symbol] of [
    ["$DIA will rise today.", "DIA"], ["Bullish on $DIA. Holding since Friday.", "DIA"],
    ["$IWM: will rise", "IWM"], ["$SPY bullish on Oracle earnings", "SPY"],
    ["$QQQ will go up with the crypto recovery", "QQQ"], ["$TLT will rise today", "TLT"],
    ["Bullish on $SPX.", "SPY"], ["$SPY:bullish", "SPY"],
    ["$DIA looks bullish with Oracle in the news", "DIA"]
  ] as const) {
    assert.ok(marketInstruments(text, "x").includes(symbol), text);
    assert.equal(marketStances(text, "x")[symbol], "upward", text);
  }
});

test("direct predictions for the closing bell cover all five ETFs, with the direction attached to the fund", () => {
  for (const symbol of ["SPY", "QQQ", "IWM", "DIA", "TLT"] as const) {
    for (const [body, cue] of [
      ["will close higher", "upward"], ["should end the day lower", "downward"],
      ["will finish green today", "upward"], ["should close in the red", "downward"],
      ["will close down by 1%", "downward"]
    ] as const) {
      for (const method of [undefined,"x"] as const)
        assert.equal(marketStances("$" + symbol + " " + body,method)[symbol],cue,body);
    }
    assert.equal(marketStances("I expect $" + symbol + " to finish higher", "x")[symbol],"upward");
    assert.equal(marketStances("I’m expecting $" + symbol + " to end the day lower.", "x")[symbol],"downward");
  }
  assert.equal(marketStances("$DIA will close higher, but $TLT will finish in the red.").MARKET, "mixed");
  for (const text of [
    "$DIA should close down the fund", "$DIA will finish lower than SPY", "$DIA will close higher than the S&P 500",
    "$DIA should close higher if yields drop", "$DIA will close up?", "I sold $DIA to close higher",
    "Yesterday $DIA should close above 450", "According to my broker $DIA will close lower",
    "$DIA will close up the gap", "Analysts expect $DIA to finish higher", "$DIA calls will close higher",
    "$DIA will close lower or higher", "Will $DIA close higher?", "She says $DIA will finish higher",
    "$DIA will close higher unless the Fed surprises", "$DIA will finish red or green"
  ]) assert.equal(xStanceAnalysis(text).cues.DIA ?? "unclassified", "unclassified", text);
});

test("previously issued aggregate versions remain readable until their own expiry", () => {
  const end = Date.parse("2026-12-14T12:00:00.000Z");
  for (const [method, tone, seconds] of [
    ["bluesky-market-stance-v2",false,840],["bluesky-market-feeds-day-v1",false,86400],
    ["bluesky-ranked-day-v1",false,86400],["bluesky-ranked-language-day-v2",true,86400],
  ] as const){
    const sample={method,schemaVersion:1,receivedEvents:101,id:"4".repeat(64),minimumParticipants:10,
      startedAt:new Date(end-seconds*1000).toISOString(),endedAt:new Date(end).toISOString(),
      expiresAt:new Date(end+86400000).toISOString(),
      readings:INSTRUMENTS.map((instrument,i)=>({instrument,participants:i?0:10,
        distribution:i?null:{upward:3,downward:4,mixed:0,unclassified:3},...(tone?{tone:null}:{})}))};
    assert.equal(currentCommunity(sample,end+1)?.method, method);
    assert.equal(currentCommunity(sample,end+86400000),null);
    assert.throws(()=>validateCommunity({...sample,method:method+"0"}));
  }
});
