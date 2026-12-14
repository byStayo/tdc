import { strict as assert } from "node:assert";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { privateFlowReview, renderFlowReview, verifiedFlowReview } from "../lib/consensus/private-sec-flow-review.ts";

test("an empty or publicly readable source directory cannot generate a positive claim", async () => {
  const work = await mkdtemp(resolve(tmpdir(), "tdc-flow-board-"));
  try {
    const time = "2026-12-14T13:00:00Z";
    assert.equal(await privateFlowReview(work, time), null);
    const dir = resolve(work, ".consensus/private-sec-etf-flows/issuer-diagnostic-v1");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o755);
    assert.equal(await privateFlowReview(work, time), "review");
    assert.throws(() => verifiedFlowReview('{"funds":[]}', time));
  } finally { await rm(work, { force: true, recursive: true }); }
});

test("missing or changed originals leave the concentrations and the discrepancy off the page", () => {
  assert.equal(renderFlowReview(null), "");
  const view = renderFlowReview("review");
  assert.match(view, /filings need review/);
  assert.doesNotMatch(view, /<table|%|\$/);
});

test("concentration is shown for each side, with no participants or daily forecast", () => {
  const html = renderFlowReview({
    funds: [{
      fund: "QQQ", period: "2026-09-30", filed: "2026-12-11", acceptedAt: "2026-12-11T19:53:05Z",
      short: true, form: "N-CEN", buy: 7123, sell: 6045
    }],
    firstHalf: "within_rounding", secondHalf: "disagreement", salesGap: "123456789.12000000",
    netGap: "123456789.01000000", redemptionGap: "0.11000000",
  });
  for (const part of ["71.23%", "60.45%", "Short period", "Sep 30, 2026", "Dec 11, 2026",
    "$123,456,789.12", "$0.11", "no daily readings or votes"]) assert.ok(html.includes(part));
  assert.doesNotMatch(html, /<script|iframe|href=|accession|<img|data:|Cik|Lei/);
});
