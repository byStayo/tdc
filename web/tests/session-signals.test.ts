import assert from "node:assert/strict";
import test from "node:test";
import { replaceSessionSignals, sessionSignal, validateSessionSignals, verifySessionOriginals } from "../lib/consensus/session-signals.ts";
import { effectiveStatus } from "../lib/consensus/engine.ts";
import { missingSignals } from "../lib/consensus/registry.ts";
import { replaceFirstRatePremarket } from "../lib/consensus/firstrate-premarket.ts";

const session = "2026-12-11", at = "2026-12-12T22:00:00.000Z", cutoff = "2026-12-12T23:00:00.000Z";
const sha = "9".repeat(64);
const opening = "2026-12-14T14:30:00.000Z";
const closing = "2026-12-14T21:00:00.000Z";
const regular = sessionSignal("regular", "SPY", session, at, sha, cutoff, [1]);
const exact = sessionSignal("premarket", "SPY", session, at, sha, cutoff, [-0.1,240,569,300]);
const partial = sessionSignal("premarket", "DIA", session, at, sha, cutoff, [0.2,247,569,241]);
test("early and regular measurements have separate clocks and never supply scores", () => {
  const rows = [regular,exact,partial];
  validateSessionSignals(rows, cutoff);
  for (const r of rows) {
    assert.deepEqual(r.directionalInstruments, []);
    assert.ok(Object.values(r.scores).every(v => v === null));
    assert.equal(effectiveStatus(r, cutoff), "available");
  }
  assert.equal(effectiveStatus(exact, opening), "stale");
  assert.equal(effectiveStatus(regular, opening), "available");
  assert.equal(effectiveStatus(regular, closing), "stale");
  assert.match(partial.summary, /4:07/);
  assert.throws(() => sessionSignal("regular","SPY",session,at,sha,closing,[1]));
  assert.throws(() => sessionSignal("premarket","SPY",session,at,sha,cutoff,[1,241,569,330]));
  assert.throws(() => sessionSignal("premarket","SPY",session,at,sha,cutoff,[1.21,240,569,330]));
  assert.throws(() => sessionSignal("regular","SPY",session,at,sha,cutoff,[2]));
});
test("a partial morning cannot remove an exact-minute gap or replace a current tape", () => {
  const result = replaceSessionSignals(missingSignals(cutoff), [exact, partial, regular], cutoff);
  const needed = result.find(s => s.id === "previous-premarket-bars")!.instruments;
  assert.ok(needed.includes("DIA") && !needed.includes("SPY"));
  assert.equal(result.find(s => s.id === "premarket-bars")!.status, "unavailable");
  assert.equal(result.find(s => s.id === "daily-prices")!.status, "unavailable");
  const manual = replaceSessionSignals(replaceFirstRatePremarket(result, undefined, opening), undefined, opening);
  assert.ok(manual.find(s => s.id === "previous-premarket-bars")!.instruments.includes("SPY"));
  assert.deepEqual(manual.filter(s => s.id.startsWith("mh-session-")), [regular]);
});
test("validation rejects any unreviewed scope, field, late receipt, direction or missing native evidence", async () => {
  for (const edit of [
    { instruments: ["MARKET"] }, { scores: {...regular.scores, daily: 1} }, { title: "changed" },
    { source: { ...regular.source, retrievedAt: opening } }, { metrics: [{...regular.metrics[0], value: -1}] },
    { id: "mh-session-other" }, { price: 1 },
  ]) assert.throws(() => validateSessionSignals([{...regular, ...edit} as typeof regular],cutoff));
  await assert.rejects(verifySessionOriginals("/not-a-publication-root", [exact], cutoff), /private originals/);
});
