import assert from "node:assert/strict";
import test from "node:test";
import { extendedResearchSessions } from "../lib/consensus/extended-research-calendar.ts";
import { pairSettlement, screenSettlement, settlementInputs, settlementMovement, type SettlementInputs, type SettlementPeriod } from "../lib/consensus/settlement-study.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";

const five = (v: number) => ({ SPY: v, QQQ: v, IWM: v, DIA: v, TLT: v });
const days = extendedResearchSessions("2021-01-04", "2021-06-30");
const cases = days.map((session, i) => ({ key: String(i), session, movement: five(i % 2 ? -1 : 1), prior: five(i % 2 ? 1 : -1), outcome: five(1 - i % 2) }));

test("full dates move jointly in the 18 frozen comparisons", () => {
  const a = screenSettlement(cases);
  assert.equal(a.boundIndex, 27);
  assert.deepEqual(screenSettlement(cases), a);
  assert.ok(a.results.every(row => row.hits === row.labels && row.replicate));
  assert.ok(a.results[5].comparisons.every((col, i) => col.lower === a.results[0].comparisons[i].lower));
  assert.equal(a.labels, 5 * days.length);
  assert.ok(screenSettlement(cases.slice(0, 119)).results.every(row => !row.replicate));
});

test("ties abstain and still contribute coin loss", () => {
  const a = screenSettlement(cases.map(c => ({ ...c, movement: five(0) })));
  assert.ok(a.results.every(row => !row.replicate && row.calls === 0 && row.brier === .25 && row.comparisons[0].gain === 0));
  assert.throws(() => screenSettlement([...cases, cases[0]]), /ordered/);
  assert.throws(() => screenSettlement([{ ...cases[0], session: "2026-11-27" }]), /ordered/);
  assert.throws(() => screenSettlement([{ ...cases[0], prior: five(2) }]), /ordered/);
});

test("complete matched controls include the session on the other side of the year", () => {
  const inputs = { entries: [{ session: "2022-01-03", key: "202112a", prior: "2021-12-31", movement: five(1) }] } as SettlementInputs;
  const cohorts = RANGE_FUNDS.map(fund => ({
    fund, prices: [
      { session: "2022-01-03", open: 1, close: 1 }, { session: "2021-12-31", open: 2, close: 1 }
    ]
  }));
  const [entry] = pairSettlement(inputs, cohorts);
  assert.deepEqual(entry.outcome, five(0));
  assert.deepEqual(entry.prior, five(-1));
  cohorts[4].prices.pop();
  assert.throws(() => pairSettlement(inputs, cohorts), /TLT 2021-12-31/);
  assert.throws(() => pairSettlement(inputs, [...cohorts, cohorts[0]]), /Duplicate/);
});

function series(): SettlementPeriod[] {
  return Array.from({ length: 139 }, (_, i) => {
    const year = 2021 + Math.floor(i / 24), month = String(1 + Math.floor(i % 24 / 2)).padStart(2, "0");
    const day = year + "-" + month + "-" + (i % 2 ? "28" : "14");
    const nominal = new Date(Date.parse(day) + 16 * 86400000).toISOString().slice(0, 10);
    return {
      key: year + month + (i % 2 ? "b" : "a"), sha256: "a".repeat(64), source: "fixture", retrievedAt: "", lastModified: "", memberDate: day,
      records: 7000, dates: Array(7).fill(day), nominal, availableEstimate: nominal,
      funds: Object.fromEntries(RANGE_FUNDS.map(f => [f, { shares: [i], median: i }])) as SettlementPeriod["funds"]
    };
  });
}
test("never use a revision from the future or skip a half", () => {
  const input = series();
  const normal = settlementInputs(input);
  assert.ok(normal.entries.length >= 120);
  assert.deepEqual(settlementMovement(input[1], input[0]), five(-1));
  assert.ok(normal.entries.every(e => e.session > e.release && e.session > e.prior && e.session < "2026-11-03"));
  input[25].availableEstimate = "2025-01-10";
  const late = settlementInputs(input);
  assert.equal(late.excluded.filter(e => e.reasons.includes("superseded") && e.reasons.includes("same-entry")).length, 2);
  input[25].availableEstimate = "2026-11-04";
  assert.ok(settlementInputs(input).excluded.find(e => e.key === input[26].key)?.reasons.includes("after-boundary"));
  assert.throws(() => settlementInputs(input.slice(1)), /consecutive/);
  input[25] = input[23];
  assert.throws(() => settlementInputs(input), /consecutive/);
});

import { renderSettlement, settlementReview } from "../lib/consensus/private-settlement.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { durableJSON } from "../lib/publication-storage.ts";

test("historical settlement outcomes require the independently verified replay",async t=>{
  const root=await mkdtemp(join(tmpdir(),"settlement-test-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal(renderSettlement(await settlementReview(root)),"");
  await durableJSON(join(root,".consensus/private-research/sec-failures-v1/report.json"),{results:["unverified"]});
  const html=renderSettlement(await settlementReview(root));
  assert.match(html,/Recheck/);
  assert.doesNotMatch(html,/unverified|<table/);
});
