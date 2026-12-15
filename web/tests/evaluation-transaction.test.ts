import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { durableJSON } from "../lib/publication-storage.ts";
import { assertEvaluationReleaseState, commitEvaluationTransaction, recoverEvaluationTransaction } from "../lib/consensus/evaluation-transaction.ts";
import { EVALUATION_RELEASE_STATE, loadEvaluationOutcomes, outcomeIndex, PRIVATE_OUTCOME_LEDGER, PUBLIC_OUTCOME_INDEX } from "../lib/consensus/outcome-ledger.ts";
import { dailyRuleIds } from "../lib/consensus/daily-rule-protocol.ts";
import { morningDiagnostic, nativeStudyIntake, publisherSecondaryStudies, revisionDiagnostic } from "../lib/consensus/secondary-studies.ts";
import { readStudyIntakeReceipts } from "../lib/consensus/study-intake-receipt.ts";
import type { Outcome } from "../lib/consensus/types.ts";

const row: Outcome = {
  snapshotId: "2026-01-05T12-00-00-000Z", instrument: "SPY", horizon: "daily", engineVersion: "consensus-rules-2.0.0",
  issuedAt: "2026-01-05T12:00:00.000Z", entryAt: "2026-01-05T14:30:00.000Z", exitAt: "2026-01-05T21:00:00.000Z",
  entry: 100, exit: 101, returnPct: 1, predictedScore: null, predictedProbability: null, abstained: true,
  directionCorrect: null, source: "https://example.com/synthetic", adjustment: "total-return-adjusted",
};
const writes = [{path: PUBLIC_OUTCOME_INDEX, value: outcomeIndex([row])}, {path: PRIVATE_OUTCOME_LEDGER, value: [row]}];
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "study-settlement-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const logs: string[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => logs.push(args.join(" ")));
  await durableJSON(join(root, "public/consensus/index.json"), []);
  return {root, plan: {nativeStudyIntake: nativeStudyIntake(0, [], [])}, logs};
}

test("study-level and row-level errors survive one native transaction without contaminating core outputs", async t => {
  const {root, plan, logs} = await fixture(t);
  const bad = t.mock.method(publisherSecondaryStudies[0].study, "stage", async () => { throw Error("UNEXPECTED private-labels"); });
  const peer = publisherSecondaryStudies[1].study;
  const mixed = t.mock.method(peer, "stage",
    async (...[,,,,,report]: Parameters<typeof peer.stage>) => {
      report?.("accepted");
      report?.("admission_failed");
    });
  await commitEvaluationTransaction(root, writes, plan);
  const summary = (await readStudyIntakeReceipts(root)).settlement;
  assert.equal(summary.status, "partial");
  assert.deepEqual([summary.accepted, summary.failures], [1, 2]);
  assert.ok(summary.issues.some(issue => issue.study === "retail" && issue.reason === "stage_failed"));
  assert.ok(summary.issues.some(issue => issue.study === "premarket" && issue.reason === "admission_failed"));
  assert.doesNotMatch(logs.join(), /UNEXPECTED|private-labels|returnPct|example.com|study-settlement-/);
  assert.match(logs.join(), /"status":"partial"/);
  assert.deepEqual(await loadEvaluationOutcomes(root), [row]);
  await assertEvaluationReleaseState(root);
  assert.doesNotMatch(await readFile(join(root, EVALUATION_RELEASE_STATE), "utf8"), /intake|admission_failed|study/i);
  assert.equal(await recoverEvaluationTransaction(root), false);
  assert.equal(bad.mock.callCount(), 1);
  assert.equal(mixed.mock.callCount(), 1);
  assert.deepEqual((await readStudyIntakeReceipts(root)).settlement, summary);
});

test("identity rejection and already closed first settlement windows report failed intake without offering a label", async t => {
  const stage = t.mock.method(publisherSecondaryStudies[0].study, "stage", async () => {});
  for (const alreadyPending of [false, true]) {
    const {root, plan} = await fixture(t);
    if (!alreadyPending) plan.nativeStudyIntake.historySha256 = "a".repeat(64);
    await commitEvaluationTransaction(root, writes, plan, alreadyPending ? async id => {
      await durableJSON(join(root, EVALUATION_RELEASE_STATE), {schemaVersion: 1, transactionId: id,
        outcomeLedgerTransactionId: id, status: "pending", artifacts: {}});
    } : undefined);
    const summary = (await readStudyIntakeReceipts(root)).settlement;
    assert.equal(summary.status, "partial");
    assert.deepEqual(summary.issues, [{study: "all", reason: alreadyPending ? "intake_window_closed" : "intake_failed", count: 1}]);
    assert.deepEqual(await loadEvaluationOutcomes(root), [row]);
    assert.equal(await recoverEvaluationTransaction(root), false);
  }
  assert.equal(stage.mock.callCount(), 0);
});

test("no admissions differs from a failed receipt write and neither blocks core settlement", async t => {
  for (const blocked of [false, true]) {
    const {root, plan, logs} = await fixture(t);
    if (blocked) {
      await mkdir(join(root, ".consensus"));
      await mkdir(join(root, "untouched"));
      await symlink(join(root, "untouched"), join(root, ".consensus/private-study-intake"));
    }
    await commitEvaluationTransaction(root, writes, plan);
    const summary = (await readStudyIntakeReceipts(root)).settlement;
    assert.equal(summary.status, blocked ? "unverified" : "empty");
    assert.equal(summary.accepted, 0);
    if (blocked) {
      assert.deepEqual(await readdir(join(root, "untouched")), []);
      assert.match(logs.join(), /receipt unavailable/);
    } else {
      // Both diagnostics receive settlement attempts without adding voting families.
      const expected = [...publisherSecondaryStudies.map(s => s.name), ...dailyRuleIds,
        morningDiagnostic.name, revisionDiagnostic.name];
      assert.equal(summary.unavailable, expected.length);
      assert.deepEqual(summary.issues.flatMap(i => Array(i.count).fill(i.study)).sort(), expected.sort());
    }
    assert.deepEqual(await loadEvaluationOutcomes(root), [row]);
  }
});
