import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {dailyRuleStatus} from "../lib/consensus/daily-rule-status.ts";
import {sourceBreakdown,type SourceGroup} from "../lib/consensus/daily-source-gaps.ts";
import {renderSourceBreakdown} from "../lib/consensus/private-study-board.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

// Actual as-issued readings. Assign synthetic registration and witness
// states below. These fixtures never touch a private study or price.
const snapshot:Snapshot=JSON.parse(await readFile("public/consensus/2026-12-15T12-53-18-971Z.json","utf8"));
function groups(s=snapshot):SourceGroup[]{
  return dailyRuleStatus(s).map(g=>({...g,checks:g.comparisons.map(instrument=>({
    instrument,gate:g.state==="dated"? (g.family==="retail"||g.family==="capital"?"predates":"witnessed"):g.state,
  }))}));
}

test("one absent reading can stop its ETF and all market checks without counting as five missing feeds",()=>{
  const rows=groups(),r=sourceBreakdown(snapshot,rows,101,54);
  assert.deepEqual([r.missing,r.readings,r.excluded],[26,14,47]);
  assert.equal(r.lines.filter(g=>g.reason==="predates").reduce((n,g)=>n+g.count,0),18);
  assert.equal(r.lines.filter(g=>g.provider==="Market History").reduce((n,g)=>n+g.count,0),19);
  const news=r.lines.find(g=>g.family==="news")!;
  assert.deepEqual([news.count,news.market,news.funds,news.inputs],[6,4,["IWM","DIA"],["etf-news-tone-iwm","etf-news-tone-dia"]]);
  assert.equal(r.lines.find(g=>g.reason==="overlap")?.count,3);
  const html=renderSourceBreakdown(r,false);
  assert.match(html,/47 of 101/);
  assert.match(html,/14 missing readings affect 26 comparisons/);
  assert.match(html,/Required · IWM, DIA/);
  assert.match(html,/Analyst ranges overlap/);
  assert.doesNotMatch(html,/etf-news-tone|bundesbank-long-|private-|sha256/);
  assert.equal([...html.matchAll(/data-comparisons="(\d+)"/g)].reduce((n,m)=>n+Number(m[1]),0),47);
  assert.ok(dailyRuleStatus(snapshot).every(r=>!("absent" in r) && !("overlap" in r)));
});

test("a missing currency fixing and a missing listing mark are a joint dependency",()=>{
  const copy=structuredClone(snapshot);
  copy.signals=copy.signals.filter(s=>s.id!=="fx-JPY");
  const result=sourceBreakdown(copy,groups(copy),101,54);
  assert.equal(result.missing,26);
  assert.equal(result.readings,15);
  const fx=result.lines.find(g=>g.family==="fx")!;
  assert.equal(fx.provider,"ECB and Market History");
  assert.deepEqual(fx.inputs,["tlt-nasdaq-closing-auctions","fx-JPY"]);
  assert.match(renderSourceBreakdown(result,true),/TLT listing close, JPY/);
});

test("separate missing feeds, unavailable local proofs and enrollment failures and reject wrong totals",()=>{
  const rows=groups(),g=rows.find(r=>r.scope==="MARKET" && r.family==="news")!;
  const changed=rows.map(row=>row===g?{...g,checks:g.checks.map(c=>({...c,gate:"unverified" as const}))}:row);
  const x=sourceBreakdown(snapshot,changed,101,54);
  assert.equal(x.missing,22);
  assert.equal(x.lines.find(l=>l.reason==="unverified")?.count,4);
  assert.throws(()=>sourceBreakdown(snapshot,rows,100,54));
  assert.throws(()=>sourceBreakdown(snapshot,rows,101,55));
  assert.throws(()=>sourceBreakdown(snapshot,[...rows,g],105,54));
  assert.throws(()=>sourceBreakdown(snapshot,[{...g,checks:g.checks.slice(1)}],3,0));
  assert.equal(renderSourceBreakdown(sourceBreakdown(snapshot,[],0,0),false),"");
});
