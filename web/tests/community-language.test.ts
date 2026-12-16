import { test } from "node:test";
import assert from "node:assert/strict";
import { compareCommunityLanguage, communityLanguage, explicitSubject } from "../lib/consensus/community-language.ts";
import { marketInstruments, marketStances } from "../lib/consensus/bluesky.ts";

test("named indices and direct ETF claims retain different subjects", () => {
  for (const [text, fund] of [
    ["S&P 500 will rise", "SPY"], ["Nasdaq 100 will rise", "QQQ"],
    ["Russell 2000 will rise", "IWM"], ["Dow Jones Industrial Average will rise", "DIA"],
    ["$SPX will rise", "SPY"],
  ] as const) {
    assert.deepEqual(explicitSubject(text, fund), { subject: "index", side: "upward" }, text);
  }
  for (const fund of ["SPY", "QQQ", "DIA", "IWM", "TLT"] as const) {
    assert.deepEqual(explicitSubject("$" + fund + " will fall", fund),
      { subject: "fund", side: "downward" });
  }
});

test("a mood is never a call and unrelated, ambiguous or conditional language supplies no direction", () => {
  for (const text of ["S&P 500 will rise?", "S&P 500 will rise if oil falls",
    "S&P 500 futures will rise", "The S&P 500 rose yesterday", "S&P 500 earnings will rise",
    "S&P 500 will rise but $QQQ will fall", "S&P 500 will rise. $SPY will fall.",
    "S&P 500 will rise. $AAPL", "S&P 500 will rise. S&P 500 will fall",
    "https://example.org/$SPY will fall", "I doubt $SPY will rise", "They said $SPY will rise",
    "$SPY puts will rise", "$SPY will not rise", "$SPY will rise or fall", "Quite the stock market rally"]) {
    assert.equal(communityLanguage(text,marketInstruments(text),new Map()).claim,null,text);
  }
  assert.deepEqual(communityLanguage("I bought $TLT", ["MARKET","TLT"], new Map()),{tone:"positive",claim:null});
});

const row = (id:number, text:string) => {
  const instruments = marketInstruments(text);
  return {actor:"actor-" + id, instruments, cues:marketStances(text),
    languageCheck:communityLanguage(text,instruments,new Map())};
};
test("one observation per person and view, with independent suppression for every result", () => {
  const rows = Array.from({length:10},(_,i)=>row(i,"S&P 500 will rise"));
  assert.equal(compareCommunityLanguage(rows.slice(1),"SPY",true),null);
  const seen = compareCommunityLanguage(rows,"SPY",true);
  assert.equal(seen?.participants,10);
  assert.deepEqual(seen?.indexStatements,{upward:10,downward:0});
  assert.equal(seen?.fundStatements,null);
  assert.equal(seen?.additionalStatements,null);
  assert.deepEqual(seen?.discussionTone,{positive:10,negative:0});
  const later = [row(5,"$SPY chart"),...rows];
  const active = compareCommunityLanguage(later,"SPY",true);
  assert.equal(active?.participants,10);
  assert.equal(active?.indexStatements,null);
  assert.equal(active?.discussionTone,null);
  const noDictionary = compareCommunityLanguage(rows,"SPY",false);
  assert.equal(noDictionary?.vocabulary,null);
  assert.equal(noDictionary?.discussionTone,null);
  assert.deepEqual(noDictionary?.indexStatements,seen?.indexStatements);
  assert.doesNotMatch(JSON.stringify(seen),/actor-|S&P|\$SPY|will rise/);
});

test("multiple tickers and market-only posts can convey mood but cannot cast a direct ETF call", () => {
  const mixed = Array.from({length:11},(_,i)=>row(i,"$SPY and $QQQ will fall"));
  const market = compareCommunityLanguage(mixed,"MARKET",true);
  const spy = compareCommunityLanguage(mixed,"SPY",true);
  assert.deepEqual(market?.discussionTone,{positive:0,negative:11});
  assert.equal(spy?.discussionTone,null);
  assert.equal(market?.fundStatements,null);
  assert.equal(spy?.fundStatements,null);
});
