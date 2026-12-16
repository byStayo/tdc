import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateOverseasStatus, renderOverseas, type PrivateOverseas } from "../lib/consensus/private-overseas-status.ts";

test("a missing overseas study is absent, while changed files never display stale results", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-overseas-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(renderOverseas(await privateOverseasStatus(root)), "");
  const dir = join(root, ".consensus/private-international-replay/v1");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  assert.equal(await privateOverseasStatus(root), "review");
  for (const name of ["roster", "comparison"])
    await writeFile(join(dir, name + ".json"), '{"comparisons":[{"fund":"UNTRUSTED"}]}', { mode: 0o600 });
  const view = renderOverseas(await privateOverseasStatus(root));
  assert.match(view, /Check the saved date list/);
  assert.doesNotMatch(view, /UNTRUSTED|figure|passed|script/);
});

test("chart signs, test counts, neutral exclusions and baselines come from distinct fields", () => {
  const calls = { correct: 81, trials: 156, neutral: 4, alwaysUp: 76 };
  const view: PrivateOverseas = {
    proof: { originals: 7, coverage: { openings: 912, available: 910, calendar: 2, twMatches: 900, deMatches: 905, paired: 895, taiwan: 10, germany: 5 } },
    comparisons: (["SPY", "TLT"] as const).map((fund, i) => ({
      fund, n: 895, train: 575, validation: 160, test: 160, trainEnds: "2025-01-04T21:00:00.000Z",
      testStarts: "2025-11-12T13:00:00.000Z", testEnds: "2026-10-30T20:00:00.000Z",
      us: calls, foreign: { ...calls, correct: 62 }, jointCorrect: 88, alwaysUp: 78, weights: [0.2, -0.1],
      brier: i ? .252 : .249, passed: false, calibration: [], clocks: "private-marker", datasets: ["hidden-marker"],
      paired: (["US", "Foreign", "Training", "Even"] as const).map(name => ({ name, brier: .25, improvement: i ? -.002 : .001, lower: -.007 }))
    }))
  };
  const html = renderOverseas(view);
  assert.match(html, /0 of 2 funds passed/);
  assert.match(html, /SPY · Taiwan return/);
  assert.match(html, /TLT · German yields/);
  assert.match(html, /88 \/ 160 correct · 78 always up/);
  assert.match(html, /62\/156<\/td><td>76<\/td><td>4/);
  assert.match(html, /class="better" style="width:5.0000%"/);
  assert.match(html, /class="worse" style="width:10.0000%"/);
  assert.equal(html.match(/scope="row"/g)?.length, 14);
  assert.doesNotMatch(html, /private-marker|hidden-marker|<script|https?:/);
});
