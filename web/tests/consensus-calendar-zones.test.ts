import assert from "node:assert/strict";
import test from "node:test";
import { CALENDAR_ZONES, localDate, newYorkTimestamp } from "../lib/consensus/time.ts";

test("calendar reuse keeps local release dates independent across repeated zones and daylight changes", () => {
  const checks = [
    ["2026-12-13T01:36:13.798Z",["2026-12-12","2026-12-13","2026-12-13","2026-12-13"]],
    ["2026-07-07T22:45:00.000Z",["2026-07-07","2026-07-07","2026-07-08","2026-07-08"]],
    ["2026-03-15T04:00:00.000Z",["2026-03-15","2026-03-15","2026-03-15","2026-03-15"]],
    ["2026-11-04T04:00:00.000Z",["2026-11-03","2026-11-04","2026-11-04","2026-11-04"]],
  ] as const;
  for (const [at, dates] of [...checks,...checks.toReversed()])
    assert.deepEqual(CALENDAR_ZONES.map(zone => localDate(at,zone)), dates);
  assert.equal(newYorkTimestamp("20260308T023000"),null);
  assert.equal(newYorkTimestamp("20260309T093000"),"2026-03-09T13:30:00.000Z");
  assert.equal(newYorkTimestamp("20261102T093000"),"2026-11-02T14:30:00.000Z");
  assert.equal(newYorkTimestamp("20261101T013000"),"2026-11-01T05:30:00.000Z");
  assert.equal(newYorkTimestamp("20260703T000000"),"2026-07-03T04:00:00.000Z");
  assert.throws(() => localDate("invalid","Europe/Berlin"),RangeError);
});
