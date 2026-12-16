import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateAdditionStatus, renderAdditions, additionStyles, type PrivateAdditions } from "../lib/consensus/private-addition-status.ts";

test("an absent study is omitted and unverified outputs are withheld as a unit", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-additions-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(renderAdditions(await privateAdditionStatus(root)), "");
  const dir = join(root, ".consensus/private-research/family-additions-v1");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  assert.equal(await privateAdditionStatus(root), "review");
  for (const name of ["comparison", "predictions"]) await writeFile(join(dir, name + ".json"), '{"views":[{"name":"OTHER"}]}', { mode: 0o600 });
  await symlink("comparison.json", join(dir, "inputs.json"));
  assert.equal(await privateAdditionStatus(root), "review");
  await rm(join(dir, "inputs.json"));
  await writeFile(join(dir, "inputs.json"), "{}", { mode: 0o600 });
  const out = renderAdditions(await privateAdditionStatus(root));
  assert.match(out, /Recheck the saved inputs/);
  assert.doesNotMatch(out, /OTHER|passed|figure|radio/);
});

function synthetic(): Exclude<PrivateAdditions, string | null> {
  const windows = ([65, 85, 105, 125, 145] as const).map(trained => ({ trained, through: "2024-06-03", first: "2024-06-04", last: "2024-06-28" }));
  const controls = [
    { name: "frequency" as const, brier: .25, hits: 60 },
    { name: "three" as const, brier: .26, hits: 55 },
    { name: "coin" as const, brier: .25, hits: 42 },
  ];
  const first = {
    name: "premarket" as const, brier: .2599958, hits: 56, variation: true, folds: [-.003, .0011, .002, .002, -.002079],
    fixed: 10, spoiled: 9, clears: false, gains: controls.map(c => ({ control: c.name, gain: c.brier - .2599958, lower: -.02 }))
  };
  const last = {
    ...first, name: "combined" as const, brier: .27, hits: 55, fixed: 4, spoiled: 4,
    variation: false, folds: [-.01, -.01, -.01, -.01, -.01], gains: controls.map(c => ({ control: c.name, gain: c.brier - .27, lower: -.03 }))
  };
  return {
    dates: 100, windows, tests: 234, draws: 100000, views: [
      { scope: "TLT", count: 100, controls, models: [first, last] },
      { scope: "QQQ", count: 100, controls, models: [last] },
    ]
  };
}

test("the baseline is found by name and direction changes remain separate from probability gains", () => {
  const out = renderAdditions(synthetic());
  assert.match(out, /TLT · 55 of 100 correct/);
  assert.match(out, /1 of 1 individual additions reduced/);
  assert.match(out, /0 of 2 comparisons passed/);
  assert.match(out, /10 fixed · 9 spoiled/);
  assert.match(out, /3\/5 periods/);
  assert.match(out, /add-positive"><span class="add-sr">Gain <\/span>\+0.000004/);
  assert.match(out, /add-negative"><span class="add-sr">Gain <\/span>−0.010000/);
  assert.match(out, /Training rate<\/th>\s*<td>−0.009996<\/td><td>−0.020000/);
  assert.match(out, /At least one training period lacked variation/);
  assert.doesNotMatch(out, /<script|<iframe|https?:|file:|onclick|inputs\.json|\/Users\//i);
});

test("only one chart starts selected and the six fund controls work offline", () => {
  const sample = synthetic();
  sample.views = (["all", "SPY", "QQQ", "IWM", "DIA", "TLT"] as const).map(scope => ({ ...sample.views[0], scope }));
  const out = renderAdditions(sample);
  assert.equal(out.match(/ checked/g)?.length, 1);
  assert.equal(out.match(/<figure>/g)?.length, 6);
  assert.equal(out.match(/class="add-breakdown"/g)?.length, 12);
  for (const { scope } of sample.views) {
    assert.ok(out.includes(`id="add-${scope}" aria-controls="add-view-${scope}"`));
    assert.ok(out.includes(`<label for="add-${scope}">`));
    assert.ok(out.includes(`id="add-view-${scope}" role="region"`));
    assert.ok(additionStyles.includes(`#add-${scope}:checked ~ #add-view-${scope}`));
  }
});

test("the offline price comparison uses the original three controls and all matched fund scopes", () => {
  const first = synthetic(), next = synthetic();
  next.views[0].models[1].hits = 45;
  const output = renderAdditions(first, {
    original: { comparison: "a", scores: "b", summary: first }, alternate: { scores: "c", summary: next },
    sources: [{ fund: "TLT", dates: 165, changes: 6, laterChanges: 3,
      exactOpen: 89, exactClose: 91, withinOpen: 120, withinClose: 160, technicalChanges: 10 }],
    predictions: [{ fund: "TLT", controls: [0, 2, 0], models: [{ name: "combined", changes: 7 }] }]
  });
  assert.match(output, /changed 7 of 100 predictions/);
  assert.match(output, /outcome changed on 3/);
  assert.match(output, /Three inputs<\/th><td>55<\/td><td>55<\/td>/);
  assert.match(output, /All 15 inputs<\/th><td>55<\/td><td>45<\/td>/);
  assert.match(output, /New source · TLT · 45 of 100/);
  assert.match(output, /<td>120<\/td><td>160<\/td><td>159<\/td>/);
  assert.equal(output.match(/model sensitivity"/g)?.length, 2);
  assert.doesNotMatch(output, /<script|<iframe|https?:|file:|onclick|inputs\.json|\/Users\//i);
  assert.doesNotMatch(renderAdditions(first, "review"), /model sensitivity|Trading-Commodity/);
});
