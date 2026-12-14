import test from "node:test";
import assert from "node:assert/strict";
import {
  additionBound, additionScreen, checkTraining, predictStep, steps, type TrainingComparison,
} from "../lib/consensus/family-additions.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";

function sample(): TrainingComparison[] {
  return RANGE_FUNDS.map((fund, i) => ({
    fund, rows: Array.from({ length: 165 }, (_, n) => {
      const d = new Date(Date.UTC(2024, 0, 1 + n)).toISOString().slice(0, 10);
      return {
        id: fund + ":" + d, issuedAt: d + "T12:00:00.000Z", labelKnownAt: d + "T20:00:00.000Z", engineVersion: "fixture",
        up: (n + i) % 3 === 0 ? 0 : 1, features: Array.from({ length: 15 }, (_, k) => Math.sin(n + k * i))
      };
    })
  }));
}

test("all five funds need identical date keys, labels known after issue and one complete training cohort", () => {
  checkTraining(sample());
  const changes: ((a: TrainingComparison[]) => void)[] = [
    a => a[2].rows.pop(), a => a.reverse(), a => a[3].rows.push(a[4].rows[0]), a => a[2].rows[65].features.pop(),
    a => a[0].rows[12].features[3] = NaN, a => a[3].rows[5].issuedAt = a[3].rows[4].issuedAt,
    a => a[1].rows[22].id = a[3].rows[22].id, a => a[4].rows[60].labelKnownAt = a[4].rows[60].issuedAt,
    a => a[3].rows[14].engineVersion = "other", a => a[2].rows.forEach(r => { r.up = 1; }),
    a => a[0].rows[9].issuedAt = a[0].rows[9].issuedAt.replace("12:00", "12:01"),
  ];
  for (const alter of changes) { const group = sample(); alter(group); assert.throws(() => checkTraining(group)); }
});

test("test labels and later readings cannot influence earlier probabilities or the training standardization", () => {
  for (const start of steps) {
    const { rows } = sample()[2];
    const before = predictStep(rows, start, [0, 1, 2, 14]);
    for (const r of rows.slice(start)) r.up = r.up ? 0 : 1;
    assert.deepEqual(predictStep(rows, start, [0, 1, 2, 14]), before);
    for (const r of rows.slice(start + 1)) r.features[14] = 1e9;
    assert.equal(predictStep(rows, start, [0, 1, 2, 14]).probabilities[0], before.probabilities[0]);
    rows[start - 1].labelKnownAt = rows[start].issuedAt;
    assert.throws(() => predictStep(rows, start, [0, 1, 2]), /Later labels/);
  }
});

test("an early constant is assigned zero weight and prevents qualification even when it changes later", () => {
  const { rows } = sample()[2];
  rows.slice(0, 65).forEach(s => s.features[5] = 0.1);
  const extended = predictStep(rows, 65, [0, 1, 2, 5]);
  assert.equal(extended.variation, false);
  assert.deepEqual(extended.probabilities, predictStep(rows, 65, [0, 1, 2]).probabilities);
  for (const bad of [[0, 1, 3], [0, 1, 2, 1], [0, 1, 2, 15], [0, 1, 2, 4.5]]) assert.throws(() => predictStep(rows, 65, bad));
});

test("the block resampling unit is the shared date, including across the seam", () => {
  assert.throws(() => additionBound(Array(500).fill(0)));
  assert.throws(() => additionBound([...Array(99).fill(0), NaN]));
  assert.equal(additionBound(Array(100).fill(.125)), .125);
  assert.equal(additionBound(Array.from({ length: 100 }, (_, i) => i % 2 ? .25 : -.25)), 0);
  const spike = Array.from({ length: 100 }, (_, j) => j < 5 || j > 94 ? -1 : 0);
  assert.ok(additionBound(spike) < -.10);
});

test("strict effect size, all three lower bounds, timing and variation are necessary", () => {
  const wins = [1, 1, 1, 1, 0], gains = Array.from({ length: 3 }, () => ({ gain: .011, lower: .001 }));
  assert.ok(additionScreen(true, wins, gains));
  assert.ok(!additionScreen(false, wins, gains));
  assert.ok(!additionScreen(true, wins.slice(1), gains));
  assert.ok(!additionScreen(true, [1, 1, 1, -1, 0], gains));
  assert.ok(!additionScreen(true, wins, gains.slice(0, 2)));
  for (const row of [{ gain: .01, lower: .001 }, { gain: .012, lower: 0 }, { gain: Infinity, lower: 1 }]) {
    assert.ok(!additionScreen(true, wins, [...gains.slice(0, 2), row]));
  }
});
