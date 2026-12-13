import assert from "node:assert/strict";
import test from "node:test";
import { exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import type { PriceEvidence } from "../lib/consensus/evaluation.ts";
import {summarizeSelection,recordKey} from "../lib/consensus/price-selection.ts";
import { priceDependencies, checkedPriceGaps, summarizePriceGaps, type PendingPriceWindow } from "../lib/consensus/price-gaps.ts";

const days = ["2026-11-23","2026-11-24","2026-11-25","2026-11-27","2026-11-30"];
const at = "2026-11-30T21:00:00.000Z";
const source = (dates: string[]): PriceEvidence => ({
  instrument:"QQQ", source:"https://private.invalid", adjustment:"total-return-adjusted", expectedSessions:days,
  sessions:dates.map(session => ({ ...exchangeSession(session)!, open:1234.5678, close:7654.321 })),
});
const weekly = (sources: PriceEvidence[]): PendingPriceWindow => ({
  instrument:"QQQ", issuedAt:"2026-11-23T12:00:00.000Z", horizon:"weekly", sources,
});
const holiday = { ...weekly([]), issuedAt:"2026-11-26T12:00:00.000Z", horizon:"daily" } as const;

test("one early close can block repeated issues and multiple horizons without leaking bars", () => {
  const p = source(days.filter(d => d !== "2026-11-27"));
  const rows = summarizePriceGaps([holiday, weekly([p]), {...weekly([p]),issuedAt:"2026-11-23T12:13:00.000Z"},
    {...holiday,issuedAt:at}, {...weekly([p]), horizon:"monthly"}], at);
  const ref = Object.fromEntries(rows.map(row=>[row.instrument,row.due]));
  const checked = checkedPriceGaps(rows,ref,at)!;
  assert.equal(checked.records,1);
  assert.deepEqual(checked.rows.find(r=>r.instrument==="QQQ"), {
    instrument:"QQQ", due:3, windowReview:0, missing:[{session:"2026-11-27",affected:3}],
  });
  assert.doesNotMatch(JSON.stringify(rows),/1234|7654|private|source|open|close/i);
  assert.equal(summarizePriceGaps([holiday],"2026-11-27T17:59:59.999Z")[1].due.daily,0);
  assert.equal(summarizePriceGaps([holiday],"2026-11-27T18:00:00.000Z")[1].due.daily,1);
});

test("two partial providers and unconfirmed holding periods stay in review", () => {
  const full = { ...source(days), confirmedHoldingPeriods:{weekly:[],monthly:[]} };
  const rows = summarizePriceGaps([weekly([source(days.slice(0,3)), source(days.slice(3))]), weekly([full])],at);
  assert.equal(rows[1].windowReview,2);
  assert.deepEqual(rows[1].missing,[]);
  assert.equal(rows[1].due.weekly,2);
  const none = summarizePriceGaps([weekly([{...full,instrument:"SPY"}])],at);
  assert.deepEqual(none[1].missing.map(r => r.session),days);
});

test("roadmap rejects drift, future dates, injected fields and duplicate days", () => {
  const report = () => summarizePriceGaps([weekly([])],at);
  const ref = Object.fromEntries(report().map(row=>[row.instrument,row.due]));
  assert.equal(checkedPriceGaps(undefined,ref,at),null);
  assert.equal(checkedPriceGaps(report(),ref,at)!.records,5);
  const a = report(); a[1].due.weekly++;
  const b = report(); b[1].missing[4].session="2026-12-01";
  const c = report(); Object.assign(c[1].missing[0],{price:32});
  const d = report(); d[1].missing[1].session=days[0];
  const e = report(); e[1].missing[2].affected=2;
  for (const rows of [a,b,c,d,e,report().slice(1)]) assert.throws(() => checkedPriceGaps(rows,ref,at));
});

test("count a forecast only once when it needs several dates, keeping the funds independent",()=>{
  const common=source(days.filter(d=>d!==days[3]&&d!==days[4]));
  const inputs:PendingPriceWindow[]=[holiday,{...holiday,instrument:"TLT"},weekly([common]),{...weekly([common]),issuedAt:"2026-11-23T13:00:00.000Z"}];
  const rows=summarizePriceGaps(inputs,at);
  const ref=Object.fromEntries(rows.map(row=>[row.instrument,row.due]));
  const report=checkedPriceGaps(rows,ref,at);
  const ids=inputs.map((d,i)=>({id:String(i),issuedAt:d.issuedAt}));
  const pending=inputs.map(({instrument,horizon},i)=>({snapshotId:String(i),instrument,horizon}));
  const groups=priceDependencies(report,pending,ids,at)!;
  assert.equal(groups.length,3);
  assert.doesNotMatch(JSON.stringify(groups),/private|source|open|close|issued|snapshot/i);
  const pick=(...keys:string[])=>summarizeSelection(groups,new Set(keys));
  const a=recordKey("QQQ",days[3]),b=recordKey("QQQ",days[4]),c=recordKey("TLT",days[3]);
  assert.equal(pick().total,4);
  assert.equal(pick().one,2);
  assert.equal(pick(a).singles.get(a),1);
  assert.equal(pick(a).covered,1);
  assert.equal(pick(a).partial,2);
  assert.equal(pick(a,c).covered,2);
  assert.equal(pick(a,b).covered,3);
  assert.equal(pick(a,b).partial,0);
  assert.deepEqual(pick(c,b,a).horizons,{daily:2,weekly:2,monthly:0});
  assert.throws(()=>priceDependencies(report,pending.concat(pending),ids,at),/Invalid/);
  assert.throws(()=>priceDependencies(report,pending.slice(1),ids,at),/Overdue/);
  assert.throws(()=>priceDependencies(report,pending,ids.slice(1),at),/Invalid/);
  assert.equal(priceDependencies(report,undefined,ids,at),null);
  assert.equal(priceDependencies(null,pending,ids,at),null);
  rows[1].missing[0].affected--;
  assert.equal(priceDependencies(checkedPriceGaps(rows,ref,at),pending,ids,at),null);
});
