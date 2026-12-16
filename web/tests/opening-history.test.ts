import { strict as assert } from "node:assert";
import test from "node:test";
import { openingRow, type OpeningEntry } from "../lib/consensus/opening-history.ts";
import { renderOpeningHistory } from "../lib/consensus/private-study-board.ts";

const day = "2026-12-14", issue = day + "T13-00-00-000Z";
const trading = day + "T15:12:00.000Z", closed = day + "T21:20:00.000Z";
const receipt = { proof: "confirmed" as const, observedAt: day + "T13:06:30.000Z" };
const comparison: OpeningEntry = { scope: "MARKET", fund: "IWM", family: "international", status: "witnessed" };

test("one IWM outcome can support three distinct comparisons while other funds remain pending", () => {
  const entries: OpeningEntry[] = [
    { ...comparison, status: "admitted" },
    { ...comparison, scope: "IWM", status: "settling" },
    { ...comparison, scope: "IWM", family: "analysts" },
    { ...comparison, fund: "SPY" },
  ];
  const row = openingRow(day, closed, issue, receipt, ["IWM"], entries);
  assert.equal(row.funds.length, 5);
  assert.equal(row.funds.filter(f => f.settled).length, 1);
  assert.deepEqual(row.funds[2], { fund: "IWM", settled: true, enrolled: 3, admitted: 1, settling: 1 });
  const html = renderOpeningHistory([row]);
  assert.match(html, /1 of 3 admitted/);
  assert.match(html, /Check eligibility/);
  assert.match(html, /Awaiting price/);
  assert.match(html, /In review/);
  assert.doesNotMatch(html, /<script|https?:|\.json|probability|candidate|labelCommitment/);
});

test("private checks show progress without settling a public price or admitting a comparison", () => {
  const row = openingRow(day, closed, issue, receipt, [], [comparison]);
  assert.doesNotMatch(renderOpeningHistory([row]), /Private check/);
  row.privateCheck = { checkedAt: closed, verified: ["IWM", "TLT"], eligible: ["IWM"] };
  const html = renderOpeningHistory([row]);
  assert.equal(html.match(/Private pending/g)?.length, 3);
  assert.equal(html.match(/Private verified/g)?.length, 2);
  assert.match(html, /Private verified · excluded/);
  assert.match(html, /0 of 1 admitted/);
  assert.match(html, /Awaiting price/);
  assert.doesNotMatch(html, /Price verified|returnPct|actualDirection|probability|candidate|labelCommitment/);
  row.privateCheck = "review";
  assert.match(renderOpeningHistory([row]), /Recheck private evidence/);
  assert.doesNotMatch(renderOpeningHistory([row]), /Private verified|Private pending/);
});

test("private sample and independent closing checks can differ without changing settlement",()=>{
  const row=openingRow(day,closed,issue,receipt,[],[comparison]);
  assert.doesNotMatch(renderOpeningHistory([row]),/MarketParquet|Sample matched/);
  row.privateCheck={checkedAt:closed,verified:["IWM"],eligible:["IWM"]};
  row.sampleCheck={checkedAt:closed,matched:["SPY","IWM","DIA","TLT"],eligible:["SPY","QQQ","IWM","DIA"],
    exDates:["IWM","TLT"],adjusted:["IWM"]};
  const html=renderOpeningHistory([row]);
  assert.match(html,/MarketParquet · 4 of 5/);
  assert.equal(html.match(/Sample matched/g)?.length,4);
  assert.equal(html.match(/Sample differed/g)?.length,1);
  assert.match(html,/Sample matched · excluded/);
  assert.match(html,/Ex-date verified/);
  assert.match(html,/Ex-date pending/);
  assert.equal(html.match(/Private verified/g)?.length,1);
  assert.equal(html.match(/Price pending/g)?.length,5);
  assert.match(html,/0 of 1 admitted/);
  assert.doesNotMatch(html,/Price verified|returnPct|actualDirection|probability|candidate|labelCommitment/);
  row.sampleCheck="review";
  assert.match(renderOpeningHistory([row]),/Recheck MarketParquet/);
  assert.doesNotMatch(renderOpeningHistory([row]),/Sample matched|Sample differed/);
});

test("a missing issue, an incomplete proof, and an opening with no entries have different meanings", () => {
  const noIssue = openingRow(day, trading, null, { proof: "missing", observedAt: null }, [], []);
  assert.equal(noIssue.proof, "no_issue");
  assert.match(renderOpeningHistory([noIssue]), /No pre-open issue/);
  assert.match(renderOpeningHistory([{ session: day, proof: "review" }]), /Verify the opening records/);
  const quiet = openingRow(day, trading, issue, receipt, [], []);
  assert.match(renderOpeningHistory([quiet]), /No entries/);
  assert.match(renderOpeningHistory("review"), /Check the registration records/);
  assert.equal(renderOpeningHistory([]), "");
});

test("unfinished or contradictory records cannot raise an admission count", () => {
  assert.throws(() => openingRow(day, trading, issue, receipt, ["IWM"], [comparison]));
  assert.throws(() => openingRow(day, closed, issue, receipt, [], [{ ...comparison, status: "admitted" }]));
  assert.throws(() => openingRow(day, closed, issue, receipt, [], [comparison, comparison]));
  assert.throws(() => openingRow(day, closed, issue, receipt, [], [{ ...comparison, scope: "SPY" }]));
  assert.throws(() => openingRow(day, closed, issue, { proof: "earlier", observedAt: null }, [], [comparison]));
  assert.throws(() => openingRow(day, receipt.observedAt, issue, receipt, [], []));
});
