import assert from "node:assert/strict";
import test from "node:test";
import { evaluateDirectionalPanel } from "../lib/consensus/directional-panel-evaluation.ts";
import { SCORING_POLICY } from "../lib/consensus/evaluation.ts";
import { ENGINE_VERSION, FAMILIES } from "../lib/consensus/registry.ts";
import type { Snapshot } from "../lib/consensus/types.ts";

type Evidence = Parameters<typeof evaluateDirectionalPanel>[0];
const after = "2026-11-24T21:01:00.000Z";
const known = "2026-11-24T21:00:30.000Z";
const snapshot = (issuedAt: string) => ({
  id: issuedAt.replace(/[:.]/g, "-"), issuedAt, cutoff: issuedAt, signals: [], engineVersion: ENGINE_VERSION,
}) as unknown as Snapshot;
const edition = snapshot("2026-11-24T13:00:00.000Z");
const identity = (s: Snapshot) => ({ snapshotId: s.id, engineVersion: s.engineVersion, instrument: "SPY", horizon: "daily" }) as const;
const forbidden = (): never => { throw Error("Protected evidence requested"); };
const setup = (changes: Partial<Evidence> = {}): Evidence => ({
  snapshots: [edition], index: [identity(edition)], selection: { policy: SCORING_POLICY, superseded: [] },
  reservations: [], clocks: [known], asOf: after, readLabels: forbidden, ...changes,
});
const call = (score: number | null = 1) => FAMILIES.map(({ id }) => ({ id, score: id === "social" ? null : score }));

test("locks selected daily signs before reading labels and compares identical calls with always-up", async () => {
  const earlier = snapshot("2026-11-23T13:00:00.000Z");
  const old = snapshot("2026-11-24T12:00:00.000Z");
  const seen: string[] = [];
  const report = await evaluateDirectionalPanel(setup({
    snapshots: [earlier, old, edition], index: [old, earlier, edition].map(identity),
    selection: { policy: SCORING_POLICY, superseded: [{ snapshotId: old.id, instrument: "SPY", horizon: "daily",
      entryAt: "2026-11-24T14:30:00.000Z", selectedSnapshotId: edition.id }] },
    clocks: [known, "2026-11-23T21:00:30.000Z", known],
    readLabels: async requests => {
      assert.deepEqual(seen, [earlier.id, edition.id]);
      assert.deepEqual(requests.map(r => r.slot), [1, 2]);
      return new Map([[1, { status: "paired", up: 0 }], [2, { status: "paired", up: 1 }]]);
    },
  }), (s, instrument) => {
    assert.equal(instrument, "SPY");
    seen.push(s.id);
    return FAMILIES.map(({ id }) => ({ id, score: id === "social" ? null :
      id === "news" ? 0 : id === "retail" && s === earlier ? 0 : s === earlier ? -1 : 1 }));
  });
  assert.equal(report.approvedFundSessions, 2);
  assert.equal(report.omission.eligibleSessions,2);
  assert.equal(report.omission.eligibleFundSessions,2);
  assert.equal(report.omission.rows.find(r=>r.family==="social")?.pairs,0);
  assert.equal(report.selectedSessions, 2);
  assert.equal(report.rows.length, 75);
  assert.equal(report.combined[0].correct, 2);
  assert.equal(report.combined[0].alwaysUpAccuracy, 0.5);
  const spy = report.rows.filter(r => r.instrument === "SPY");
  assert.deepEqual(spy.find(r => r.family === "rates"), { family: "rates", instrument: "SPY",
    paired: 2, neutral: 0, abstained: 0, directional: 2, correct: 2, accuracy: 1, alwaysUpAccuracy: 0.5, edgeVsAlwaysUp: 0.5 });
  assert.equal(spy.find(r => r.family === "social")?.abstained, 2);
  assert.equal(spy.find(r => r.family === "news")?.neutral, 2);
  assert.equal(spy.find(r => r.family === "news")?.accuracy, null);
  assert.equal(spy.find(r => r.family === "retail")?.alwaysUpAccuracy, 1);
  assert.equal(report.rows.find(r => r.instrument === "TLT")?.paired, 0);
  assert.doesNotMatch(JSON.stringify(report), /snapshotId|returnPct|"up"|entryAt|exitAt|knownAt|prices/);
});

test("rejects contaminated, premature and protected samples before requesting a single prediction or label", async () => {
  const window = { instrument: "SPY", horizon: "monthly", consumedThrough: after,
    testWindows: [{ issuedAt: "2026-11-24T21:00:01.000Z", labelKnownAt: after }] };
  const holds = [window] as Evidence["reservations"];
  const inspect = async (changes: Partial<Evidence>) => (await evaluateDirectionalPanel(setup(changes), forbidden)).excluded;
  assert.equal((await inspect({ reservations: holds })).reserved_window, 1);
  assert.equal((await inspect({ reservations: [{ ...holds[0], testWindows: [] }] })).consumed_window, 1);
  assert.equal((await inspect({ clocks: null })).awaiting_verified_label_clock, 1);
  assert.equal((await inspect({ clocks: [after] })).awaiting_verified_label_clock, 1);
  await assert.rejects(inspect({ clocks: [edition.issuedAt] }), /predates close/);
  await assert.rejects(inspect({ clocks: [] }), /clocks/);
  const old = { ...edition, engineVersion: "consensus-rules-1.0.0" };
  assert.equal((await inspect({ snapshots: [old], index: [identity(old)] })).prior_engine, 5);
  const blocked = { ...edition, signals: [{ instruments: ["SPY"], status: "available", scores: { daily: 1 },
    source: { url: "https://fred.stlouisfed.org/series/FEDFUNDS", observedAt: edition.cutoff }, staleAfterDays: 1 }] } as Snapshot;
  assert.equal((await inspect({ snapshots: [blocked] })).input_rights, 1);
  const short = snapshot("2026-11-27T13:00:00.000Z");
  assert.equal((await inspect({ snapshots: [short], index: [identity(short)], asOf: "2026-11-27T21:00:00.000Z" })).short_session, 5);
});

test("rechecks the 300-edition boundary at actual label availability, including unselected editions", async () => {
  const prior = Array.from({ length: 298 }, (_, i) =>
    snapshot(new Date(Date.parse(edition.issuedAt) - 1000 + i).toISOString()));
  const report = await evaluateDirectionalPanel(setup({ snapshots: [...prior, edition, snapshot(known)] }), forbidden);
  assert.equal(report.excluded.possible_validation_or_test, 1);
  assert.equal(report.omission.eligibleFundSessions,0);
  assert.equal(report.approvedFundSessions, 0);
});

test("never substitutes an earlier settled edition, verifies selection, and enforces approved labels", async () => {
  const newer = snapshot("2026-11-24T13:05:00.000Z");
  const waiting = await evaluateDirectionalPanel(setup({ snapshots: [edition, newer] }), forbidden);
  assert.equal(waiting.excluded.waiting_for_settlement, 5);
  await assert.rejects(evaluateDirectionalPanel(setup({ snapshots: [edition, newer], index: [identity(edition), identity(newer)] }),
    forbidden), /selection/);
  const report = await evaluateDirectionalPanel(setup({
    readLabels: async () => new Map([[0, { status: "price_use_not_verified" }]]),
  }), () => call());
  assert.equal(report.excluded.price_use_not_verified, 1);
  assert.equal(report.omission.eligibleFundSessions,0);
  assert.equal(report.approvedFundSessions, 0);
  await assert.rejects(evaluateDirectionalPanel(setup({ readLabels: async () => new Map() }), () => call()), /Incomplete/);
  await assert.rejects(evaluateDirectionalPanel(setup(), () => FAMILIES.map(({id}) => ({id,score:1}))), /discrete/);
  await assert.rejects(evaluateDirectionalPanel(setup(), () => call(0.01)), /discrete/);
  await assert.rejects(evaluateDirectionalPanel(setup(), () => call().slice(1)), /discrete/);
});
