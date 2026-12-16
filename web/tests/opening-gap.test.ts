import test from "node:test";
import assert from "node:assert/strict";
import { openingGap } from "../lib/consensus/opening-gap.ts";
import { nextRuleTarget } from "../lib/consensus/daily-rule-window.ts";
import { scheduledOpening } from "../lib/consensus/preopen-receipt.ts";

test("the weekday collection sees the previous green record and today's outstanding issue separately", () => {
  const previous = "2026-12-15T12:53:18.971Z";
  const at = "2026-12-16T12:48:00.000Z";
  const prior = nextRuleTarget(previous);
  assert.equal(prior, "2026-12-15");
  assert.equal(scheduledOpening(previous, at).status, "stale_edition");
  const gap = openingGap(prior, at);
  assert.equal(gap?.status, "before_issue");
  assert.equal(gap.session, "2026-12-16");
  assert.equal(gap.issueTarget, "2026-12-15");
  assert.equal(gap.dueAt, "2026-12-16T13:00:00.000Z");
  assert.equal(gap.openAt, "2026-12-16T14:30:00.000Z");
  assert.equal(openingGap(prior, "2026-12-16T13:00:00.000Z")?.status, "issue_due");
  assert.equal(openingGap(prior, "2026-12-16T14:29:59.999Z")?.status, "issue_due");
  assert.equal(openingGap(prior, "2026-12-16T14:30:00.000Z")?.status, "missed");
});

test("a matching morning or evening issue still needs its own witness, outside this diagnostic", () => {
  const at = "2026-12-16T13:02:00.000Z";
  for (const time of ["2026-12-15T22:30:00.000Z", "2026-12-16T12:57:00.000Z"]) {
    assert.equal(openingGap(nextRuleTarget(time), at), null);
    assert.equal(scheduledOpening(time, at).status, "verify");
  }
  assert.equal(openingGap("2026-12-15", "2026-12-16T04:59:59.999Z"), null);
  assert.equal(openingGap("2026-12-15", "2026-12-16T05:00:00.000Z")?.status, "before_issue");
});

test("check the exchange calendar and the local clock across breaks, closures and daylight saving", () => {
  assert.equal(openingGap("2026-12-11","2026-12-13T12:48:00.000Z"), null);
  assert.equal(openingGap("2026-12-11","2026-12-14T12:48:00.000Z")?.status, "before_issue");
  assert.equal(openingGap("2026-12-10","2026-12-14T12:48:00.000Z")?.status, "older_issue");
  assert.equal(openingGap("2026-11-25","2026-11-26T13:15:00.000Z"), null);
  assert.equal(openingGap("2026-11-25","2026-11-27T12:48:00.000Z")?.status, "before_issue");
  assert.equal(openingGap("2026-06-12","2026-06-15T11:59:59.999Z")?.status, "before_issue");
  assert.equal(openingGap("2026-06-12","2026-06-15T12:00:00.000Z")?.status, "issue_due");
  assert.equal(openingGap("2026-06-12","2026-06-15T13:30:00.000Z")?.status, "missed");
});

test("calendar and timestamp failures never become an ordinary pending issue", () => {
  assert.equal(openingGap("2026-12-11", "2100-01-05T12:48:00.000Z")?.status, "calendar_review");
  for (const target of [null, "2026-12-12", "bad"]) {
    assert.equal(openingGap(target, "2026-12-14T12:48:00.000Z")?.status, "calendar_review");
  }
  assert.throws(() => openingGap("2026-12-14", "2026-12-14T13:00:00Z"));
});
