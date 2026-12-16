import test from "node:test";
import assert from "node:assert/strict";
import { exchangeSession, exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { extendedResearchSessions } from "../lib/consensus/extended-research-calendar.ts";
import { compareTurnoverInputs, turnoverSigns, turnoverRoster, turnoverRows, turnoverFits } from "../lib/consensus/historical-turnover.ts";

const sessions = exchangeSessions("2026-01-01", "2026-11-02");
function observations(offset: number) {
  return extendedResearchSessions("2025-12-10", "2026-11-02")
    .filter(d => d !== (offset ? "2025-12-10" : "2026-01-30"))
    .map((date, i) => ({
      date, callOi: 45, putOi: 12, callVol: 13, putVol: 1 + (i * (offset + 1)) % 23,
      atmIv: .40, atmIv60: .45, atmIv90: .5, iv25p: .44, iv25c: .40, skew25d: .04
    }));
}
const tables = [0, 1, 2, 3, 4].map(i => compareTurnoverInputs(observations(i), observations(i)));
const points = turnoverRoster(tables);
const prices = sessions.map((day, i) => ({ ...exchangeSession(day)!, open: 100, close: 100 + (i % 3) - 1 }));

test("each option observation needs the same contract counts, volatilities, date and order on both receipts", () => {
  const old = observations(0);
  assert.equal(compareTurnoverInputs(old, structuredClone(old)).size, 224);
  for (const key of ["callVol", "putOi", "putVol", "atmIv", "skew25d"] as const) {
    const copy = structuredClone(old);
    copy[0][key] += .1;
    assert.throws(() => compareTurnoverInputs(old, copy), /revised/);
  }
  assert.throws(() => compareTurnoverInputs(old, old.toReversed()), /dates/);
  assert.throws(() => compareTurnoverInputs(old.slice(1), old), /revised/);
  const bad = observations(2); bad[0].callOi = 0;
  assert.throws(() => compareTurnoverInputs(bad, bad));
});

test("the market excludes TLT and keeps the middle quintile and a tied sum neutral", () => {
  assert.deepEqual(turnoverSigns([3, 5, 3, 1, 1]), { funds: [0, -1, 0, 1, 1], market: 0 });
  assert.equal(turnoverSigns([2, 2, 3, 4, 5]).market, 1);
  assert.equal(turnoverSigns([2, 3, 5, 4, 1]).market, -1);
  assert.throws(() => turnoverSigns([1, 2, 3, 4]));
  assert.throws(() => turnoverSigns([1, 2, 3, 4, 6]));
});

test("a missing January 30 is never filled and price histories cannot change the selection", () => {
  assert.equal(points.length, 125);
  assert.equal(points[0].source, "2026-05-05");
  assert.equal(points[0].day, "2026-05-06");
  assert.equal(points.at(-1)?.issuedAt, "2026-11-02T13:00:00.000Z");
  assert.throws(() => turnoverRoster([tables[1], ...tables.slice(1)]), /calendar/);
  assert.throws(() => turnoverRoster(tables.slice(0, 4)), /complete/);
  const late = structuredClone(tables);
  late[1].get("2026-11-02")!.putVol = 5_000_000;
  assert.deepEqual(points, turnoverRoster(late));
});

test("inputs exclude the same day while the outcome counts a flat session as down", () => {
  const rows = turnoverRows("TLT", "fund", points, prices);
  const change = structuredClone(prices);
  change.at(-1)!.close = 100;
  const flat = turnoverRows("TLT", "fund", points, change);
  assert.equal(flat.at(-1)?.up, 0);
  assert.deepEqual(flat.map(r => r.features), rows.map(r => r.features));
  assert.throws(() => turnoverRows("TLT", "market", points, prices));
  assert.throws(() => turnoverRows("SPY", "fund", points, [...prices, prices[0]]));
  assert.throws(() => turnoverRows("DIA", "fund", points, [...prices, { ...prices[0], session: "2026-11-03" }]));
  const wrong = structuredClone(points);
  wrong[4].source = wrong[2].source;
  assert.throws(() => turnoverRows("QQQ", "fund", wrong, prices));
  const delayed = structuredClone(prices); delayed.at(-1)!.closeAt = "2026-11-02T21:05:00.000Z";
  assert.throws(() => turnoverRows("QQQ", "market", points, delayed));
});

test("two models use identical windows and all out-of-sample losses have a same-date control", () => {
  const rows = turnoverRows("SPY", "market", points, prices);
  const { losses, metrics } = turnoverFits(rows);
  assert.deepEqual([metrics.train, metrics.validation, metrics.test], [75, 25, 25]);
  assert.equal(losses.length, 25);
  assert.ok(Math.abs(losses.reduce((s, d) => s + d[0], 0) / 25 - (metrics.control - metrics.combined)) < 1e-10);
  assert.equal(metrics.active, rows.slice(-25).filter(r => r.features[1] !== 0).length);
  assert.throws(() => turnoverFits(rows.slice(1)), /complete/);
  assert.throws(() => turnoverFits(rows.toReversed()), /complete/);
});
