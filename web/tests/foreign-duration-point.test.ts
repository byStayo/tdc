import assert from "node:assert/strict";
import test from "node:test";
import { dailyPoint, dailyReleaseAfter } from "../lib/consensus/daily-rule-features.ts";
import { effectiveStatus, signalScore } from "../lib/consensus/engines/v2.ts";
import {
  FOREIGN_DURATION_ID, FOREIGN_DURATION_TERMS, FOREIGN_DURATION_URL, foreignDurationInput,
  foreignDurationSignal, foreignDurationWindow, replaceForeignDuration, validateForeignDuration,
} from "../lib/consensus/foreign-duration-point.ts";
import { validateSnapshot } from "../lib/consensus/history.ts";
import type { Signal, Snapshot } from "../lib/consensus/types.ts";

const cutoff = "2026-12-13T19:00:00.000Z", open = "2026-12-14T14:30:00.000Z";
const stamp = { retrievedAt: "2026-12-11T21:10:44.891Z", vintageAt: "2026-12-11T12:00:00.000Z", sha256: "7".repeat(64) };
function row(end20 = 3.43, end30 = 3.6) {
  return foreignDurationSignal({ twenty: [3.45, end20], thirty: [3.59, end30] }, stamp, cutoff);
}
function issue(...signals: Signal[]): Snapshot {
  return { schemaVersion: 1, origin: "prospective", engineVersion: "consensus-rules-2.0.0",
    id: cutoff.replace(/[:.]/g, "-"), issuedAt: cutoff, cutoff, signals, catalysts: [],
    sourcesAttempted: signals.length, collectionErrors: [] };
}
const input = (snapshot: Snapshot) => foreignDurationInput(snapshot, "2026-12-11", open);

test("the German pair is eligible only between the completed full US session and the very next opening", () => {
  const w = { from: "2026-12-10", through: "2026-12-11", closedAt: "2026-12-11T21:00:00.000Z", openAt: open };
  for (const at of ["2026-12-11T21:00:00.001Z", cutoff, "2026-12-14T14:29:59.999Z"])
    assert.deepEqual(foreignDurationWindow(at), w);
  for (const at of [w.closedAt, open, "2026-12-11T17:01:00.000Z", "2026-12-13T12:00:00Z",
    "2026-11-25T23:00:00.000Z", "2026-11-27T23:00:00.000Z", "2026-11-30T23:00:00.000Z",
    "2027-11-28T23:00:00.000Z", "2029-01-08T19:00:00.000Z"])
    assert.equal(foreignDurationWindow(at), null, at);
  // US daylight savings switches across this weekend.
  assert.deepEqual(foreignDurationWindow("2026-03-09T12:01:00.000Z"), {
    from: "2026-03-05", through: "2026-03-06", closedAt: "2026-03-06T21:00:00.000Z", openAt: "2026-03-09T13:30:00.000Z",
  });
});

test("levels remain percent, the separate signed mean is in bp, and no public horizon gets a vote", () => {
  const s = row(), snapshot = issue(s);
  assert.deepEqual(s.series, [{ date: "2026-12-11", value: -0.5 }]);
  assert.deepEqual(s.metrics.map(m => [m.value, m.date, m.unit]), [
    [3.45, "2026-12-10", "%"], [3.59, "2026-12-10", "%"], [3.43, "2026-12-11", "%"], [3.6, "2026-12-11", "%"],
  ]);
  assert.equal(s.source.name, "Deutsche Bundesbank");
  assert.equal(s.source.url, FOREIGN_DURATION_URL);
  assert.ok(s.source.attribution.includes("Source: Deutsche Bundesbank statistics."));
  assert.ok(s.source.usage.includes(FOREIGN_DURATION_TERMS));
  assert.equal(s.source.releasedAt, null);
  assert.equal(s.source.vintageAt, stamp.vintageAt);
  assert.equal(effectiveStatus(s, "2026-12-14T14:29:59.999Z"), "available");
  assert.equal(effectiveStatus(s, open), "stale");
  for (const horizon of ["daily", "weekly", "monthly"] as const) assert.equal(signalScore(s, "TLT", horizon), null);
  validateSnapshot(snapshot);
  assert.deepEqual(input(snapshot), { sourceDate: "2026-12-11", observedThrough: stamp.retrievedAt,
    anchor: FOREIGN_DURATION_ID, inputs: [FOREIGN_DURATION_ID], candidate: 1 });
  assert.equal(input(issue(row(3.44, 3.6)))?.candidate, 0); // exact offset, no floating residual
  assert.equal(input(issue(row(3.46, 3.59)))?.candidate, -1);
});

test("the TLT-only study keeps the independent control and excludes pre-registration source days", () => {
  const control: Signal = {
    id: "synthetic-rate", title: "Synthetic", shortLabel: "Test", family: "rates", status: "available",
    instruments: ["TLT"], scores: { daily: -0.1, weekly: null, monthly: null }, staleAfterDays: 7, unit: "%",
    series: [{ date: "2026-12-11", value: 1 }], metrics: [], summary: "Test", methodology: "Test", limitation: "Test",
    source: { name: "Test", url: "https://example.org/test-rate", attribution: "Test", usage: "Test",
      observedAt: "2026-12-11", releasedAt: null, retrievedAt: cutoff, frequency: "daily", sha256: "8".repeat(64) },
  };
  const snapshot = issue(control, row());
  const p = dailyPoint(snapshot, "bond-duration", "TLT", "2026-12-14");
  assert.ok(p);
  assert.equal(p.candidate, 1);
  assert.equal(p.anchor, FOREIGN_DURATION_ID);
  assert.equal(dailyPoint(issue(row()), "bond-duration", "TLT", "2026-12-14"), null);
  assert.equal(dailyPoint(snapshot, "bond-duration", "SPY", "2026-12-14"), null);
  assert.equal(dailyPoint(snapshot, "bond-duration", "MARKET", "2026-12-14"), null);
  assert.equal(dailyPoint(snapshot, "bond-duration", "TLT", "2026-12-15"), null);
  assert.equal(dailyReleaseAfter(snapshot, p, "2026-12-10T23:59:59.999Z"), true);
  assert.equal(dailyReleaseAfter(snapshot, p, "2026-12-11T00:00:00.000Z"), false);
  assert.equal(dailyReleaseAfter(snapshot, p, "2026-12-11T21:01:00.000Z"), false);
});

test("a later receipt cannot refresh an old day or make a different opening admissible", () => {
  const snapshot = issue(row());
  assert.equal(input({ ...snapshot, issuedAt: open }), null);
  assert.equal(input({ ...snapshot, issuedAt: "2026-12-12T19:00:00.000Z" }), null);
  assert.equal(input({ ...snapshot, cutoff: open, issuedAt: open }), null);
  assert.equal(foreignDurationInput(snapshot, "2026-12-10", open), null);
  assert.equal(foreignDurationInput(snapshot, "2026-12-11", "2026-12-15T14:30:00.000Z"), null);
  assert.throws(() => validateForeignDuration(snapshot.signals, "2026-12-14T23:00:00.000Z"));
  const replacement = replaceForeignDuration(snapshot, row(3.5, 3.6));
  assert.equal(replacement.signals.length, 1);
  assert.equal(input(replacement)?.candidate, -1);
  assert.equal(input(snapshot)?.candidate, 1);
  assert.equal(input(replaceForeignDuration(snapshot, null)), null);
});

test("mismatched provenance, duplicate aliases, mixed scopes and invalid clocks cannot be scored", () => {
  const original = row(), alias = { ...row(), id: "unregistered-source" };
  const gap: [number,number] = [2.45,2.46];
  Reflect.deleteProperty(gap, 1);
  assert.throws(() => foreignDurationSignal({ twenty: gap, thirty: [3.51,3.52] }, stamp, cutoff));
  for (const signals of [[original, alias], [alias], [original, row()]]) {
    assert.throws(() => validateForeignDuration(signals, cutoff));
    assert.equal(input(issue(...signals)), null);
  }
  const mutate: ((s: Signal) => void)[] = [
    s => { s.scores.daily = 1; }, s => { s.instruments.push("SPY"); }, s => { s.directionalInstruments = ["TLT"]; },
    s => { s.family = "rates"; }, s => { s.source.url += "?other"; }, s => { s.source.sha256 = "0".repeat(64); },
    s => { s.series.length = 2; },
    s => { s.source.releasedAt = s.source.vintageAt!; }, s => { s.series[0].value = 0; }, s => { s.staleAfterDays = 99; },
    s => { s.metrics.reverse(); }, s => { s.metrics[0].value = 3.451; }, s => { s.metrics[3].value = NaN; },
    s => { s.metrics[1].date = "2026-12-08"; }, s => { s.metrics[2].unit = "bp"; }, s => { s.source.attribution = ""; },
    s => { s.source.retrievedAt = "2026-12-11T21:00:00.000Z"; }, s => { s.source.retrievedAt = open; },
    s => { s.source.vintageAt = "2026-12-10T13:00:00.000Z"; }, s => { s.source.vintageAt = cutoff; },
  ];
  for (const alter of mutate) {
    const s = row();
    alter(s);
    assert.throws(() => validateForeignDuration([s], cutoff));
    assert.equal(input(issue(s)), null);
  }
});
