import assert from "node:assert/strict";
import test from "node:test";
import { archiveCoverage } from "../scripts/check-community-archive.ts";
import { MINIMUM_PARTICIPANTS as minimum } from "../lib/consensus/bluesky.ts";

const cutoff = Date.parse("2026-12-14T07:21:56.242Z");
const day = 86_400_000;
const hidden = { authors: null, explicit: null };
const eligible = { authors: minimum, explicit: minimum };
const author = (i: number) => i.toString(16).padStart(64, "0");
const make = (sentence: string, age = 1) => Array.from({ length: minimum }, (_, i) =>
  ({ author: author(i), id: String(10000 + i), at: cutoff - age, text: sentence + " Sample " + i }));
const first = (rows: ReturnType<typeof make>) => archiveCoverage(rows, cutoff)[0];

test("one independent explicit view per author and ETF, with no text or identifiers in output", () => {
  const tickers = ["SPY", "QQQ", "IWM", "DIA", "TLT"];
  const rows = tickers.flatMap((symbol, j) => make("$" + symbol + (j % 2 ? " will fall." : " will rise."))
    .map(row => ({ ...row, id: String(j + 1) + row.id })));
  const actual = archiveCoverage([...rows, ...rows], cutoff);
  assert.deepEqual(actual, tickers.map(fund => ({
    fund, lastDay: eligible, lastMonth: eligible, archive: eligible, includingIndex: eligible,
  })));
  const s = JSON.stringify(actual);
  assert(!s.includes("Sample") && !s.includes(rows[0].id) && !s.includes(rows[0].author));
});

test("date windows are half open and end at the consent snapshot", () => {
  const check = (age: number) => first(make("$SPY will rise.", age));
  assert.deepEqual(check(day).lastDay, eligible);
  assert.deepEqual(check(day + 1).lastDay, hidden);
  assert.deepEqual(check(30 * day).lastMonth, eligible);
  assert.deepEqual(check(30 * day + 1).lastMonth, hidden);
  assert.deepEqual(check(30 * day + 1).archive, eligible);
  for (const age of [0, -1, NaN, Number.MAX_SAFE_INTEGER]) assert.throws(() => check(age));
  const rows = make("$SPY will rally.");
  assert.throws(() => first([...rows, { ...rows[0], author: author(34) }]));
  assert.throws(() => first([{ ...rows[0], author: "raw-name" }]));
});

test("duplicates, ambiguous assets, reposts, replies, syndication and multiple funds cannot fill a cohort", () => {
  const rows = make("$SPY will rise.", 2);
  assert.deepEqual(first(rows.slice(1)).lastDay, hidden);
  assert.deepEqual(first(rows.map(r => ({ ...r, author: author(1) }))).lastDay, hidden);
  assert.deepEqual(first(rows.map(r => ({ ...r, text: "$SPY will rise. https://example.org/" + r.id }))).lastDay, hidden);
  for (const text of ["$DIA oracle tokens will rise.", "$SPY.US will rise.", "$SPY and $IWM will fall.",
    "RT $SPY will rise.", "@investor $SPY will rise.", "$SPY will rise. via @desk", "$SPY https://x.com/desk/status/123"]) {
    for (const result of archiveCoverage(make(text), cutoff)) assert.deepEqual(result.includingIndex, hidden);
  }
  const changed = [...rows, { ...rows[0], text: "$SPY could rise.", id: "5000", at: cutoff - 1 }];
  assert.deepEqual(first(changed.toReversed()).lastDay, { authors: minimum, explicit: null });
});

test("an index mention alone cannot qualify as a direct ETF observation", () => {
  for (const symbol of ["S&amp;P 500", "$SPX"]) {
    const row = first(make(symbol + " will rise."));
    assert.deepEqual(row.archive, hidden);
    assert.deepEqual(row.includingIndex, eligible);
  }
});
