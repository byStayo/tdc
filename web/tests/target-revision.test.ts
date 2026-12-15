import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { durableJSON } from "../lib/publication-storage.ts";
import { freezeConsensus } from "../lib/consensus/as-issued.ts";
import { applyScoringPolicy, ENGINE_VERSION } from "../lib/consensus/engines/v2.ts";
import { analystPath, identities } from "../lib/consensus/etf-evidence-reader.ts";
import { EQUITY_FUNDS } from "../lib/consensus/etf-evidence.ts";
import { loadEtfEvidence } from "../lib/consensus/etf-evidence-source.ts";
import { exchangeCalendarVersion, exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import { FIRST_RATE_SOURCE } from "../lib/consensus/firstrate.ts";
import { digest, validateSnapshot } from "../lib/consensus/history.ts";
import { ANALYST_NAMES, holdingTargets, targetWindow } from "../lib/consensus/issuer-analyst.ts";
import { analystRoute, preserveAnalystOriginals, readTargetSample } from "../lib/consensus/issuer-analyst-source.ts";
import { COMPLETED_EVALUATIONS, PUBLIC_OUTCOME_INDEX } from "../lib/consensus/outcome-ledger.ts";
import { recordPreopenReceipt } from "../lib/consensus/preopen-receipt.ts";
import { OUTCOME_PRICE_BASIS } from "../lib/consensus/price-basis.ts";
import { advancePendingStudies, enrollWitnessedStudies, nativeStudyIntake, stageNativeStudyIntake } from "../lib/consensus/secondary-studies.ts";
import { renderRevisions, targetRevisionBoard } from "../lib/consensus/target-revision-board.ts";
import { revisionPoints, revisionComparison, revisionWindow, revisedAfterRegistration } from "../lib/consensus/target-revision-input.ts";
import { TARGET_REVISION_POLICY, TARGET_REVISION_SHA } from "../lib/consensus/target-revision-policy.ts";
import { revisionStudy, verifyRevisionMethod } from "../lib/consensus/target-revision-study.ts";
import type { Outcome } from "../lib/consensus/types.ts";

const day = "2026-12-16", cutoff = day + "T12:48:00.000Z", issuedAt = day + "T13:02:00.000Z";
const registered = "2026-12-14T11:00:00.000Z";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

async function setup(t: TestContext, at = registered, incompleteFund = false) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
  const root = await mkdtemp(join(tmpdir(), "tdc-target-revisions-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await verifyRevisionMethod();
  assert.equal(digest(TARGET_REVISION_POLICY), TARGET_REVISION_SHA);
  const registration = await revisionStudy.register(root);
  assert.equal(registration.registeredAt, at);
  t.mock.timers.setTime(Date.parse(cutoff));
  const dir = join(root, ".consensus/private-sentisense/etf-evidence-v1");
  const save = async (name: string, path: string, value: unknown) => {
    const text = JSON.stringify(value);
    await durableJSON(join(dir, name + ".json"), { text, path, retrievedAt: cutoff, sha256: sha(text) });
  };
  await save("directory-" + day, "etfs", Object.entries(identities).map(([ticker, [kbEntityId, issuer, name]]) =>
    ({ ticker, kbEntityId, issuer, name, assetClass: ticker === "TLT" ? "Bond" : "Equity" })));
  for (const ticker of EQUITY_FUNDS) {
    await save("ratings-" + day + "-" + ticker, analystPath(ticker), {
      isPreview: false, previewReason: null, data: {
        ticker, asOfDate: "2026-12-11", computedAt: Date.parse(cutoff) / 1000,
        coverage: { holdingsCount: 100, holdingsCovered: 70, weightCovered: 98, partial: null, totalKnownHoldings: null },
        topContributors: Array.from({ length: 10 }, (_, i) => ({ ticker: "FIRM" + i, consensusLabel: "BUY",
          weightPct: 1, upsidePercent: 8, contributionPp: 8 / 98 })),
        weightedConsensus: { consensusLabel: "BUY", totalAnalysts: 100, upsidePercent: 8,
          distribution: ticker === "IWM" ? { BUY: .51, HOLD: .49 } : { BUY: .95, HOLD: .05 } }
      }
    });
  }
  const { from, to, previous, session } = targetWindow(cutoff);
  const row = (snapshotDate: string, targetMean: number, numberOfAnalysts = 7, second = 1) => {
    const observedAt = snapshotDate + "T15:16:0" + second + "Z";
    return { snapshotDate, observedAt, observedAtEpoch: Date.parse(observedAt) / 1000,
      targetMean, targetLow: 90, targetHigh: 114, numberOfAnalysts };
  };
  await preserveAnalystOriginals(root, "history", ANALYST_NAMES.map((ticker, i) => {
    const history = [row(previous, 100), row(session, [105, 94, 101, 103, 103][i], i === 4 ? 6 : 7, i + 1)];
    const text = JSON.stringify({ data: { ticker, from, to, count: 2, history },
      isPreview: true, previewReason: "PRO_REQUIRED", totalCount: 2 });
    return { text, sha256: sha(text), retrievedAt: cutoff, route: analystRoute(ticker, "history", cutoff) };
  }));
  const { signal, firstObservedAt } = await readTargetSample(root, cutoff);
  const signals = [...await loadEtfEvidence(root, cutoff), signal];
  assert.equal(signals.length, 5);
  if (incompleteFund) signals.push(holdingTargets("IWM", "2026-09-30", .84, [1, 1, 2], firstObservedAt,
    { retrievedAt: cutoff, sha256: sha("holdings") }));
  const edition = issuedAt.replace(/[:.]/g, "-");
  const snapshot = freezeConsensus(applyScoringPolicy({
    schemaVersion: 1, id: edition, issuedAt, cutoff, origin: "prospective", engineVersion: ENGINE_VERSION,
    signals, catalysts: [], sourcesAttempted: signals.length, collectionErrors: [],
  }));
  validateSnapshot(snapshot, "archive");
  const file = join(root, "public/consensus", edition + ".json");
  const history = [{ id: edition, issuedAt, engineVersion: ENGINE_VERSION, sha256: digest(snapshot) }];
  await durableJSON(file, snapshot);
  await durableJSON(join(root, "public/consensus/index.json"), history);
  await durableJSON(join(root, PUBLIC_OUTCOME_INDEX), []);
  t.mock.timers.setTime(Date.parse(day + "T13:06:00.000Z"));
  const board = () => targetRevisionBoard(root, edition, new Date().toISOString());
  const witness = async () => recordPreopenReceipt(root, day, edition, await readFile(file),
    Buffer.from(JSON.stringify(history)), day + "T13:05:00.000Z");
  return { root, dir, snapshot, edition, firstObservedAt, history, witness, board };
}
test("the overlapping peer score stays neutral while revisions use only the three to five comparable companies", async t => {
  const { snapshot, firstObservedAt } = await setup(t);
  const spy = revisionComparison(snapshot, "SPY", day)!;
  assert.equal(spy.control, 0);
  assert.equal(spy.candidate, 50);
  assert.equal(firstObservedAt, "2026-12-15T15:16:01.000Z");
  assert.ok(revisedAfterRegistration(spy, firstObservedAt, registered));
  assert.ok(!revisedAfterRegistration(spy, firstObservedAt, firstObservedAt));
  assert.throws(() => revisedAfterRegistration(spy, registered, registered));
  assert.equal(revisionComparison(snapshot, "DIA", day), null);
  const copy = structuredClone(snapshot);
  const proof = { retrievedAt: cutoff, sha256: sha("holdings") };
  copy.signals.push(holdingTargets("IWM", "2026-09-30", .84, [1, 1, 2], firstObservedAt, proof));
  copy.signals.push(holdingTargets("DIA", "2026-09-30", 12, [0, 1, 4], firstObservedAt, proof));
  assert.equal(revisionComparison(copy, "DIA", day)?.candidate, -20);
  assert.equal(revisionComparison(copy, "IWM", day)?.candidate, 0);
  assert.ok(revisionComparison(copy, "IWM", day)!.control < 0);
  copy.signals.pop();
  copy.signals[0].metrics[0].value++;
  assert.throws(() => revisionComparison(copy, "SPY", day));
  assert.equal(revisionWindow({ ...snapshot, issuedAt: exchangeSession(day)!.openAt }, day), null);
  assert.equal(revisionWindow(snapshot, "2026-12-17"), null);
});
test("a registration made after even the first of five issuer snapshots cannot count today's peer delivery", async t => {
  const late = "2026-12-15T15:16:02.000Z";
  const { root, edition, witness, board } = await setup(t, late);
  await witness();
  assert.deepEqual(await revisionPoints(root, day, edition, undefined, late), []);
  assert.equal((await revisionStudy.enroll(root, day, edition)).enrolled, 0);
  const status = await board();
  assert.equal(status?.rows[0].state, "previous");
  assert.equal(status?.enrolled, 0);
});

test("the native publisher records only witnessed fresh revisions and admits prices once after the close", async t => {
  const { root, dir, edition, snapshot, history, board, witness } = await setup(t);
  assert.equal((await board())?.rows[0].state, "verify");
  await assert.rejects(revisionStudy.enroll(root, day, edition));
  await witness();
  const points = () => revisionPoints(root, day, edition, undefined, registered);
  const valid = await points();
  assert.deepEqual(valid.map(p => p.instrument), ["SPY", "QQQ"]);
  assert.ok(valid.every(p => p.control === 0 && p.candidate === 50 && p.recordedAt === day + "T13:05:00.000Z"));
  assert.notEqual(valid[0].sourceSeal, valid[1].sourceSeal);
  assert.deepEqual(await revisionPoints(root, day, edition, "TLT", registered), []);
  const report = await enrollWitnessedStudies(root, day, edition);
  assert.equal(report.targetRevisions.enrolled, 2);
  const progress = await board();
  assert.equal(progress?.enrolled, 2);
  assert.deepEqual(progress?.rows.map(row => row.state), ["witnessed", "witnessed", "missing", "missing"]);
  assert.match(renderRevisions(progress), /2 of 4 funds recorded/);
  assert.match(renderRevisions(progress), /Ratings overlap · \+50 pp target balance · 4 of 5 companies/);
  const rating = join(dir, "ratings-" + day + "-QQQ.json");
  const original = await readFile(rating);
  await rm(rating);
  await assert.rejects(points());
  await assert.rejects(board());
  await writeFile(rating, original, { mode: 0o600 });
  const path = join(root, "public/consensus", edition + ".json");
  const archive = await readFile(path);
  await writeFile(path, JSON.stringify({ ...snapshot, id: "other" }));
  await assert.rejects(points());
  await writeFile(path, archive);
  assert.deepEqual(await points(), valid);
  const transaction = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const dates = exchangeSession(day)!;
  const funds = ["SPY", "QQQ"] as const;
  const read: string[] = [];
  const prices: Outcome[] = funds.map(instrument => ({
    instrument, snapshotId: edition, issuedAt, engineVersion: ENGINE_VERSION, horizon: "daily",
    calendarVersion: exchangeCalendarVersion(day, day), entryAt: dates.openAt, exitAt: dates.closeAt,
    entry: 100, exit: 101, get returnPct() { read.push(instrument); return 1; },
    predictedScore: null, predictedProbability: null, abstained: true, directionCorrect: null, adjustment: OUTCOME_PRICE_BASIS,
    source: FIRST_RATE_SOURCE
  }));
  const journal = { schemaVersion: 1, id: transaction, synthetic: true };
  await durableJSON(join(root, ".consensus/evaluation-transaction.json"), journal);
  const admit = () => stageNativeStudyIntake(root, transaction, nativeStudyIntake(0, history, []), prices);
  await admit();
  assert.equal(read.length, 0);
  t.mock.timers.setTime(Date.parse(day + "T21:05:00.000Z"));
  assert.equal((await board())?.rows[0].state, "waiting");
  await admit();
  assert.deepEqual(read, funds);
  await durableJSON(join(root, COMPLETED_EVALUATIONS, transaction + ".json"), journal);
  await durableJSON(join(root, PUBLIC_OUTCOME_INDEX), funds.map(instrument => ({
    snapshotId: edition, instrument, horizon: "daily", engineVersion: ENGINE_VERSION
  })));
  const marker=join(root,revisionStudy.advanceMarker);
  assert.deepEqual(JSON.parse(await readFile(marker,"utf8")),{transaction});
  const resume=t.mock.method(revisionStudy,"status");
  await advancePendingStudies(root);
  assert.equal(resume.mock.callCount(),1);
  assert.deepEqual(resume.mock.calls[0].arguments,[root,true]);
  await assert.rejects(readFile(marker),{code:"ENOENT"});
  await advancePendingStudies(root);
  assert.equal(resume.mock.callCount(),1);
  const final = await revisionStudy.status(root);
  assert.equal(final.automaticPromotion, false);
  assert.equal(final.cohorts.length, 4);
  assert.deepEqual(final.cohorts.map(c => "train" in c ? c.train : null), [1, 1, 0, 0]);
  const scored = await board();
  assert.equal(scored?.review, 0);
  assert.equal(scored?.rows[1].state, "admitted");
  assert.equal(scored?.rows[0].counts?.train, 1);
  assert.deepEqual(read, funds);
});

test("a lost SEC proof blocks that fund while an intact shared sample still enrolls", async t => {
  const { root, edition, board, witness } = await setup(t, registered, true);
  await witness();
  await assert.rejects(revisionPoints(root, day, edition, "IWM", registered));
  const report = await enrollWitnessedStudies(root, day, edition);
  assert.equal(report.targetRevisions.enrolled, 2);
  const result = await board();
  assert.equal(result?.review, 1);
  assert.deepEqual(result?.rows.map(row => row.state), ["witnessed", "witnessed", "review", "missing"]);
  assert.equal(result?.rows[2].input, null);
  assert.equal(result?.rows[2].counts, null);
});
