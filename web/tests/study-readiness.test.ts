import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { durableJSON } from "../lib/publication-storage.ts";
import { digest } from "../lib/consensus/history.ts";
import { publisherSecondaryStudies } from "../lib/consensus/secondary-studies.ts";
import { scoreSecondary } from "../lib/consensus/secondary-study-model.ts";
import { studyReadiness } from "../lib/consensus/study-readiness.ts";

async function sandbox(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-12T12:00:00.000Z") });
  const root = await mkdtemp(join(tmpdir(), "tdc-study-review-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const study = publisherSecondaryStudies.find(entry => entry.name === "analysts")!.study;
const readRow = async (root: string) => (await studyReadiness(root)).rows.find(row => row.family === "analysts")!;

test("read-only inventory includes absent registrations and isolates damaged evidence without paths", async t => {
  const root = await sandbox(t);
  const empty = await studyReadiness(root);
  assert.equal(empty.studies, 13);
  assert.equal(empty.cohorts, 30);
  assert.equal(new Set(empty.rows.map(r => r.family + r.instrument)).size, 30);
  assert.deepEqual(empty.rows.filter(r => r.family === "events").map(r => r.instrument), ["TLT","SPY"]);
  assert.ok(empty.rows.every(row => row.stage === "not_registered" && !row.reviewCandidate));
  assert.deepEqual(await readdir(root), []);
  await study.register(root);
  const current = await readRow(root);
  assert.equal(current.stage, "collecting_train");
  assert.deepEqual(current.remaining, {train: 300, validation: 100, test: 100});
  const file = join(root, study.registrationPath);
  await writeFile(file, "private content");
  const report = await studyReadiness(root);
  assert.equal(report.rows.filter(r => r.stage === "private_evidence_needs_review").length, 1);
  assert.equal(report.readyForReview, 0);
  assert.ok(!JSON.stringify(report).includes(root) && !JSON.stringify(report).includes("private content"));
  assert.equal(await readFile(file, "utf8"), "private content");
});

// Simulate the trusted inventory's count response only. The result is produced
// by the real scorer on synthetic observations and checked via private envelopes.
async function complete(t: TestContext) {
  const root = await sandbox(t);
  const r = await study.register(root);
  const base = await study.status(root, false);
  const cohort = { ...base.cohorts[0], stage: "evaluated_privately", enrolled: 500, confirmed: 500,
    train: 300, validation: 100, test: 100 };
  const status = t.mock.method(study, "status", async () => ({...base, cohorts: [cohort]}));
  const dir = join(root, dirname(study.registrationPath), "SPY");
  async function seal(name: string, value: unknown) {
    await durableJSON(join(dir, name + ".json"), { value, sha256: digest(value) });
    return digest(value);
  }
  const frozen = (parent: string, n: number) =>
    ({parent, members: Array.from({length:n}, (_,i) => "private-member-" + i), frozenAt:r.registeredAt});
  const train = await seal("training", frozen(digest(r), 300));
  const val = frozen(train, 100);
  await seal("validation", val);
  const model = { intercept: 0, means: [0], scales:[1], weights:[0], regularization:0.1 };
  const fit = { base: 0.5, candidate: { ...model, weights:[0,1], means:[0,0], scales:[1,1] }, control:model };
  const fitted = await seal("model", {...val, model:fit});
  const parent = await seal("test", frozen(fitted, 100));
  const aggregate = scoreSecondary("SPY", r.policy, r.policySha, fit, Array.from({length:100}, (_,i) =>
    ({ id:String(i), up:i%2, prediction:{signal:i%2 ? 0.9 : 0.1, control:0.5, base:0.5, coin:0.5} })));
  async function result() {
    const hash = await seal("result", {parent, aggregate});
    await seal("result-head", hash);
    return hash;
  }
  return {root, status, cohort, aggregate, result, seal, r};
}

test("only a full pinned one-time pass yields a reproducible, private review candidate", async t => {
  const {root, status, result, r, cohort, seal} = await complete(t);
  const hash = await result();
  const row = await readRow(root);
  assert.equal(row.stage, "ready_for_review");
  assert.ok(row.reviewCandidate);
  const {sha256, ...candidate} = row.reviewCandidate;
  assert.equal(sha256, digest(candidate));
  assert.equal(candidate.resultSha256, hash);
  assert.equal(candidate.automaticPromotion, false);
  assert.equal(candidate.policySha256, r.policySha);
  assert.deepEqual([candidate.family,candidate.instrument,candidate.horizon], ["analysts","SPY","daily"]);
  assert.doesNotMatch(JSON.stringify(row), /private-member|comparators|coefficient|testBrier|prediction/);
  assert.deepEqual(await readRow(root), row);
  assert.ok(status.mock.calls.every(call => call.arguments[1] === false));
  cohort.test = 99;
  assert.equal((await readRow(root)).reviewCandidate, null);
  cohort.test = 100;
  await seal("result-head", digest("wrong"));
  assert.equal((await readRow(root)).reviewCandidate, null);
});

test("a resealed pass flag cannot override any comparator gate or reopen a failed attempt", async t => {
  const {root, aggregate, result} = await complete(t);
  for (const comparator of aggregate.comparators) {
    const saved = comparator.interval95[0];
    comparator.interval95[0] = 0;
    aggregate.passes = true;
    await result();
    assert.equal((await readRow(root)).stage, "private_evidence_needs_review");
    aggregate.passes = false;
    await result();
    const row = await readRow(root);
    assert.equal(row.stage, "failed_gates");
    assert.equal(row.reviewCandidate, null);
    assert.ok(row.blockers.some(b => b.includes(comparator.name)));
    comparator.interval95[0] = saved;
  }
  aggregate.comparators[0].pValue = 1;
  await result();
  assert.equal((await readRow(root)).stage, "failed_gates");
});
