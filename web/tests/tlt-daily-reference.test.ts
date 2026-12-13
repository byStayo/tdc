import assert from "node:assert/strict";
import test from "node:test";
import { compareTltDaily } from "../scripts/check-tlt-daily-reference.ts";

const days = ["2026-11-24", "2026-11-25", "2026-11-27", "2026-11-30", "2026-12-01"];
const rows = days.map(session => ({ session, open: 100, close: 101 }));
const from = days[0], through = days[4];
const issuer = { capturedAt: "2026-12-01T21:01:00.000Z", cash: [
  { session: "2026-11-02", amount: 0.1 }, { session: through, amount: 0.5 },
] };

test("a full TLT numerical match preserves auction and independent control gaps", () => {
  const report = compareTltDaily(from, through, rows, rows, issuer);
  assert.equal(report.withinLimits, 5);
  assert.equal(report.settlement, false);
  assert.equal(report.independentSplitCheck, false);
  assert.equal(report.listingCheck, false);
  assert.deepEqual(report.missingAuction, ["2026-11-27"]);
  assert.deepEqual(report.exDates, [through]);
  assert.equal(report.cashOnlyFiveSessionWindows, 1);
  assert.ok(!JSON.stringify(report).includes('"close":'));
});

test("flags opening, closing, direction, and prior cash basis failures without averaging", () => {
  const ref = structuredClone(rows);
  ref[0].open += 0.04;
  ref[1].close += 0.16;
  ref[3].close -= 0.3;
  ref[4].close = 99;
  const report = compareTltDaily(from, through, rows, ref, issuer);
  assert.deepEqual(report.mismatches, [days[0], days[1], days[3], through]);
  assert.equal(report.directionMatches, 4);
  assert.deepEqual(report.priorCloseDifferences, [through]);
  assert.deepEqual(report.cashWindowDifferences, [through]);
});

test("refuses incomplete dates, missing prior close, invalid prices, and premature issuer evidence", () => {
  assert.throws(() => compareTltDaily(from, through, rows, rows.slice(1), issuer), /every dated/);
  assert.throws(() => compareTltDaily(from, through, rows, rows.toReversed(), issuer), /every dated/);
  assert.throws(() => compareTltDaily(from, through, rows, rows, { ...issuer, cash: [{ session: from, amount: 0.1 }] }), /prior close/);
  assert.throws(() => compareTltDaily(from, through, rows, [{...rows[0], open: NaN}, ...rows.slice(1)], issuer), /price/);
  assert.throws(() => compareTltDaily(from, through, rows, rows, { ...issuer, capturedAt: "2026-12-01T21:00:00.000Z" }), /post-close/);
});

test("cash-only comparison applies the issuer payment before checking five-session direction", () => {
  const a = structuredClone(rows), b = structuredClone(rows);
  a[4].close = 99.55;
  b[4].close = 99.45;
  const result = compareTltDaily(from, through, a, b, issuer);
  assert.equal(result.directionMatches, 5);
  assert.equal(result.withinLimits, 5);
  assert.deepEqual(result.cashWindowDifferences, [through]);
});
