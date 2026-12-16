import assert from "node:assert/strict";
import test from "node:test";
import { compareDecemberPriceTapes as compare, EOD_REVIEW_DAYS as days } from "../lib/consensus/december-price-review.ts";

const sample = () => {
  const raw = days.map((session,i) => ({ session,open:100+i,close:100.5+i }));
  return { raw, splits:structuredClone(raw) };
};
const cash = [{session:"2026-12-01",amount:0.4}];

test("fixed review keeps the early close, previous cash session and every adjusted window without outputting returns", () => {
  const r = compare("TLT",sample(),sample(),cash);
  assert.equal(r.checked,21);
  assert.equal(r.dailyAgreement,21);
  assert.equal(r.regularWithinLimits,20);
  assert.deepEqual(r.earlyCloseNeedsExecutionProof,["2026-11-27"]);
  assert.equal(r.weekly.agreeing,17);
  assert.equal(r.weekly.withShortSession,5);
  assert.equal(r.monthly.withinLimits,1);
  assert.deepEqual(r.cashChecks,[{ session:"2026-12-01",verified:true }]);
  assert.doesNotMatch(JSON.stringify(r),/"(?:open|close|amount|volume|up|down|return|prediction|outcome)"/);
});

test("any missing, duplicate, invalid or shifted day stops the entire fund check", () => {
  for (const basis of ["raw","splits"] as const) {
    for (const replacement of [ { session:"2026-11-12" },{ open:0 },{ close:NaN } ]) {
      const a = sample();
      Object.assign(a[basis][1],replacement);
      assert.throws(() => compare("QQQ",a,sample(),[]),/Incomplete/);
    }
    const b = sample();
    b[basis].pop();
    assert.throws(() => compare("SPY",sample(),b,[]),/Incomplete/);
  }
  for (const actions of [[...cash,...cash],[{session:days[0],amount:2}],[{session:days[4],amount:-2}]])
    assert.throws(() => compare("TLT",sample(),sample(),actions),/ex-dates/);
});

test("split-only, regular open and closing mismatches stay visible, including when both returns have the same sign", () => {
  const a = sample(), b = sample();
  a.splits[1].close += 0.001;
  b.splits[2].open += 0.001;
  a.splits[4].open = a.raw[4].open += 0.04;
  b.splits[5].close = b.raw[5].close += 0.2;
  const result = compare("DIA",a,b,[]);
  assert.deepEqual(result.exceptions.map(r => r.disagreement),[
    ["sample_share_basis"],["reference_share_basis"],["open"],["close"],
  ]);
  assert.equal(result.dailyAgreement,21);
  assert.equal(result.monthly.agreeing,1);
  assert.equal(result.monthly.withinLimits,0);
});

test("a tiny sign flip or a pre-dividend disagreement near the payment blocks the affected windows", () => {
  const a = sample(), b = sample();
  b.splits[1].close = b.raw[1].close = 101.001;
  a.splits[1].close = a.raw[1].close = 100.999;
  const prior = days.indexOf(cash[0].session)-1;
  a.splits[prior].close = a.raw[prior].close += 0.09;
  const result = compare("TLT",a,b,[{ ...cash[0],amount:0.16 }]);
  assert.deepEqual(result.exceptions.map(r => r.disagreement),[["direction"],["ex_date_basis"]]);
  assert.equal(result.cashChecks[0].verified,false);
  assert.equal(result.monthly.withinLimits,0);
});
