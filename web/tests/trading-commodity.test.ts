import { strict as assert } from "node:assert";
import test from "node:test";
import { exchangeSession, exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { checkArcaSummary } from "../lib/consensus/trading-commodity-cta.ts";
import { compareTradingCommodity, tradingCommodityBars } from "../lib/consensus/trading-commodity.ts";
import { renderDownloadCheck } from "../lib/consensus/private-study-board.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";

const through = "2026-12-11", cutoff = "2026-12-14T13:00:00.000Z";
const days = exchangeSessions("2026-11-20", through);
const receipt = {
  symbol: "QQQ" as const, source: "https://trading-commodity.com/download/qqq/", sha256: "1".repeat(64),
  started: "2026-12-14T12:59:55.000+00:00", retrieved: "2026-12-14T12:59:56.000+00:00", modified: "2026-12-11T22:00:00+00:00",
  bars: days.map(session => ({ session, open: "100.00", close: "110.00" }))
};
const bars = tradingCommodityBars(receipt, "QQQ", through, cutoff);
const listing = {
  symbol: "QQQ" as const, from: days[0], through, receivedAt: cutoff, sha256: "a".repeat(64),
  rows: days.map(session => ({ session, price: 110, shares: 500, earlyClose: session === "2026-11-27", printedAt: exchangeSession(session)!.closeAt }))
};

test("verified consecutive sessions include the short close and skip Thanksgiving", () => {
  assert.equal(bars.length, 15);
  assert.equal(days.includes("2026-11-26"), false);
  assert.equal(days.includes("2026-11-27"), true);
  assert.equal(compareTradingCommodity(bars, bars, listing).listingMatches, 15);
  assert.equal(compareTradingCommodity(bars, bars).listingChecked, 0);
});
test("an unrecognised link, noncent price, substituted symbol or invalid clock prevents ingestion", () => {
  const patches = [
    { source: receipt.source + "?alternate" }, { sha256: "abc" }, { modified: "2026-12-11T21:00:00+00:00" },
    { modified: "2026-11-31T22:00:00+00:00" }, { started: receipt.retrieved, retrieved: receipt.started },
    { retrieved: "2026-12-14T13:00:01+00:00" }, { started: "2026-12-14T12:50:00+00:00" },
    { bars: receipt.bars.toReversed() }, { bars: receipt.bars.slice(1) },
    ...["-1.00", "0.00", "2.231", "Infinity", "1e3"].map(open => ({ bars: receipt.bars.map(row => ({ ...row, open })) })),
  ];
  for (const patch of patches) assert.throws(() => tradingCommodityBars({ ...receipt, ...patch }, "QQQ", through, cutoff));
  assert.throws(() => tradingCommodityBars(receipt, "TLT", through, cutoff));
});
test("exact equality, thresholds, direction and listing evidence are independent", () => {
  const sample = structuredClone(bars), closes = structuredClone(listing);
  sample[0].open = 100.03;
  sample[1].close = 110.17;
  sample[2].open = 113;
  closes.rows[3].price = 109.99;
  const result = compareTradingCommodity(sample, bars, closes);
  assert.deepEqual(result.exceptions, [
    { day: days[1], open: false, close: true, direction: false },
    { day: days[2], open: true, close: false, direction: true },
  ]);
  assert.deepEqual(result.listingDifferences, [days[1], days[3]]);
  assert.equal(result.sameDirection, 14);
  assert.equal(result.opensEqual, 13);
  assert.equal(result.regularWithinLimits, 13);
  assert.throws(() => compareTradingCommodity(sample, bars.concat(bars[0])));
  assert.throws(() => compareTradingCommodity(sample, bars, { ...listing, rows: listing.rows.slice(1) }));
  assert.throws(() => compareTradingCommodity(sample, bars.slice(0, 14)));
});
test("Arca replay requires every final primary summary including the holiday session", () => {
  const tape = bars.map(bar => ({
    ...exchangeSession(bar.session)!, ...bar, symbol: "SPY" as const,
    summaryAt: new Date(Date.parse(exchangeSession(bar.session)!.closeAt) + 4 * 3600000).toISOString()
  }));
  const sample = structuredClone(bars);
  sample[3].open = 100.04;
  const checked = checkArcaSummary(sample, tape, "SPY");
  assert.equal(checked.opensWithinLimits, 14);
  assert.equal(checked.closesEqual, 15);
  assert.equal(checked.differences[0].day, days[3]);
  assert.throws(() => checkArcaSummary(bars, tape, "IWM"));
  const short = tape.find(t => t.session === "2026-11-27")!;
  short.summaryAt = short.closeAt;
  assert.throws(() => checkArcaSummary(bars, tape, "SPY"));
});
test("the private monitor contains comparison counts and no confidential details", () => {
  const byFund = RANGE_FUNDS.map(fund => ({
    fund, ...compareTradingCommodity(bars, bars),
    arca: null, shortenedCloseEqual: true, shortVolumeVerified: null, sourceSha256: receipt.sha256, referenceSha256: listing.sha256
  }));
  const html = renderDownloadCheck({ byFund, scope: "private_source_check", from: days[0], through, listedThrough: through, source: "https://trading-commodity.com", checkedAt: cutoff, identity: "x", settlements: 0, trained: false, sessions: days.length });
  assert.match(html, /75 of 75 daily/);
  assert.match(html, /5 of 5 listing/);
  assert.doesNotMatch(html, /\.json|\.csv|110\.00|1{64}|a{64}/);
  assert.match(renderDownloadCheck("review"), /Waiting/);
  const timedOut = renderDownloadCheck("timeout");
  assert.match(timedOut, /Local verification timed out/);
  assert.doesNotMatch(timedOut, /Waiting|<table|\.json|\.csv/);
});

test("listing proof is bound to all five downloads and consistent exception counts", async () => {
  const { verifiedArcaTotals } = await import("../lib/consensus/trading-commodity.ts");
  const { digest } = await import("../lib/consensus/history.ts");
  const pages = RANGE_FUNDS.map(f => digest(f));
  const fields = {
    through, sessions: 15, scope: "private_arca_participant_summary",
    pages: digest(pages), sources: digest("test only"), settlements: 0,
    byFund: (["SPY", "IWM", "DIA"] as const).map(fund => ({
      fund, sessions: 15, opensEqual: 5, opensWithinLimits: 14, closesEqual: 15, sameDirection: 15,
      differences: [{ day: days[1], open: false, close: true, within: false, sign: true }]
    })),
  };
  const make = () => ({ fields, sha256: digest(fields) });
  const valid = verifiedArcaTotals(make(), through, pages);
  assert.deepEqual(valid.map(v => v.listingMatches), [15, 15, 15]);
  assert.deepEqual(valid[1].opensMissed, [days[1]]);
  assert.throws(() => verifiedArcaTotals(make(), through, pages.toReversed()));
  assert.throws(() => verifiedArcaTotals(make(), days[12], pages));
  const changed = make(); fields.byFund[0].opensWithinLimits = 15;
  assert.throws(() => verifiedArcaTotals(changed, through, pages));
  assert.throws(() => verifiedArcaTotals(make(), through, pages));
  fields.byFund[0].differences = [];
  fields.byFund[2].differences[0].day = "2026-11-26";
  assert.throws(() => verifiedArcaTotals(make(), through, pages));
});

test("the full-precision control must agree at the original sub-cent value", async () => {
  const { fullPrecisionComparison } = await import("../lib/consensus/trading-commodity-agreement.ts");
  const pairs = exchangeSessions("2026-11-03", "2026-12-11").map(session => ({ session, open: 100.002, close: 100.005 }));
  const changed = structuredClone(pairs);
  changed[5].open = 100;
  changed[8].close = 100;
  const result = fullPrecisionComparison(changed, pairs, pairs);
  assert.deepEqual([result.dates, result.opens, result.closes, result.directions], [28, 27, 27, 27]);
  assert.equal(result.differences.length, 2);
  assert.equal(result.differences[0].otherOpenAgrees, true);
  assert.equal(result.differences[1].sameDirection, false);
  assert.doesNotMatch(JSON.stringify(result), /100\.00/);
  assert.throws(() => fullPrecisionComparison(pairs.slice(1), pairs, pairs));
  assert.throws(() => fullPrecisionComparison(pairs, pairs.toReversed(), pairs));
  pairs[0].open = NaN;
  assert.throws(() => fullPrecisionComparison(pairs, pairs, pairs));
});
