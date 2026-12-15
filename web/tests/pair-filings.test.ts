import assert from "node:assert/strict";
import test from "node:test";
import { extendedResearchSessions } from "../lib/consensus/extended-research-calendar.ts";
import { reconcileFilings } from "../lib/consensus/paired-flow-filings.ts";
import { renderFilingProgress } from "../lib/consensus/private-pair-filings.ts";
import { pairPolicy, securities, type PairSeries } from "../lib/consensus/paired-flow-source.ts";

const periods = [
  ["2025-09-01", "2025-11-30"], ["2025-12-01", "2026-02-28"],
  ["2026-03-01", "2026-05-31"], ["2026-06-01", "2026-08-31"],
];
function sample() {
  const days = extendedResearchSessions("2025-09-01", "2026-09-01");
  const history: PairSeries[] = [];
  const ledger: Parameters<typeof reconcileFilings>[1] = {};
  let serial = 100000;
  for (const pair of pairPolicy.pairs) for (const leg of [pair.long, pair.inverse]) {
    const owner = securities.find(v => v.ticker === leg.ticker)!;
    const daily = days.slice(1).map((d, i) => ({
      navDate: days[i], countDate: days[i], d, src: "capture", house: "ProShares",
      flow: (i + 1) * (leg === pair.long ? 2 : 1),
    }));
    history.push({ ...owner, daily, asOf: days.at(-1)!, at: "", sha256: "", url: "" });
    ledger[leg.ticker] = { filings: periods.map(([periodStart, periodEnd]) => {
      const sales = daily.filter(v => v.navDate >= periodStart && v.navDate <= periodEnd)
        .reduce((a,v) => a + v.flow, 0);
      return {
        symbol: leg.ticker, registrantCik: 1174610, seriesId: leg.series, classId: leg.shareClass,
        accession: "0001174610-26-" + serial++, periodStart, periodEnd, currency: "USD",
        netShareSalesUsd: String(sales), shareSalesUsd: String(sales + 30), redemptionsUsd: "30",
        distributionReinvestmentsUsd: "7000",
      };
    }) };
  }
  return { history, ledger };
}

test("align by order date across a weekend and quarter boundary, exclude distribution reinvestment", () => {
  const { history, ledger } = sample();
  const report = reconcileFilings(history, ledger);
  assert.equal(report.ordersPerFund, 251);
  assert.equal(report.nonzeroReinvestmentReports, 40);
  assert.equal(report.funds.roundingMatches, 40);
  assert.equal(report.pairs.sameSign, 20);
  assert.equal(report.pairs.roundingMatches, 20);
  assert.equal(report.votesAdded, 0);
  const html = renderFilingProgress(report);
  assert.match(html, /20\/20/);
  assert.doesNotMatch(html, /7000|redemptionsUsd|0001174610|[0-9a-f]{64}/);
});

test("one ambiguous daily value suppresses its class and entire pair for the correct quarter", () => {
  for (const flag of [{ spanDays: 2 }, { held: true }, { split: 3 }, { flow: null }, { countDate: null }]) {
    const { history, ledger } = sample();
    Object.assign(history[1].daily.find(r => r.navDate === "2025-11-28")!, flag);
    const report = reconcileFilings(history, ledger);
    assert.deepEqual(report.gaps, [{ ticker: "SDS", period: "2025-11-30", missingOrderDates: ["2025-11-28"] }]);
    assert.equal(report.pairs.complete, 19);
    assert.equal(report.funds.complete, 39);
  }
});

test("zero, negative and positive amounts are distinct even within rounding", () => {
  const { history, ledger } = sample();
  for (const r of history[0].daily) if (r.navDate! <= "2025-11-30") r.flow = 0;
  Object.assign(ledger.SSO.filings[0], { shareSalesUsd: "29.999999999999", netShareSalesUsd: "-0.000000000001" });
  const report = reconcileFilings(history, ledger);
  assert.equal(report.funds.sameSign, 39);
  assert.equal(report.funds.roundingMatches, 40);
  assert.deepEqual(report.signDifferences, [{ ticker: "SSO", period: "2025-11-30" }]);
  assert.match(renderFilingProgress(report), /opposite directions for SSO/);
});

test("separate rounding from sign and reject missing, repeated or substituted filing identity", () => {
  const { history, ledger } = sample();
  const a = ledger.SSO.filings[0];
  const n = history[0].daily.filter(r => r.navDate! <= a.periodEnd).length;
  const half = Number(a.netShareSalesUsd) + n / 2;
  Object.assign(a, { redemptionsUsd: "0", netShareSalesUsd: String(half), shareSalesUsd: String(half) });
  assert.equal(reconcileFilings(history, ledger).funds.roundingMatches, 40);
  a.netShareSalesUsd = a.shareSalesUsd = String(half + 0.01);
  assert.equal(reconcileFilings(history, ledger).funds.roundingMatches, 39);
  for (const patch of [{ netShareSalesUsd: "2" }, { classId: "wrong" }, { currency: "EUR" },
    { accession: ledger.SDS.filings[0].accession }, { periodEnd: ledger.SDS.filings[1].periodEnd }]) {
    const copy = structuredClone(ledger);
    Object.assign(copy.SSO.filings[0], patch);
    assert.throws(() => reconcileFilings(history, copy));
  }
  delete ledger.SDS;
  assert.throws(() => reconcileFilings(history, ledger));
  assert.match(renderFilingProgress("review"), /Recheck/);
  assert.equal(renderFilingProgress(null), "");
});
