import assert from "node:assert/strict";
import test from "node:test";
import {privateCrossReview,renderClosingCross} from "../lib/consensus/private-closing-cross.ts";
import {archiveDates} from "../lib/consensus/prelaunch-bar-history.ts";
import type {CrossSeries} from "../lib/consensus/closing-cross-source.ts";
import {crossFeatures,crossCalendar,crossForecasts,crossLowerBound,crossScores} from "../lib/consensus/closing-cross-model.ts";

const dates=archiveDates, skipped="2026-08-20";
const at=dates.indexOf(skipped);
const bars=dates.map((session,i)=>({session,open:100,close:i%17===0?100:i%2?101:99}));
const series:CrossSeries={fund:"QQQ",coverage:"sensitivity",unavailable:[skipped],hash:"fixture",
  rows:dates.map((session,i)=>session===skipped?null:{session,price:bars[i].close+.01*(i%7-3),shares:1000+i%13})};

test("the last print does not contribute to its own median, and extreme moves are bounded",()=>{
  const sample=dates.slice(0,21).map((session,i)=>({session,price:101,shares:100*(i+1)}));
  const prior={session:dates[20],open:99,close:101};
  assert.deepEqual(crossFeatures(sample,prior),[Math.log(101/99),0,Math.log(2100/1050),0]);
  assert.deepEqual(crossFeatures(sample,{...prior,open:101,close:99})!.slice(1),[10,Math.log(2),10*Math.log(2)]);
  sample[20].shares=100_000;
  assert.deepEqual(crossFeatures(sample,{...prior,close:110})!.slice(1),[-10,2,-20]);
  assert.throws(()=>crossFeatures(sample.slice(1),prior));
  assert.throws(()=>crossFeatures([...sample].reverse(),prior));
});
test("a missing execution quarantines exactly the following 21 dates without removing its own forecast",()=>{
  const data=crossCalendar(bars,series);
  assert.deepEqual(data.omitted,dates.slice(at+1,at+22));
  assert(data.included.some(r=>r.id==="QQQ/"+skipped));
  assert(data.included.some(r=>r.id==="QQQ/"+dates[at+22]));
  assert.equal(data.included.length,1171);
  const days=series.rows.slice();
  days[at+1]=days[0];
  assert.throws(()=>crossCalendar(bars,{...series,rows:days}));
  assert.throws(()=>crossCalendar(bars.slice(1),series));
});
test("target prices or auction changes do not enter the current forecast",()=>{
  const original=crossCalendar(bars,series).included;
  const prices=bars.map((b,i)=>i===800?{...b,close:b.open+1}:b);
  const executions=series.rows.map((r,i)=>r&&i===800?{...r,shares:r.shares+1000}:r);
  const changed=crossCalendar(prices,{...series,rows:executions}).included;
  assert.deepEqual(original[800-21].features,changed[800-21].features);
  assert.notEqual(original[800-21].up,changed[800-21].up);
  assert.notDeepEqual(original[801-21].features,changed[801-21].features);
});
test("quarterly training excludes the scored quarter and both label sets use exactly the same forecasts",()=>{
  const data=crossCalendar(bars,series);
  const invalid=structuredClone(data);
  invalid.included[479].labelKnownAt=invalid.included[480].issuedAt;
  assert.throws(()=>crossForecasts(invalid));
  const panel=crossForecasts(data);
  assert.equal(panel.calls.length,691);assert.equal(panel.fits.length,12);
  assert(panel.fits.every(r=>r.through<r.from));assert.equal(panel.fits[0].train,480);
  const first=panel.calls[0].day;
  const alt=bars.map(b=>b.session===first?{...b,close:b.close>b.open?99:101}:b);
  const saved=structuredClone(panel);
  const s=crossScores(panel,bars,alt);
  assert.equal(s.canReview,false);assert.deepEqual(s.different,[first]);assert.deepEqual(panel,saved);
  assert.equal(s.marketHistory.overall.ties,panel.calls.filter(r=>dates.indexOf(r.day)%17===0).length);
  const html=renderClosingCross({comparisons:[s]});
  assert.match(html,/0 of 1 qualified/);assert.match(html,/QQQ\*/);
  assert(html.includes("<td>"+s.marketHistory.overall.augmented.hits+"</td>"));
  assert(!html.includes(String(panel.calls[0].augmented)));
  assert.throws(()=>crossScores({...panel,calls:panel.calls.slice(1)},bars,alt));
  assert.throws(()=>crossScores(panel,bars.slice(2),alt));
});
test("block resampling keeps a short final block and rejects invalid score arrays",()=>{
  assert.equal(crossLowerBound(Array(691).fill(.125)),.125);
  assert.equal(crossLowerBound(Array(21).fill(-.5)),-.5);
  assert.throws(()=>crossLowerBound([NaN,...Array(20).fill(1)]));
});

test("missing or incomplete owner evidence cannot show results",async()=>{
  assert.equal(renderClosingCross(await privateCrossReview("absent-private-root")),"");
  assert.match(renderClosingCross("review"),/withheld/);
  assert.doesNotMatch(renderClosingCross("review"),/table|correct calls/);
});
