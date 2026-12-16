import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { durableJSON } from "../lib/publication-storage.ts";
import { exchangeCalendarVersion, exchangeSession } from "../lib/consensus/exchange-calendar.ts";
import { digest } from "../lib/consensus/history.ts";
import { PUBLIC_OUTCOME_INDEX } from "../lib/consensus/outcome-ledger.ts";
import { OUTCOME_PRICE_BASIS } from "../lib/consensus/price-basis.ts";
import { createSecondaryStudy, type NewCoreSettlement, type StudyPoint } from "../lib/consensus/secondary-study.ts";
import { studyIntake } from "../lib/consensus/study-intake-receipt.ts";

test("only the witnessed peer with matching first native evidence contributes a sealed sign", async t => {
  const root = await mkdtemp(join(tmpdir(), "secondary-admission-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const directory = ".consensus/synthetic-admission", session = "2026-01-05";
  const issuedAt = session + "T12:00:00.000Z", edition = issuedAt.replace(/[:.]/g, "-");
  const transaction = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const policy = {method: "synthetic", instruments: ["SPY", "QQQ", "IWM", "DIA", "TLT"],
    train: 300, validation: 100, test: 100, alpha: 0.01} as const;
  const r = {policy, policySha: digest(policy), registeredAt: "2026-01-01T00:00:00.000Z"};
  const point = (instrument: StudyPoint["instrument"]): StudyPoint => ({
    instrument, eventId: "synthetic-" + instrument, issuedAt, observedThrough: session + "T11:59:00.000Z",
    recordedAt: session + "T12:01:00.000Z", sourceSeal: digest(instrument), candidate: 1, control: 0,
  });
  const study = createSecondaryStudy({
    policy, policySha: r.policySha, directory, earliest: r.registeredAt, requireNewRelease: true, disjointTests: true,
    granted: (_fund, source) => source === "synthetic", validFeature: () => true,
    readPoints: async (_root, _session, _edition, fund) => {
      if (fund === "QQQ") throw Error("UNEXPECTED sensitive provider detail");
      return fund ? [point(fund)] : [];
    },
  });
  const seal = (path: string, value: unknown) => durableJSON(join(root, directory, path), {value, sha256: digest(value)});
  await seal("registration.json", r);
  await durableJSON(join(root, PUBLIC_OUTCOME_INDEX), []);
  await durableJSON(join(root, ".consensus/evaluation-transaction.json"), {schemaVersion: 1, id: transaction, synthetic: true});
  for (const fund of ["SPY", "QQQ", "IWM"] as const) {
    const p = point(fund);
    const event = {
      registration: digest(r), parent: digest(r), fund, id: p.eventId, edition, session, issuedAt,
      sourceReleasedAt: p.observedThrough, sourceSeal: p.sourceSeal, capturedAt: p.recordedAt,
      registeredAt: session + "T12:02:00.000Z", candidate: p.candidate, control: p.control, prediction: null,
      phase: "train", previousCoreHeads: digest([]),
    };
    await seal(join(fund, "events", edition + ".json"), event);
    if (fund !== "IWM") await seal(join(fund, "witnesses", edition + ".json"), {
      eventSha: digest(event), confirmedAt: session + "T12:03:00.000Z",
    });
  }
  const calls: string[] = [];
  const clock = exchangeSession(session)!;
  const rows = policy.instruments.map((instrument): NewCoreSettlement => ({
    instrument, horizon: "daily", snapshotId: edition, issuedAt, entryAt: clock.openAt, exitAt: clock.closeAt,
    adjustment: OUTCOME_PRICE_BASIS, calendarVersion: exchangeCalendarVersion(session, session),
    source: instrument === "TLT" ? "excluded" : "synthetic", direction: () => { calls.push(instrument); return 1; },
  }));
  const intake = studyIntake({phase: "settlement", transaction});
  await study.stage(root, transaction, rows, [{id: edition, issuedAt}], [], intake.observe("premarket"));
  const summary = await intake.save(root);
  assert.deepEqual(calls, ["SPY"]);
  assert.deepEqual([summary.status, summary.accepted, summary.unavailable, summary.failures], ["partial", 1, 2, 2]);
  assert.deepEqual(summary.issues.map(i => i.reason), ["admission_failed", "witness_missing", "no_enrollment", "ineligible_source"]);
  assert.doesNotMatch(JSON.stringify(summary), /UNEXPECTED|sensitive|synthetic|private-labels|SPY|QQQ|IWM/);
  assert.deepEqual(await readdir(join(root, directory, "SPY/admissions")), [edition + ".json"]);
  for (const fund of ["QQQ", "IWM", "DIA", "TLT"])
    await assert.rejects(readdir(join(root, directory, fund, "private-labels")), {code: "ENOENT"});
});
