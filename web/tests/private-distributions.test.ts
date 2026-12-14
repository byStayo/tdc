import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarReadAt, issuerSummary, pendingDistribution, startDistributionReview, verifyIssuerDates } from "../lib/consensus/private-distributions.ts";
import { renderDistributions } from "../lib/consensus/private-study-board.ts";
import { exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { ETF_SYMBOLS } from "../lib/consensus/marketparquet.ts";

const asOf = "2026-12-14T12:25:00.000Z";
const through = "2026-12-11";
const plan = () => startDistributionReview(asOf)!;
const reports = (end = through) => ETF_SYMBOLS.map(fund => ({
  fund, dates: [{ ex: "2026-09-18", pay: "2026-10-13" }, ...plan().filter(x => x.fund === fund && x.ex <= end && !x.optional)
    .map(({ ex, pay }) => ({ ex, pay }))]
}));

test("the calendar counts cash only across the ex-date and never treats a payout as a new adjustment", () => {
  const q = plan();
  assert.equal(startDistributionReview("2026-12-14T12:14:31.999Z"), null);
  assert.equal(startDistributionReview(calendarReadAt)?.length, 14);
  assert.equal(startDistributionReview("2027-02-01T05:00:00.000Z"), null);
  pendingDistribution(q, "TLT", exchangeSessions("2026-11-27", "2026-12-03"), true);
  pendingDistribution(q, "TLT", exchangeSessions("2026-12-01", "2026-12-04"), true);
  pendingDistribution(q, "DIA", exchangeSessions("2026-12-11", "2026-12-15"), false);
  pendingDistribution(q, "IWM", exchangeSessions("2026-12-14", "2026-12-18"), false);
  pendingDistribution(q, "TLT", ["2026-12-18"], false);
  const status = verifyIssuerDates(q, through, reports());
  assert.deepEqual(status.events.filter(x => x.open || x.overdue).map(x => [x.fund,x.ex,x.overdue,x.open,x.posted]), [
    ["TLT", "2026-12-01", 1, 0, true],
    ["IWM", "2026-12-15", 0, 1, false]
  ]);
  assert.equal(status.histories, 5);
  assert.deepEqual(issuerSummary(null), {status:"outside_review"});
  assert.deepEqual(issuerSummary("review"), {status:"review"});
  assert.deepEqual(issuerSummary(status), { status:"verified", through, histories:5, distributions:10 });
  const view = renderDistributions(status);
  assert.match(view, /All 5 issuer files/);
  assert.match(view, /Jan 29, 2027/);
  assert.doesNotMatch(view, /(?:raw|sha256|private-|\.json|returnPct|\$[0-9])/i);
  assert.equal(renderDistributions(null), "");
  assert.match(renderDistributions("review"), /Verify all five/);
});

test("all five quarter-end schedules require observed records after the ex-date", () => {
  const q = plan();
  assert.deepEqual(q.filter(x => x.ex > through && !x.optional).map(x => [x.fund, x.ex]), [
    ["IWM", "2026-12-15"], ["SPY", "2026-12-18"], ["DIA", "2026-12-18"],
    ["TLT", "2026-12-18"], ["QQQ", "2026-12-21"]
  ]);
  assert.throws(() => verifyIssuerDates(q, "2026-12-15", reports()), /missing issuer/);
  assert.throws(() => verifyIssuerDates(q, through, reports().slice(1)), /Missing issuer/);
  const changed = reports();
  changed.find(x => x.fund === "DIA")!.dates.at(-1)!.pay = "2026-12-11";
  assert.throws(() => verifyIssuerDates(q, through, changed), /changed/);
  const extra = reports();
  extra[0].dates.push({ ex: "2026-12-10", pay: "2026-12-14" });
  assert.throws(() => verifyIssuerDates(q, through, extra), /changed/);
  assert.throws(() => verifyIssuerDates(q, through, reports("2026-12-15")), /Invalid/);
  const full = verifyIssuerDates(q, "2026-12-31", reports("2026-12-31"));
  assert.equal(full.events.length, 10);
  assert(full.events.every(x => x.posted && !x.optional));
});
