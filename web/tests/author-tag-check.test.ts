import assert from "node:assert/strict";
import { test } from "node:test";
import { authorTagCheck, checkedAuthorTags, shuffledTailPpm, TAG_CHECK_START } from "../lib/consensus/author-tag-check.ts";

const cutoff = "2026-12-15T14:30:00.000Z";
const end = Date.parse(cutoff);

test("the fixed language check requires both reference classes and discards older opinions", () => {
  const counter = authorTagCheck(cutoff);
  const start = Date.parse(TAG_CHECK_START);
  for (let i = 0; i < 10; ++i) {
    counter.add(start, "upward", "downward");
    counter.add(end + 1, "upward", "downward");
    counter.add(end, "mixed", "downward");
    counter.add(end, "unclassified", "downward");
    counter.add(start + 1, "upward", "upward");
    if (i !== 9) counter.add(end, "downward", "downward");
  }
  assert.equal(counter.finish(), null);
  counter.add(end,"downward","downward");
  const check = counter.finish()!;
  const reference = {covered:20, matched:20, majority:10};
  const report = checkedAuthorTags(check, cutoff, reference)!;
  assert.equal(report.fromExclusive, TAG_CHECK_START);
  assert.equal(report.balancedAgreementPct, 100);
  assert.equal(report.authors, 20);
  assert.equal(report.shuffleTailUpperPpm, 6);
  assert.equal(checkedAuthorTags(check, TAG_CHECK_START, reference), null);
  assert.equal(checkedAuthorTags(check, cutoff, {...reference, majority:11}), null);
  assert.equal(checkedAuthorTags(check, cutoff, {...reference, matched:19}), null);
  assert.equal(checkedAuthorTags(check, cutoff, null), null);
  assert.equal(checkedAuthorTags({...check, up:{...check.up, matched:9}},cutoff,reference),null);
  assert.equal(checkedAuthorTags({...check, ...{bio:"unwanted"}},cutoff,reference),null);
});

test("an always-bullish reading can match the majority yet has 50% balanced agreement", () => {
  const at = "2026-12-17T15:00:00.000Z";
  const stop = Date.parse(at);
  const comparison = authorTagCheck(at);
  for (let i = 0; i < 50; ++i) {
    comparison.add(stop - 86_400_000, "downward", "downward");
    comparison.add(stop - 86_399_999, "upward", i < 40 ? "upward" : "downward");
  }
  const report = checkedAuthorTags(comparison.finish(), at, {covered:55,matched:43,majority:42})!;
  assert.equal(report.authors,50);
  assert.equal(report.matched,40);
  assert.equal(report.majority,40);
  assert.equal(report.bullish.recallPct,100);
  assert.equal(report.bearish.recallPct,0);
  assert.equal(report.balancedAgreementPct,50);
  assert.equal(report.shuffleTailUpperPpm,1_000_000);
});

// Expected values from direct Python math.comb sums, including the maximum
// five-fund depth. The production routine uses a ratio recurrence.
test("fixed-margin tail includes ties, never returns zero and treats the two sides symmetrically", () => {
  for (const [a,b,x,y,tail] of [
    [10,10,10,10,6], [10,10,0,0,1_000_000], [10,10,5,5,671860],
    [12,17,8,13,25761], [11,10,6,4,755061], [1200,1200,601,602,467464],
    [240,211,159,81,177168], [24,12,24,0,1_000_000], [69,13,33,8,377638], [1200,1200,1200,1200,1]
  ]) {
    const up = {authors:a, matched:x}, down = {authors:b, matched:y};
    assert.equal(shuffledTailPpm(up,down), tail);
    assert.equal(shuffledTailPpm(down,up), tail);
  }
  assert.throws(() => shuffledTailPpm({authors:10,matched:11}, {authors:11,matched:0}));
  assert.throws(() => shuffledTailPpm({authors:2201,matched:0}, {authors:200,matched:0}));
});
