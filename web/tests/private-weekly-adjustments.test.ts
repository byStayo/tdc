import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderWeeklyAdjustments, weeklyAdjustments } from "../lib/consensus/private-weekly-adjustments.ts";

test("a missing dividend comparison is absent and a changed receipt displays no results", async t => {
  const root = await mkdtemp(join(tmpdir(), "weekly-basis-"));
  t.after(() => rm(root, { recursive:true, force:true }));
  const folder = join(root, ".consensus/private-research");
  await mkdir(folder,{recursive:true});
  assert.equal(renderWeeklyAdjustments(await weeklyAdjustments(root)), "");
  await writeFile(join(folder,"weekly-adjustments-2026-12-15.json"),
    JSON.stringify({data:{reports:[{fund:"test"}]},files:{}}),{mode:0o600});
  const result = await weeklyAdjustments(root);
  assert.equal(result, "review");
  assert.doesNotMatch(renderWeeklyAdjustments(result), /<table|test/);
});

test("the dividend table keeps payments, matched endpoints and ex-date timing distinct", () => {
  const report = renderWeeklyAdjustments([{fund:"SPY",fields:100,splitMatches:99,contractOpens:20,
    contractCloses:21,exAfterFirstSession:3,sameAdjustmentAcrossExDate:2,
    current:4,currentStepMatches:3,earlier:1,earlierStepMatches:1}]);
  assert.match(report, /99 of 100/);
  assert.match(report, /<td>4 \/ 5<\/td>/);
  assert.match(report, /<td>41 \/ 100<\/td>/);
  assert.match(report, /In 2 of 3 weeks/);
});
