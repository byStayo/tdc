import test from "node:test";
import assert from "node:assert/strict";
import {join} from "node:path";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {durableDirectory, durableJSON} from "../lib/publication-storage.ts";
import {privateInternationalStatus} from "../lib/consensus/private-international-status.ts";
import {renderInternationalTest} from "../lib/consensus/private-study-board.ts";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";

test("a missing or modified historical comparison cannot supply numbers to the study board", async t => {
  const root = await mkdtemp(join(tmpdir(), "tdc-international-board-"));
  t.after(() => rm(root,{recursive:true,force:true}));
  const asOf = "2026-12-13T13:00:00.000Z";
  assert.equal(renderInternationalTest(await privateInternationalStatus(root, asOf)), "");
  const dir = join(root, ".consensus/private-market-history/prelaunch-international-regular-v1");
  await durableDirectory(dir, 0o700);
  await durableJSON(join(dir,"comparison.json"),{comparisons:[{fund:"SPY",international:0.02,researchPass:true}]},true);
  const warning = renderInternationalTest(await privateInternationalStatus(root, asOf));
  assert.match(warning,/withheld/);
  assert.doesNotMatch(warning,/SPY|0\.02/);
});

test("the owner can compare paired Brier scores, tiny gains and negative changes with the same research margin", () => {
  const html = renderInternationalTest(RANGE_FUNDS.map((fund,i) => ({
    fund,control:0.250023,international:i === 1 ? 0.250088 : 0.250020,
    improvement:i === 1 ? -0.000065 : 0.000003, researchPass:false,
  })));
  assert.match(html,/0 of 5/);
  assert.match(html,/over 0\.01/);
  assert.match(html,/239 test sessions/);
  assert.match(html,/[-]0\.000065/);
  assert.match(html,/\+0\.000003/);
  assert.equal((html.match(/scope="row"/g) || []).length, 5);
  assert.doesNotMatch(html,/https?:|[a-f0-9]{32}|<script/);
});
