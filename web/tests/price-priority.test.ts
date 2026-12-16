import test from "node:test";
import assert from "node:assert/strict";
import { pricePriorities, prioritizePrices } from "../lib/consensus/price-priority.ts";
import { recordKey } from "../lib/consensus/price-selection.ts";
import { summarizePriceGaps } from "../lib/consensus/price-gaps.ts";
import { reviewPriceWindows } from "../lib/consensus/private-price-windows.ts";
import { renderPricePlan } from "../lib/consensus/private-price-render.ts";
import type { HistoryEntry } from "../lib/consensus/types.ts";

type Group = Parameters<typeof prioritizePrices>[0][number];
const dates = ["2026-11-23","2026-11-24","2026-11-25","2026-11-27","2026-11-30","2026-12-01"];
test("the roadmap preserves every held date when early closes are excluded", () => {
  const groups: Group[] = [
    {instrument:"QQQ", horizon:"weekly", sessions:["2026-11-25","2026-11-27"], forecasts:10},
    {instrument:"QQQ", horizon:"daily", sessions:["2026-11-25"], forecasts:2},
    {instrument:"SPY", horizon:"daily", sessions:["2026-11-27"], forecasts:5},
    {instrument:"IWM", horizon:"daily", sessions:["2026-11-25"], forecasts:3}
  ];
  const { best, regular } = pricePriorities(groups);
  assert.deepEqual(best.map(r=>r.forecasts),[5,17,20]);
  assert.deepEqual(regular?.map(r=>r.forecasts),[3,5,5]);
  assert.deepEqual(regular?.at(-1)?.horizons, {daily:5,weekly:0,monthly:0});
  assert.equal(pricePriorities([groups[3]]).regular,null);
  assert.deepEqual(pricePriorities([groups[2]]).regular?.map(r=>r.forecasts),[0,0,0]);
  assert.throws(()=>pricePriorities([{...groups[2],sessions:["2026-11-26"]}]), /Unreviewed/);
});

function exhaustive(groups: Group[], blocked: Set<string>) {
  const keys = Array.from(new Set(groups.flatMap(g => g.sessions.map(day=>recordKey(g.instrument,day))))).sort();
  const actual = prioritizePrices(groups, blocked);
  for (const { limit, keys: selected, forecasts } of actual) {
    let best = 0;
    let fewest = 0;
    for (let mask=0; mask < 2 ** keys.length; mask++) {
      const set = new Set(keys.filter((_,i)=>mask & (1 << i)));
      if (set.size > limit || [...set].some(key=>blocked.has(key))) continue;
      const score = groups.reduce((n,g)=>n + (g.sessions.every(day=>set.has(recordKey(g.instrument,day))) ? g.forecasts : 0), 0);
      if (score > best || (score === best && set.size < fewest)) { best=score; fewest=set.size; }
    }
    assert.equal(forecasts,best);
    assert.equal(selected.length,fewest);
    assert.ok(selected.every(key=>!blocked.has(key)));
  }
  assert.deepEqual(prioritizePrices(groups.slice().reverse(), blocked), actual);
}
test("the best set can beat individual dates even across overlapping periods and funds", () => {
  const groups: Group[] = [
    { instrument:"TLT", horizon:"weekly", sessions: dates.slice(0,3), forecasts:35 },
    { instrument:"TLT", horizon:"monthly", sessions: dates.slice(0,4), forecasts:10 },
    { instrument:"TLT", horizon:"monthly", sessions: dates, forecasts:90 },
    { instrument:"TLT", horizon:"weekly", sessions: dates.slice(2,6), forecasts:15 },
    { instrument:"TLT", horizon:"daily", sessions: dates.slice(4,5), forecasts:1 },
    ...dates.slice(0,4).map(day=>({ instrument:"QQQ" as const, horizon:"daily" as const, sessions:[day], forecasts:8 })),
  ];
  assert.equal(prioritizePrices(groups)[1].forecasts,35);
  for (const blocked of [[],["TLT/2026-11-27","QQQ/2026-11-27"],["TLT/2026-11-24"]])
    exhaustive(groups,new Set(blocked));
  assert.throws(()=>prioritizePrices([...groups, {...groups[0], sessions:[dates[0],dates[2]]}]), /interval/);
  assert.throws(()=>prioritizePrices([{...groups[1], forecasts:0}]), /Invalid/);
});

test("one shared early close counts once per forecast, later closes stay separate", () => {
  const history: HistoryEntry[] = [23,24,27,30].map(d=>({issuedAt:"2026-11-"+d+"T12:00:00.000Z", id:"day"+d,
    engineVersion:"consensus-rules-2.0.0", sha256:"d".repeat(64)}));
  const pending = history.map(h=>({snapshotId:h.id,instrument:"QQQ",horizon:"daily",reason:"example"}));
  // The last issue goes out during Friday trading. Monday is its first possible entry.
  history.at(-1)!.issuedAt="2026-11-27T16:00:00.000Z";
  pending.push({...pending[0],horizon:"weekly"});
  const asOf="2026-11-30T21:00:00.000Z", generatedAt="2026-11-27T18:00:00.000Z";
  const priceGaps=summarizePriceGaps(history.map(h=>({issuedAt:h.issuedAt, instrument:"QQQ",horizon:"daily",sources:[]})),generatedAt);
  const p={generatedAt,pending,priceGaps};
  const review=reviewPriceWindows(history,p,asOf,5)!;
  assert.equal(review.records,3);
  assert.equal(review.dependent,3);
  assert.equal(review.since,2);
  assert.equal(review.best[1].forecasts,3);
  assert.equal(review.regular?.[1].forecasts,2);
  assert.equal(review.windows.filter(w=>w.missing===null).length,2);
  assert.throws(()=>reviewPriceWindows(history,p,asOf,4),/differs/);
  assert.equal(reviewPriceWindows(history,{...p,priceGaps:undefined},asOf,5),null);
  const rendered=renderPricePlan(review,String);
  assert.equal(rendered.match(/class="price-batch"/g)?.length,6);
  assert.match(rendered,/Exclude early closes/);
  assert.match(rendered,/5 distinct fund windows/);
  assert.doesNotMatch(rendered,/day23|example|returnPct|2026-11-27T/);
});

test("when provider eligibility varies the plan withholds exact dependencies",()=>{
  const history=[0,1].map(i=>({issuedAt:"2026-11-23T12:00:0"+i+".000Z",id:"day"+i,
    engineVersion:"consensus-rules-2.0.0",sha256:"d".repeat(64)}));
  const pending=history.map(h=>({snapshotId:h.id,instrument:"QQQ",horizon:"daily",reason:"example"}));
  const generatedAt="2026-11-27T18:00:00.000Z";
  const priceGaps=summarizePriceGaps(history.map(h=>({issuedAt:h.issuedAt, instrument:"QQQ",horizon:"daily",sources:[]})),generatedAt);
  const row=priceGaps.find(r=>r.instrument==="QQQ")!;
  row.missing[0].affected=1;
  row.windowReview=1;
  assert.equal(reviewPriceWindows(history,{generatedAt,pending,priceGaps},generatedAt,2),null);
  row.missing=[];
  row.windowReview=2;
  const plan=reviewPriceWindows(history,{generatedAt,pending,priceGaps},generatedAt,2)!;
  assert.equal(plan.reviewed,2);
  assert.equal(plan.windows[0].editions,2);
  assert.deepEqual(plan.windows[0].missing,[]);
  assert.doesNotMatch(renderPricePlan(plan,String),/price-batch|NaN/);
});
