import test from "node:test";
import assert from "node:assert/strict";
import { timestamp, timestampWithYear, easternTime, dateLabel, localDateLabel } from "../lib/date-format.ts";

test("publication times render identically on servers and readers in different time zones", () => {
  const original = process.env.TZ;
  try {
    for (const zone of ["UTC", "America/New_York", "Asia/Tokyo", "America/Los_Angeles"]) {
      process.env.TZ = zone;
      assert.equal(timestamp("2026-11-06T13:09:00Z"), "Nov 6, 8:09 AM EST", zone);
      assert.equal(timestampWithYear("2026-07-02T04:05:00Z"), "Jul 2, 2026, 12:05 AM EDT", zone);
      assert.equal(timestampWithYear("2026-01-01T02:08:00Z"), "Dec 31, 2025, 9:08 PM EST", zone);
      assert.equal(easternTime("2026-07-02T16:30:00Z"), "12:30 PM", zone);
      assert.equal(localDateLabel("2026-11-07T01:00:00Z"), "Nov 6, 2026", zone);
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("observation dates retain their calendar day and invalid dates remain unavailable", () => {
  assert.equal(timestamp("2026-11-06"), "Nov 6, 2026");
  assert.equal(dateLabel("2026-11-06"), "Nov 6, 2026");
  assert.equal(localDateLabel("2026-11-06"), "Nov 6, 2026");
  assert.equal(timestamp("not a date"), "Time unavailable");
  assert.equal(localDateLabel(null), "Date unavailable");
});
