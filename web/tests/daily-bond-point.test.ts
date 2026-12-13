import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { verifyBondInput } from "../lib/consensus/daily-bond-original.ts";
import { bondFxAnchor, dailyBondInput } from "../lib/consensus/daily-bond-point.ts";
import { ETF_CASH_SOURCES } from "../lib/consensus/corporate-adjustment.ts";
import { validateDailyBreadth, withDailyBreadth } from "../lib/consensus/daily-rule-breadth.ts";
import { dailyPoint } from "../lib/consensus/daily-rule-features.ts";
import { auctionGroups, DEALER_SURVEYS, dealerOutlookSignal } from "../lib/consensus/dealer-auction-outlook.ts";
import { retainDealerOutlook } from "../lib/consensus/dealer-auction-source.ts";
import { ECB_FIXES, FX_CURRENCIES } from "../lib/consensus/ecb-fixes.ts";
import { exchangeSession, exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { marketHistoryActionCachePath, sealMarketHistoryActionCapture } from "../lib/consensus/market-history-actions.ts";
import { listingCloseUrl, tltSplitUrl } from "../lib/consensus/market-history-auctions.ts";
import { MARKET_HISTORY_ETF_IDS } from "../lib/consensus/market-history-boundaries.ts";
import { RANGE_FUNDS, type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { loadTltAuctionTrend } from "../lib/consensus/tlt-auction-source.ts";
import { auctionTrendSignal } from "../lib/consensus/tlt-auction-trend.ts";
import { auctionId, currencyEffect, fxIds } from "../lib/consensus/tlt-currency.ts";
import { tltCloseSignal } from "../lib/consensus/tlt-close-signal.ts";
import { attachCurrencyEffect, retainEcb, selectTltTrend } from "../lib/consensus/tlt-currency-source.ts";
import { buybackChange } from "../lib/consensus/treasury-buybacks.ts";
import { buybackIndex, buybackPlan, parseBuybacks } from "../lib/consensus/treasury-buybacks-source.ts";
import { INSTRUMENTS, type Signal, type Snapshot } from "../lib/consensus/types.ts";
import { durableJSON } from "../lib/publication-storage.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
function issue(signals: Signal[], cutoff: string): Snapshot {
  return { schemaVersion: 1, id: cutoff.replace(/[:.]/g,"-"), issuedAt: cutoff, cutoff,
    engineVersion: "consensus-rules-2.0.0", origin: "prospective", signals, catalysts: [],
    sourcesAttempted: signals.length, collectionErrors: [] };
}
async function sandbox(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "daily-bond-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
function withControl(snapshot: Snapshot, date: string) {
  const control: Signal = {
    id: "test-rates", title: "Synthetic rate", shortLabel: "Test", family: "rates", status: "available",
    instruments: ["TLT"], scores: { daily: -0.1, weekly: null, monthly: null }, staleAfterDays: 7, unit: "%",
    series: [{ date, value: 1 }], metrics: [], summary: "Synthetic", methodology: "Synthetic", limitation: "Synthetic",
    source: { name: "Synthetic", url: "https://example.org/test-rate", attribution: "Synthetic", usage: "Test",
      observedAt: date, releasedAt: null, retrievedAt: snapshot.cutoff, frequency: "daily", sha256: sha(date) },
  };
  return { ...snapshot, signals: [...snapshot.signals, control] };
}

const surveyAt = "2026-11-05T13:12:00.000Z", firstSeen = "2026-11-05T13:08:24.682Z";
const surveyOpen = "2026-11-05T14:30:00.000Z";
const surveyPoint = (s: Snapshot) => dailyBondInput("analysts", s, "2026-11-04", surveyOpen);
function survey(means = [18,15,25,22], first = firstSeen) {
  const previous = { date: "2026-04-30", respondents: 26, target: 2027, means: [19,16,26,23] };
  const current = { date: "2026-10-31", respondents: 25, target: 2027, means };
  return issue([dealerOutlookSignal(previous, current, { sha256: sha("pair"), retrievedAt: surveyAt },
    surveyAt, first)], surveyAt);
}

test("the nearest common FY revision uses all four trimmed means and only the first verified window", () => {
  const s = survey(), [r] = s.signals;
  assert.deepEqual(surveyPoint(s), {
    sourceDate: "2026-10-31", observedThrough: surveyAt, anchor: r.id, inputs: [r.id], candidate: 1,
  });
  assert.equal(surveyPoint(survey([19,16,26,23.1]))?.candidate, -1);
  assert.equal(surveyPoint(survey([19.1,15.9,26,23]))?.candidate, 0);
  const edition = withControl(s, "2026-11-04");
  assert.equal(dailyPoint(edition, "bond-growth-revisions", "TLT", "2026-11-05"),null,
    "a semiannual survey cannot stand in for daily corporate target revisions");
  assert.equal(surveyPoint(survey(undefined, "2026-11-04T14:30:00.000Z")), null);
  assert.equal(surveyPoint(survey(undefined, "2026-11-04T14:30:00.001Z"))?.candidate, 1);
  assert.equal(surveyPoint({ ...s, issuedAt: surveyOpen }), null);
  const refresh = "2026-11-06T13:00:00.000Z";
  const reread = issue([{ ...r, source: { ...r.source, retrievedAt: refresh, sha256: sha("new index") } }], refresh);
  assert.equal(dailyBondInput("analysts", reread, "2026-11-05", "2026-11-06T14:30:00.000Z"), null);
  const afterShort = "2026-11-30T13:00:00.000Z";
  const short = issue([{ ...r, dealerFirstSeenAt: afterShort, source: { ...r.source, retrievedAt: afterShort } }], afterShort);
  assert.equal(dailyBondInput("analysts", short, "2026-11-27", "2026-11-30T14:30:00.000Z"), null);
});

test("legacy, incomplete, altered or unscoped dealer evidence cannot supply a sign", () => {
  for (const mutate of [
    (r: Signal) => { delete r.dealerFirstSeenAt; },
    (r: Signal) => { r.dealerFirstSeenAt = "2026-11-05T13:12:00.001Z"; },
    (r: Signal) => { r.metrics[1].value = 2026; },
    (r: Signal) => { r.metrics[4].date = "2025-10-31"; },
    (r: Signal) => { r.metrics[8].label = r.metrics[9].label; },
    (r: Signal) => { r.metrics[10].value += 0.1; },
    (r: Signal) => { r.metrics.pop(); },
    (r: Signal) => { r.source.sha256 = "0".repeat(64); },
    (r: Signal) => { r.instruments = ["SPY"]; },
    (r: Signal) => { r.scores.daily = 0; },
  ]) {
    const s = survey();
    mutate(s.signals[0]);
    assert.equal(surveyPoint(s), null);
  }
});

// A single synthetic text page exercises the production PDF parser without
// using an external file or any actual Treasury observations.
function page(lines: string[]) {
  const stream = "BT /F1 9 Tf 12 740 Td 15 TL\n" +
    lines.map(s => "(" + s.replace(/[()\\]/g, "\\$&") + ") Tj T*").join("\n") + "\nET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1000 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((obj,i) => {
    const position = String(pdf.length).padStart(10,"0");
    pdf += (i+1) + " 0 obj\n" + obj + "\nendobj\n";
    return position + " 00000 n \n";
  });
  return pdf + "xref\n0 6\n0000000000 65535 f \n" + offsets.join("") +
    "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + pdf.length + "\n%%EOF\n";
}
function surveyPdf(fall: boolean) {
  const fy = (fall ? [27,28,29] : [26,27,28]).map(y => "FY"+y);
  return page(["Aggregated Perspectives on Treasury Auction Sizes, " + (fall ? "October" : "April") + " 2026",
    "Auction sizes ($bn) in all tenors by the end of " + fy[0] + ", " + fy[1] + ", and " + fy[2],
    "amount net of SOMA add-ons", "surveyed all 24 primary dealers", "trimmed mean", "values of all 24 responses",
    "Size Expectations Range that would not surprise you ".repeat(3),
    "Tenor " + fy.map(y => "for "+y+" Year-End Low High").join(" "), "MEAN STD ".repeat(9), "Coupons",
    ...auctionGroups.map((label,i) => {
      const mean = [18,15,25,22][i];
      const values = [mean,mean+1,mean+2].flatMap(v => [v,0.4,v-2,1.2,v+2,1.0]);
      return label + " " + values.map(v => v.toFixed(1)).join(" ");
    }), "TIPS"]);
}

test("the first PDF clock survives replay against both original tables and today's index", async t => {
  const root = await sandbox(t);
  const document = (url: string, text: string, retrievedAt: string) =>
    ({ url, raw: Buffer.from(text).toString("base64"), sha256: sha(text), retrievedAt });
  const a = "https://home.treasury.gov/system/files/276/auction_survey_20261026.pdf";
  const b = "https://home.treasury.gov/system/files/221/auction_survey_20260427.pdf";
  const html = 'Primary Dealer Auction Size Survey <a href="'+a+'">4th Quarter</a> <a href="'+b+'">2nd Quarter</a>';
  const signal = await retainDealerOutlook(root, [document(DEALER_SURVEYS, html, surveyAt),
    document(a, surveyPdf(true), firstSeen), document(b, surveyPdf(false), "2026-05-05T13:00:00.000Z")], surveyAt);
  const s = issue([signal], surveyAt);
  assert.equal(surveyPoint(s)?.candidate, 1);
  await verifyBondInput(root, "analysts", s);
  signal.dealerFirstSeenAt = "2026-11-05T13:08:24.683Z";
  await assert.rejects(verifyBondInput(root, "analysts", s), /Treasury originals/);
});

const operation = "2026-12-08", resultAt = "2026-12-09T13:00:00.000Z", resultOpen = "2026-12-09T14:30:00.000Z";
const pair = [{ date: operation, settled: "2026-12-09", offered: 50_000_000 },
  { date: "2026-11-17", settled: "2026-11-18", offered: 120_000_000 }];
const resultPoint = (s: Snapshot) => dailyBondInput("liquidity", s, operation, resultOpen);
function results(old: number, current: number) {
  const terms = { accepted: 10_000_000, cap: 20_000_000, eligible: 1, count: 1 };
  return issue([buybackChange({ ...terms, ...pair[1], offered: old }, { ...terms, ...pair[0], offered: current },
    { retrievedAt: resultAt, sha256: sha("operations") }, resultAt)], resultAt);
}

test("equal-cap liquidity compares unrounded rates on the next settlement morning only", () => {
  const s = results(996_000_000, 1_004_000_000), [r] = s.signals;
  assert.equal(r.metrics[5].value, r.metrics[12].value);
  assert.deepEqual(resultPoint(s), {
    sourceDate: operation, observedThrough: resultAt, anchor: r.id, inputs: [r.id], candidate: -1,
  });
  assert.equal(resultPoint(results(100_000_000, 100_000_000))?.candidate, 0);
  assert.equal(resultPoint(results(120_000_000, 50_000_000))?.candidate, 1);
  const later = "2026-12-10T13:00:00.000Z";
  const reread = issue([{ ...r, source: { ...r.source, retrievedAt: later, sha256: sha("new query") } }], later);
  assert.equal(dailyBondInput("liquidity", reread, "2026-12-09", "2026-12-10T14:30:00.000Z"), null);
  for (const mutate of [
    (s: Signal) => { s.metrics[9].value += 1_000_000; },
    (s: Signal) => { s.metrics[13].date = "2026-12-10"; },
    (s: Signal) => { s.metrics[13].value -= 1_000_000; },
    (s: Signal) => { s.metrics[11].value += 1; },
    (s: Signal) => { s.source.retrievedAt = "2026-12-08T23:00:00.000Z"; },
    (s: Signal) => { s.source.sha256 = null; },
    (s: Signal) => { s.series[0].value = 0; },
  ]) {
    const changed = structuredClone(s);
    mutate(changed.signals[0]);
    assert.equal(resultPoint(changed), null);
  }
});

function buybackFiles() {
  const api = (data: Record<string,string>[]) => JSON.stringify({
    meta: { count: data.length, "total-count": data.length, "total-pages": 1 }, data,
  });
  const file = (url: string, text: string) => ({ url, text, retrievedAt: resultAt, sha256: sha(text) });
  const name = (date: string) => date.replaceAll("-","") + "184000.xml";
  const index = file(buybackIndex(operation), api(pair.map(({ date,settled,offered }) => ({
    operation_date: date, settlement_date: settled, operation_start_time_est: "01:40 PM", operation_close_time_est: "02:00 PM",
    operation_type: "Liquidity Support", security_type: "Nominal Coupons", maturity_bucket: "20Y to 30Y",
    special_ann_pdf: "null", par_amt_per_offer: "1000000.00", final_ann_xml: "BBA_"+name(date), results_xml: "BBR_"+name(date),
    nbr_issues_eligible: "1", nbr_issues_accepted: "1", total_par_amt_offered: offered+".00",
    total_par_amt_accepted: "10000000.00", max_par_amt_redeemed: "20000000",
  }))));
  const details = api(pair.map(({ date }) => ({
    operation_date: date, operation_start_time_est: "01:40 PM", cusip_nbr: "912810AB1", coupon_rate_pct: "3.000",
    maturity_date: "2051-05-15", par_amt_accepted: "10000000.00", weighted_avg_accepted_price: "92.500",
  })));
  const fields = (rows: Record<string,string>) => Object.entries(rows).map(([k,v]) =>
    v ? "<"+k+">"+v+"</"+k+">" : "<"+k+"/>").join("\n");
  const xml = pair.flatMap(({date,settled,offered}) => [false,true].map(result =>
    ["<buyback>", fields({
      announcementType: result ? "" : "Final", operationStatus: result ? "Results" : "Released",
      announcementDTM: date+"T11:00:00-05:00", operationStartDTM: date+"T13:40:00-05:00",
      operationCloseDTM: date+"T14:00:00-05:00", finalAnnouncementXML: "BBA_"+name(date),
      resultsXML: result ? "BBR_"+name(date) : "", settlementDT: settled,
      numberIssuesEligible: "1", numberIssuesAccepted: result ? "1" : "", minOfferAmountAndMultiples: "1000000",
      maxParAmountRedeemed: "20000000", totalParAmountOffered: result ? String(offered) : "",
      totalParAmountAccepted: result ? "10000000" : "", maturityDateRangeBegin: "2047-02-15", maturityDateRangeEnd: "2056-11-15",
    }), "<securityDetails>", fields({ cusipNumber: "912810AB1", couponRate: "3.000", maturityDate: "2051-05-15",
      parAmountAccepted: result ? "10000000" : "", weightedAverageAcceptedPrice: result ? "92.500" : "" }),
    "</securityDetails>", "</buyback>"].join("\n")));
  const { urls } = buybackPlan(index, resultAt);
  return [index, ...[details,...xml].map((text,i) => file(urls[i], text))];
}

test("buyback admission replays both official pages, announcements and final XML at the true cutoff", async t => {
  const root = await sandbox(t), files = buybackFiles();
  const path = (url: string) => join(root, ".consensus/private-treasury-buybacks/v1", sha(url)+".json");
  const s = issue([parseBuybacks(files, resultAt)], resultAt);
  await assert.rejects(verifyBondInput(root, "liquidity", s), /Treasury originals/);
  for (const file of files) await durableJSON(path(file.url), file);
  await verifyBondInput(root, "liquidity", s);
  const latestResult = files[3];
  await durableJSON(path(latestResult.url), { ...latestResult, retrievedAt: operation+"T19:00:00.000Z" });
  await assert.rejects(verifyBondInput(root, "liquidity", s), /before publication/);
});

const from = "2026-12-10", through = "2026-12-11", fxOpen = "2026-12-14T14:30:00.000Z";
const fxPoint = (s: Snapshot) => dailyBondInput("fx", s, through, fxOpen);
function currencyEdition(previousUSD = 1.01) {
  const text = [through, from].map(date => "<Cube time='" + date + "'>" +
    ["USD", ...FX_CURRENCIES.slice(1)].map((currency,i) => "<Cube currency='" + currency + "' rate='" +
      (i === 0 && date === from ? previousUSD : (i === 1 || i === 2) && date === through ? 0.98 : 1) +
      "'/>").join("") + "</Cube>").join("");
  const file = { text, sha256: sha(text), url: ECB_FIXES, retrievedAt: "2026-12-11T15:30:00.000Z" };
  const auction = auctionTrendSignal({ observedAt: through + "T21:00:01.000Z", values: [0.3,2] },
    "2026-12-12T18:33:00.000Z", sha("closing trades"));
  const rates = FX_CURRENCIES.map((currency,i): Signal => {
    const now = i === 1 || i === 2 ? 1/0.98 : 1;
    return {
      id: "fx-"+currency, title: currency+" / USD", shortLabel: currency+" / USD", family: "fx", status: "available",
      instruments: [...INSTRUMENTS], scores: { daily: null, weekly: null, monthly: null },
      source: { name: "European Central Bank", url: ECB_FIXES, observedAt: through, releasedAt: null,
        sha256: file.sha256, frequency: "daily", retrievedAt: "2026-12-12T19:30:00.000Z",
        attribution: "Source: ECB. USD cross rates and percentage changes calculated by The Daily Consensus.",
        usage: "Official public observations; modifications attributed to The Daily Consensus" },
      unit: "USD", staleAfterDays: 7, summary: "Synthetic", methodology: "Synthetic", limitation: "Synthetic",
      series: [{ date: from, value: previousUSD }, { date: through, value: now }],
      metrics: [{ label: "1 "+currency+" in USD", value: now, unit: "USD", date: through },
        { label: "Daily change", value: (now/previousUSD-1)*100, unit: "%", date: through }],
    };
  });
  const s = issue([auction, ...rates], "2026-12-12T20:00:00.000Z");
  s.tltCurrencyEffect = currencyEffect(s.signals, s.cutoff, file.retrievedAt);
  return { s, file };
}

test("FX uses the exact TLT return, both dates and all seven fixes with a dedicated derived anchor", () => {
  const { s } = currencyEdition();
  assert.equal(s.tltCurrencyEffect?.medianPoints, 1.003);
  assert.equal(s.tltCurrencyEffect?.hurt, 2);
  assert.deepEqual(fxPoint(s), { sourceDate: through, observedThrough: "2026-12-12T19:30:00.000Z",
    anchor: bondFxAnchor, inputs: [auctionId, ...fxIds], candidate: 1 });
  assert.equal(fxPoint(currencyEdition(1.000001).s)?.candidate, 0);
  assert.equal(fxPoint(currencyEdition(0.99).s)?.candidate, -1);
  assert.equal(dailyBondInput("fx", s, through, "2026-12-15T14:30:00.000Z"), null);
  for (const mutate of [
    (s: Snapshot) => { delete s.tltCurrencyEffect; },
    (s: Snapshot) => { s.tltCurrencyEffect!.medianPoints *= -1; },
    (s: Snapshot) => { s.tltCurrencyEffect!.verifiedAt = "2026-12-11T14:59:59.999Z"; },
    (s: Snapshot) => { s.signals.pop(); },
    (s: Snapshot) => { s.signals.push(s.signals[1]); },
    (s: Snapshot) => { s.signals[0].source.observedAt = through + "T20:59:59.999Z"; },
    (s: Snapshot) => { s.signals[0].id = "market-history-tlt-closes"; },
    (s: Snapshot) => { s.signals[1].metrics[1].unit = "pp"; },
    (s: Snapshot) => { s.signals[3].series[0].date = "2026-12-09"; },
    (s: Snapshot) => { s.signals[4].source.sha256 = sha("other receipt"); },
    (s: Snapshot) => { s.signals[5].source.attribution = ""; },
    (s: Snapshot) => { s.signals[6].source.retrievedAt = "2026-12-12T20:00:00.001Z"; },
    (s: Snapshot) => { s.signals[7].instruments = ["SPY"]; },
    (s: Snapshot) => { s.signals.push({ ...s.signals[1], id: bondFxAnchor }); },
  ]) {
    const copy = structuredClone(s);
    mutate(copy);
    assert.equal(fxPoint(copy), null);
  }
});

test("ECB originals alone cannot stand in for the private execution and action proofs", async t => {
  const root = await sandbox(t), { s, file } = currencyEdition();
  const verify = () => verifyBondInput(root, "fx", s);
  await assert.rejects(verify, /matching ECB original/);
  await retainEcb(root, file);
  await assert.rejects(verify, /five-fund daily receipt/);
  s.signals[2].series[0].value = 1.02;
  s.signals[2].metrics[1].value = (s.signals[2].series[1].value/1.02 - 1)*100;
  s.tltCurrencyEffect = currencyEffect(s.signals, s.cutoff, file.retrievedAt);
  await assert.rejects(verify, /Changed ECB data/);
});

// Build a complete synthetic Friday packet, including an early close and
// distribution inside the comparison window. No collection path is used.
async function closePacket(root: string) {
  const delivery = "2026-12-12T18:33:00.000Z";
  const history = join(root, ".consensus/private-market-history");
  const days = exchangeSessions("2026-11-02", through).slice(-21);
  const weekly = days.slice(-16), start = weekly[0];
  const filename = "TLT-"+start+"-"+through+".json";
  const base = { date: new Date(delivery).toUTCString(), "content-type": "application/x-ndjson" };
  const regular = { ...base, "x-hours": "regular", "x-session": "exchange America/New_York 00:00",
    "x-data-through": through+"T23:59:00Z", "x-feed": "consolidated", "x-format": "jsonl" };
  const charge = { "x-bars-remaining": "45000", "x-bars-paid-remaining": "0" };
  const close = (day: string) => day === through ? 100.3 : 100;
  const bar = (symbol: RangeFund, day: string) => JSON.stringify({
    timestamp: day+"T05:00:00Z", symbol, symbol_id: MARKET_HISTORY_ETF_IDS[symbol],
    open: 99, close: close(day), low: 98, high: 102, volume: 3000, trade_count: 200, vwap: 100,
    is_gap: false, gap_fill_method: 0,
  });
  const deliveries = RANGE_FUNDS.map(fund => {
    const text = days.map(d => bar(fund,d)).join("\n");
    return { fund, text, retrievedAt: delivery, sha256: sha(text),
      source: "https://getmarkethistory.com/api/v1/bars/stocks/us/"+fund+"/1d?hours=regular&adjust=raw",
      headers: { ...regular, "x-preview-limit": "100", "x-row-count": String(days.length), "x-bars-charged": "0" } };
  });
  const packet = { method: "keyless-regular-us-equity-daily-v1", session: through, deliveries };
  await durableJSON(join(history, "free-regular-daily-v1", through+".json"), { packet, sha256: sha(JSON.stringify(packet)) });
  const split = weekly.map(d => bar("TLT",d)).join("\n");
  const listing = weekly.map(day => JSON.stringify({ day, symbol: "TLT", venue: "Nasdaq", size: 2700,
    price: close(day), condition: "closing_print", printed_at: exchangeSession(day)!.closeAt })).join("\n");
  const receipt = { status: 200, receivedAt: delivery };
  await durableJSON(join(history, "listing-basis-v1", filename), {
    ...receipt, source: tltSplitUrl(start, through), raw: split, sha256: sha(split),
    headers: { ...regular, ...charge, "x-row-count": "16", "x-bars-charged": "100" },
  });
  await durableJSON(join(history, "listing-auctions-v1", filename), {
    ...receipt, source: listingCloseUrl("TLT", start, through), raw: listing, sha256: sha(listing),
    headers: { ...base, ...charge, "x-row-count": "16", "x-bars-charged": "1000" },
  });
  const cross = "Date,Symbol,ListingMarket,OpeningCross,ClosingCross,IntradayCross,\n" +
    "----------,------,-------------,------------,------------,-------------,\n11/27/2026,TLT,,1200,2700,0,\n";
  await durableJSON(join(root, ".consensus/private-nasdaq-crosses/volumes-2026-11-27.json"), {
    ...receipt, source: "https://www.nasdaqtrader.com/files/crosses/CrossStats20261127.txt",
    contentType: "text/plain", date: base.date, body: Buffer.from(cross).toString("base64"), sha256: sha(cross),
  });
  const issuer = join(root, ".consensus/private-firstrate/captures", through);
  const content = JSON.stringify({
    exDate: { name: "exDate", fullName: "performance.distributions.table.exDate", value: [20261102,20261201] },
    totalDistribution: { name: "totalDistribution", fullName: "performance.distributions.table.totalDistribution",
      value: [0.343177,0.4] },
  });
  await durableJSON(join(issuer, "issuer-TLT.json"), { url: ETF_CASH_SOURCES.TLT, capturedAt: delivery, sha256: sha(content) });
  await writeFile(join(issuer, "issuer-TLT.bin"), content, { mode: 0o600 });
  const raw = JSON.stringify({ symbol: "TLT", cusip: "464287432", id: "sample", source: null,
    type: "cash_dividends", ex_date: "2026-12-01", rate: 0.4 });
  const actions = marketHistoryActionCachePath(root, "TLT", start, through);
  await durableJSON(actions, sealMarketHistoryActionCapture({
    raw, sha256: sha(raw), receivedAt: delivery,
    source: "https://getmarkethistory.com/query/v1/corporate-actions?" +
      new URLSearchParams({ dataset: "stocks/us", ticker: "TLT", start, end: through, format: "jsonl" }),
    headers: { ...base, ...charge, "x-row-count": "1", "x-bars-charged": "100" },
  }));
  return actions;
}

test("two verified closing feeds preserve the TLT currency input exactly once",async t=>{
  const root=await sandbox(t),{s,file}=currencyEdition();
  const actions=await closePacket(root);
  const auction=await loadTltAuctionTrend(root,s.cutoff);
  const regular=tltCloseSignal(through,[.2],s.cutoff,"a".repeat(64));
  const input={...s,signals:[regular,...s.signals.slice(1)]};
  assert.equal(await selectTltTrend(root,input,regular,auction),regular);
  await retainEcb(root,file);
  const selected=await selectTltTrend(root,input,regular,auction);
  assert.equal(selected,auction);
  const result=await attachCurrencyEffect(root,{...input,signals:[selected!,...input.signals.slice(1)]});
  assert.equal(result.signals.filter(r=>r.family==="technicals").length,1);
  assert.equal(fxPoint(result)?.candidate,1);
  await verifyBondInput(root,"fx",result);
  await rm(actions);
  assert.equal(await selectTltTrend(root,input,regular,auction),regular);
});

test("all source receipts reproduce the TLT effect and loss of the action control blocks replay", async t => {
  const root = await sandbox(t), { s,file } = currencyEdition();
  await retainEcb(root, file);
  const actions = await closePacket(root);
  s.signals[0] = await loadTltAuctionTrend(root, s.cutoff);
  s.tltCurrencyEffect = currencyEffect(s.signals, s.cutoff, file.retrievedAt);
  assert.equal(fxPoint(s)?.candidate, 1);
  await verifyBondInput(root, "fx", s);
  await rm(actions);
  await assert.rejects(verifyBondInput(root, "fx", s), /Missing verified corporate-action original/);
});

test("an identical ECB table retained later sets the evidence clock and must predate the edition", async t => {
  const root = await sandbox(t), { s,file } = currencyEdition();
  const publicAt = "2026-12-12T23:15:00.000Z", retainedAt = "2026-12-13T09:37:00.000Z";
  const cutoff = "2026-12-13T11:21:00.000Z", tooLate = "2026-12-13T11:21:00.001Z";
  await retainEcb(root, { ...file, retrievedAt: retainedAt });
  await closePacket(root);
  const rates = s.signals.slice(1);
  for (const rate of rates) rate.source.retrievedAt = publicAt;
  const snapshot = issue([await loadTltAuctionTrend(root, cutoff), ...rates], cutoff);
  snapshot.tltCurrencyEffect = currencyEffect(snapshot.signals, cutoff, retainedAt);
  assert.equal(fxPoint(snapshot)?.observedThrough, retainedAt);
  const derived = withDailyBreadth(withControl(snapshot, through));
  validateDailyBreadth(derived);
  const anchor = derived.signals.find(s => s.id === bondFxAnchor);
  assert.equal(anchor?.source.retrievedAt, retainedAt);
  assert.equal(anchor?.scores.daily, null);
  assert.equal(dailyPoint(derived, "bond-currency", "TLT", "2026-12-14")?.observedThrough, retainedAt);
  await verifyBondInput(root, "fx", derived);
  snapshot.tltCurrencyEffect.verifiedAt = publicAt;
  await assert.rejects(verifyBondInput(root, "fx", snapshot), /lacks the original ECB table/);
  snapshot.tltCurrencyEffect.verifiedAt = tooLate;
  assert.equal(fxPoint(snapshot), null);
  snapshot.tltCurrencyEffect.verifiedAt = retainedAt;
  for (const rate of rates) rate.source.retrievedAt = tooLate;
  assert.equal(fxPoint(snapshot), null);
});
