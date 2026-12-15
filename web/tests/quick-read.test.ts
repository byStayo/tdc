import assert from "node:assert/strict";
import { test } from "node:test";
import type { Consensus, FamilyReading } from "../lib/consensus/types.ts";
import { INSTRUMENT_REPORTS } from "../lib/instrument-reports.ts";
import { getPublishedBrief } from "../lib/published-brief.ts";
import { getPublishedInstrumentBrief } from "../lib/published-instrument-reports.ts";
import { quickRead } from "../lib/quick-read.ts";
import { hundredDollars, moveCaption } from "../lib/market-moves.ts";
import { voteSummary } from "../lib/vote-summary.ts";

test("a short reading never carries over to an edit, a different fund, a source correction or a new issue", () => {
  assert.equal(quickRead(null),null);
  for (const brief of [getPublishedBrief(), ...INSTRUMENT_REPORTS.map(f=>getPublishedInstrumentBrief(f.symbol))]) {
    const read = quickRead(brief);
    // Publication updates may legitimately ship without a new short reading.
    if (brief.createdAt?.startsWith("2026-12-12T23:08:21.")) assert.ok(read);
    assert.deepEqual(quickRead({...brief, status:"stale"}),read);
    assert.equal(quickRead({...brief, symbol:"OTHER"}),null);
    assert.equal(quickRead({...brief, data:null}),null);
    assert.equal(quickRead({...brief, data:{...brief.data!,summary:"Correction"}}),null);
    assert.equal(quickRead({...brief, createdAt:"2026-12-13T09:00:00Z"}),null);
    assert.equal(quickRead({...brief, sources:[]}),null);
    assert.equal(quickRead({...brief, sources:brief.sources?.map(s=>({...s,title:"Updated"}))}),null);
  }
});

test("the $100 example uses the displayed move, for gains, losses and flat sessions", () => {
  assert.equal(hundredDollars(1.3),"$101.30");
  assert.equal(hundredDollars(-0.4),"$99.60");
  assert.equal(hundredDollars(0),"$100.00");
  assert.equal(hundredDollars(-6.82),"$93.20");
  assert.equal(hundredDollars(3.07),"$103.10");
  assert.equal(hundredDollars(-100),"$0.00");
  const pair = INSTRUMENT_REPORTS.slice(0,2).map(({symbol,name})=>({
    symbol,name,values:[0,-2,-1] as const,session:"2026-01-15",source:"fixture",
  }));
  assert.equal(moveCaption(pair,"MARKET",1)?.focus,null);
  assert.equal(moveCaption(pair,"SPY",1)?.focus?.action,"fell 2.0%");
  assert.equal(moveCaption(pair,"QQQ",0)?.focus?.action,"finished flat");
  assert.equal(moveCaption(pair,"TLT",0),null);
  assert.equal(moveCaption([],"MARKET",2),null);
});

test("the participation threshold is shown only when supported by this issue and its actual weights", () => {
  const families = Array.from({length:15},(_,i): FamilyReading=>({
    id:"social",label:"Example "+i,weight:1,expected:1,available:i===14?0:1,
    score:i<3?0:null,status:"available",
  }));
  const view:Consensus = {
    instrument:"MARKET", horizon:"daily", label:"Unavailable", score:0, coverage:14/15, directionalCoverage:.2,
    agreement:null, bullish:0,bearish:0,neutral:3,abstain:true,families,
    reasons:["Less than 70% of independent families can cast a directional vote for this horizon."],
  };
  assert.deepEqual(voteSummary(view),{total:15,voted:3,context:11,missing:1,threshold:11});
  assert.equal(voteSummary({...view,reasons:[]}).threshold,null);
  assert.equal(voteSummary({...view,directionalCoverage:undefined}).threshold,null);
  assert.equal(voteSummary({...view,directionalCoverage:.1}).threshold,null);
  assert.equal(voteSummary({...view,abstain:false}).threshold,null);
  assert.equal(voteSummary({...view,families:families.map((g,i)=>i===3?{...g,weight:2}:g)}).threshold,null);
});
