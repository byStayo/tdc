import assert from "node:assert/strict";
import test from "node:test";
import { currentCommunity, RANKED_FEED_DAY, type CommunitySample } from "../lib/community.ts";
import { researchCoverage } from "../lib/consensus/family-comparison.ts";
import { INSTRUMENTS } from "../lib/consensus/types.ts";
import type { PanelRow } from "../lib/consensus/directional-panel.ts";

const rows: PanelRow[] = [
  { id: "rates", label: "Rates", score: 1, kind: "issued", rule: "a", reason: "A", sources: [] },
  { id: "capital", label: "Capital", score: 0, kind: "observed", rule: "b", reason: "B", sources: [] },
  { id: "retail", label: "Retail", score: -1, kind: "observed", rule: "c", reason: "C", sources: [] },
  { id: "social", label: "Social", score: null, kind: "pending", rule: "d", reason: "D", sources: [] },
  { id: "news", label: "News", score: null, kind: "pending", rule: "e", reason: "E", sources: [] },
];
const data = () => ({
  directions: {
    version: "daily-evidence-balance-v13",
    instruments: INSTRUMENTS.map(instrument => ({ instrument, rows: instrument === "QQQ" ? rows.toReversed() : [...rows] })).reverse(),
  }
});
const sample: CommunitySample = {
  schemaVersion: 1, method: RANKED_FEED_DAY, id: "a".repeat(64),
  startedAt: "2026-10-01T09:00:00.000Z", endedAt: "2026-10-02T09:00:00.000Z", expiresAt: "2026-10-03T09:00:00.000Z",
  minimumParticipants: 10, receivedEvents: 990,
  readings: INSTRUMENTS.map(instrument => {
    const participants = instrument === "MARKET" ? 60 : instrument === "TLT" ? 9 : 10;
    return { instrument, participants, distribution: participants < 10 ? null : { upward: 3, downward: 0, mixed: 0, unclassified: participants - 3 } };
  }),
};

test("the live comparison adds only eligible accounts for the right ETF and clears at expiry", () => {
  const original = data();
  const prior = structuredClone(original);
  const expires = Date.parse(sample.expiresAt);
  const live = researchCoverage(original, currentCommunity(sample, expires - 1));
  const expired = researchCoverage(original, currentCommunity(sample, expires));
  assert.equal(live.size, INSTRUMENTS.length);
  for (const scope of INSTRUMENTS) {
    const reading = live.get(scope)!;
    assert.equal(reading.count, scope === "TLT" ? 3 : 4);
    assert.equal(reading.cells.get("social")?.state, scope === "TLT" ? "pending" : "social");
    assert.equal(reading.cells.get("social")?.participants, scope === "TLT" ? undefined : scope === "MARKET" ? 60 : 10);
    assert.equal(reading.cells.get("news")?.state, "pending");
    assert.equal(reading.cells.get("rates")?.state, "up");
    assert.equal(reading.cells.get("capital")?.state, "flat");
    assert.equal(reading.cells.get("retail")?.state, "down");
    assert.equal(expired.get(scope)?.count, 3);
    assert.equal(expired.get(scope)?.cells.get("social")?.participants, undefined);
  }
  assert.deepEqual(original, prior);
  assert.deepEqual(expired, researchCoverage(original, null));
});

test("damaged or duplicated research cells cannot silently overstate coverage", () => {
  const d = data(), first = d.directions.instruments[0];
  d.directions.instruments.push(first);
  assert.throws(() => researchCoverage(d, null), /Repeated daily research scope/);
  d.directions.instruments.pop();
  first.rows.push(rows[0]);
  assert.throws(() => researchCoverage(d, null), /Repeated daily research family/);
  first.rows.pop();
  first.rows[3] = { ...rows[3], kind: "issued", score: 0 };
  assert.throws(() => researchCoverage(d, null), /Archived social/);
  first.rows[3] = rows[3];
  first.rows[1] = { ...rows[1], kind: "pending" };
  assert.throws(() => researchCoverage(d, null), /Unverified daily reading/);
  first.rows[1] = { ...rows[1], score: 2 as PanelRow["score"] };
  assert.throws(() => researchCoverage(d, null), /Unverified daily reading/);
});

test("even a mismatched sample cannot expose a small contributor count", () => {
  const edited = structuredClone(sample);
  edited.readings.at(-1)!.distribution = { upward: 9, downward: 0, mixed: 0, unclassified: 0 };
  assert.throws(() => currentCommunity(edited, Date.parse(edited.endedAt)), /Small sample/);
  const hidden = researchCoverage(data(), edited).get("TLT")!.cells.get("social")!;
  assert.equal(hidden.state, "pending");
  assert.equal("participants" in hidden, false);
});
