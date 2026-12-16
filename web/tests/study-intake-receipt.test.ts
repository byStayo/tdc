import assert from "node:assert/strict";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { durableJSON } from "../lib/publication-storage.ts";
import { digest } from "../lib/consensus/history.ts";
import { openingCapture, openingNeedsAttention } from "../lib/consensus/opening-delivery.ts";
import { recordPreopenReceipt, scheduledOpening, verifyPreopenWithMorningConfirmation } from "../lib/consensus/preopen-receipt.ts";
import { enrollWitnessedStudies, publisherSecondaryStudies } from "../lib/consensus/secondary-studies.ts";
import { readStudyIntakeReceipts, studyIntake } from "../lib/consensus/study-intake-receipt.ts";

const target = { phase: "preopen", session: "2026-01-05", edition: "2026-01-05T12-00-00-000Z" } as const;
const settlement = { phase: "settlement", transaction: "synthetic-transaction" } as const;
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "study-intake-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, dir: join(root, ".consensus/private-study-intake/v1") };
}
const load = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const seal = (value: unknown) => ({ value, sha256: digest(value) });

test("owner-only receipts distinguish ordinary exclusions, zero intake and a partially successful check", async t => {
  const {root, dir} = await fixture(t);
  assert.equal((await readStudyIntakeReceipts(root)).preopen.status, "missing");
  assert.deepEqual(await readdir(root), []);
  const none = studyIntake(settlement);
  none.observe("retail")("ineligible_source");
  const zero = await none.save(root);
  assert.equal(zero.status, "empty");
  assert.equal(zero.unavailable, 1);
  assert.equal(zero.failures, 0);
  const files = await readdir(dir);
  assert.deepEqual(await studyIntake(settlement).save(root, true), zero);
  assert.deepEqual(await readdir(dir), files);
  const partial = studyIntake(target);
  partial.observe("technicals")("accepted");
  partial.observe("technicals")("proof_mismatch");
  partial.observe("technicals")("proof_mismatch");
  partial.observe("options")("no_source");
  const first = await partial.save(root);
  assert.equal(first.status, "partial");
  assert.deepEqual([first.accepted, first.unavailable, first.failures], [1, 1, 2]);
  assert.deepEqual(first.issues[0], {study: "technicals", reason: "proof_mismatch", count: 2});
  assert.deepEqual(await readStudyIntakeReceipts(root), {preopen: first, settlement: zero});
  assert.equal((await lstat(dir)).mode & 0o777, 0o700);
  for (const name of await readdir(dir)) {
    assert.equal((await lstat(join(dir, name))).mode & 0o777, 0o600);
    assert.doesNotMatch(await readFile(join(dir, name), "utf8"), /synthetic-transaction|private-labels|https?:/);
  }
  const prior = join(dir, (await load(join(dir, "preopen.json"))).value.latest + ".json");
  const before = await readFile(prior);
  const next = studyIntake(target);
  next.observe("fund-flows")("accepted");
  const successful = await next.save(root);
  assert.equal(successful.status, "complete");
  assert.equal(successful.lastPartialAt, first.recordedAt);
  assert.deepEqual(await readFile(prior), before);
  await rm(prior);
  assert.equal((await readStudyIntakeReceipts(root)).preopen.status, "unverified");
  assert.deepEqual((await readStudyIntakeReceipts(root)).settlement, zero);
});

test("corruption, unexpected fields, future timestamps and unsafe receipts fail closed without echoing content", async t => {
  const {root, dir} = await fixture(t);
  const intake = studyIntake(target);
  intake.observe("premarket")("enrollment_failed");
  await intake.save(root);
  const path = join(dir, "preopen.json"), head = (await load(path)).value;
  const original = (await load(join(dir, head.latest + ".json"))).value;
  const rejected = async () => {
    const result = (await readStudyIntakeReceipts(root)).preopen;
    assert.equal(result.status, "unverified");
    assert.doesNotMatch(JSON.stringify(result), /UNEXPECTED|private-labels/);
  };
  for (const value of [
    {...original, extra: "UNEXPECTED"},
    {...original, recordedAt: "9999-12-31T23:59:59.999Z"},
    {...original, accepted: -1},
    {...original, issues: [{study: "retail", reason: "UNEXPECTED", count: 1}]},
    {...original, issues: [{study: "UNEXPECTED", reason: "stage_failed", count: 1}]},
    {...original, issues: [...original.issues, ...original.issues]},
  ]) {
    const id = digest(value);
    await durableJSON(join(dir, id + ".json"), seal(value));
    await durableJSON(path, seal({...head, latest: id, lastPartial: id}));
    await rejected();
  }
  await durableJSON(path, seal({...head, latest: "../private-labels"}));
  await rejected();
  await durableJSON(path, {...seal(head), sha256: "0".repeat(64)});
  await rejected();
  await durableJSON(path, seal(head));
  await chmod(path, 0o644);
  await rejected();
  await chmod(path, 0o600);
  await writeFile(path, "X".repeat(32769));
  await rejected();
  await rm(path);
  await symlink(join(dir, head.latest + ".json"), path);
  await rejected();
  await rm(path);
  await durableJSON(path, seal(head));
  await chmod(dir, 0o755);
  await rejected();
});

test("receipt failure never redirects a write or issues a new enrollment", async t => {
  const {root} = await fixture(t);
  const logs: string[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => logs.push(args.join(" ")));
  await mkdir(join(root, "UNEXPECTED"));
  await symlink(join(root, "UNEXPECTED"), join(root, ".consensus"));
  const studyIntakeResult = await studyIntake(target).save(root);
  assert.equal(studyIntakeResult.status, "unverified");
  assert.equal(openingNeedsAttention({needsAttention:false}, {studyIntake:studyIntakeResult, trials:{failed:0}}), true);
  assert.equal((await readStudyIntakeReceipts(root)).preopen.status, "unverified");
  assert.deepEqual(await readdir(join(root, "UNEXPECTED")), []);
  assert.doesNotMatch(logs.join(), /UNEXPECTED|study-intake-/);
});

test("pre-open failures preserve verified peers without replaying capture or leaking the source error", async t => {
  const {root} = await fixture(t);
  const premarket = publisherSecondaryStudies.find(x => x.name === "premarket")!.study;
  const flows = publisherSecondaryStudies.find(x => x.name === "fund-flows")!.study;
  const bad = t.mock.method(premarket, "enroll", async () => { throw Error("UNEXPECTED private-labels"); });
  const mixed = t.mock.method(flows, "enroll", async (...[,,,observe]: Parameters<typeof flows.enroll>) => {
    observe?.("proof_mismatch");
    observe?.("accepted");
    return {status: "registered_targets", enrolled: 1};
  });
  const report = await enrollWitnessedStudies(root, target.session, target.edition);
  assert.equal(bad.mock.callCount(), 1);
  assert.equal(mixed.mock.callCount(), 1);
  assert.equal(report.priorPremarket.status, "failed");
  assert.equal(report.fundFlows.enrolled, 1);
  assert.equal(report.studyIntake.status, "partial");
  assert.equal(report.trials.failed, 0);
  assert.equal(openingNeedsAttention({needsAttention:false}, report), true);
  assert.equal(report.studyIntake.accepted, 1);
  assert.ok(report.studyIntake.issues.some(x => x.study === "core" && x.reason === "capture_failed"));
  assert.ok(report.studyIntake.issues.some(x => x.study === "premarket" && x.reason === "enrollment_failed"));
  assert.ok(report.studyIntake.issues.some(x => x.study === "fund-flows" && x.reason === "proof_mismatch"));
  assert.deepEqual((await readStudyIntakeReceipts(root)).preopen, report.studyIntake);
  assert.doesNotMatch(JSON.stringify(report), /UNEXPECTED|private-labels/);
});

test("a fresh opening check distinguishes current failures from exclusions and earlier failures", async t => {
  const {root} = await fixture(t);
  const earlier = studyIntake(target);
  earlier.observe("premarket")("enrollment_failed");
  await earlier.save(root);

  const current = studyIntake(target);
  current.observe("fund-ratings")("no_source");
  current.observe("fund-taiwan")("outside_scope");
  const empty = await current.save(root);
  assert.equal(empty.status, "empty");
  assert.ok(empty.lastPartialAt);
  const clear = {needsAttention:false};
  assert.equal(openingNeedsAttention(clear, {studyIntake:empty, trials:{failed:0}}), false);

  current.observe("market-taiwan")("accepted");
  const complete = await current.save(root);
  assert.equal(complete.status, "complete");
  assert.equal(openingNeedsAttention(clear, {studyIntake:complete, trials:{failed:0}}), false);
  assert.equal(openingNeedsAttention(clear, {studyIntake:complete, trials:{failed:1}}), true);
  assert.equal(openingNeedsAttention({needsAttention:true}, {studyIntake:complete, trials:{failed:0}}), true);
});

test("a Sunday receipt cannot turn a late Monday verification into an upcoming confirmation", async t => {
  const {root} = await fixture(t);
  const session = "2026-12-14", issuedAt = "2026-12-13T18:00:00.000Z", evening = "2026-12-13T23:00:00.000Z";
  const before = session + "T14:29:59.999Z", bell = session + "T14:30:00.000Z";
  const id = issuedAt.replace(/[:.]/g, "-");
  const snapshot = {id, issuedAt, engineVersion:"test"};
  const archive = Buffer.from(JSON.stringify(snapshot));
  const index = Buffer.from(JSON.stringify([{...snapshot, sha256:digest(snapshot)}]));
  t.mock.timers.enable({apis:["Date"], now:Date.parse(evening)});
  const save = (at:string) => recordPreopenReceipt(root, session, id, archive, index, at);
  const original = await save(evening);
  assert.equal(openingCapture(issuedAt, session, evening, evening), "awaiting_same_day_confirmation");
  assert.equal(scheduledOpening(issuedAt, before).status, "verify");
  assert.equal(openingCapture(issuedAt, session, before, before), "same_day_preopen");

  t.mock.timers.setTime(Date.parse(bell));
  for (const observedAt of [before, bell]) {
    assert.deepEqual(await save(observedAt), original);
    assert.equal(openingCapture(issuedAt, session, observedAt, bell), "opening_passed");
  }
  assert.deepEqual(await verifyPreopenWithMorningConfirmation(root, session, id, archive, bell), original);
});
