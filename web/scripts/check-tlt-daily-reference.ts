/** Private price-source comparison only. Nothing in this file feeds a vote, settlement or training run. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { adjustETFPrices, type CashDistribution } from "../lib/consensus/corporate-adjustment.ts";
import { exchangeSession, exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { readVerifiedPrivateRegularDaily } from "../lib/consensus/free-regular-daily.ts";
import { readTltIssuer } from "../lib/consensus/market-history-settlement.ts";
import { capturePlover, decodePlover, ploverDays, ploverDelayPassed, type PloverCapture } from "../lib/consensus/plover-price-research.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";

type Pair = { session: string; open: number; close: number };
type Cash = { capturedAt: string; cash: CashDistribution[] };

export function compareTltDaily(from: string, through: string, daily: Pair[], reference: Pair[], issuer: Cash) {
  const days = exchangeSessions(from, through);
  if (!days.length || days[0] !== from || days.at(-1) !== through ||
      [daily, reference].some(rows => rows.length !== days.length || rows.some((r, i) => r.session !== days[i])))
    throw Error("Comparison needs every dated TLT session in order");
  const clocks = days.map(day => exchangeSession(day)!);
  if (!Number.isFinite(Date.parse(issuer.capturedAt)) || Date.parse(issuer.capturedAt) <= Date.parse(clocks.at(-1)!.closeAt) ||
      !issuer.cash.length || issuer.cash[0].session > from) throw Error("Missing TLT post-close issuer history");
  const cash = issuer.cash.filter(c => c.session >= from && c.session <= through);
  if (cash.some(c => c.session === from)) throw Error("Include the prior close for the first TLT ex-date");

  // Compare cash-only adjustments on each stream's own preceding close. This
  // diagnostic does not establish the absence of splits or an auction print.
  const adjusted = [daily, reference].map(rows => adjustETFPrices(rows.map((r, i) => ({ ...clocks[i], ...r })), cash, []));
  const gaps = daily.map((r, i) => ({
    open: Math.abs(r.open / reference[i].open - 1) * 10000,
    close: Math.abs(r.close / reference[i].close - 1) * 10000,
    direction: Math.sign(r.close - r.open) === Math.sign(reference[i].close - reference[i].open),
  }));
  const mismatches = days.filter((_, i) => gaps[i].open > 3 || gaps[i].close > 15 || !gaps[i].direction);
  const priorCloseDifferences = cash.filter(c => {
    const i = days.indexOf(c.session) - 1;
    return Math.abs(daily[i].close - reference[i].close) >= c.amount / 2;
  }).map(c => c.session);
  const windows = days.slice(4);
  const cashWindowDifferences = windows.filter((_, i) => {
    const [a, b] = adjusted.map(prices => Math.sign(prices[i+4].close - prices[i].open));
    return a !== b;
  });
  return {
    scope: "private-source-comparison", settlement: false, independentSplitCheck: false, listingCheck: false,
    from, through, checked: days.length, directionMatches: gaps.filter(g => g.direction).length,
    withinLimits: days.length - mismatches.length, mismatches,
    maximumOpenDifferenceBp: Math.max(...gaps.map(g => g.open)),
    maximumCloseDifferenceBp: Math.max(...gaps.map(g => g.close)),
    missingAuction: clocks.filter(c => Date.parse(c.closeAt) - Date.parse(c.openAt) !== 390 * 60000).map(c => c.session),
    exDates: cash.map(c => c.session), priorCloseDifferences, cashOnlyFiveSessionWindows: windows.length, cashWindowDifferences,
  };
}

async function run() {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const [from, through, cutoff, option, ...extra] = process.argv.slice(2);
  const now = new Date().toISOString();
  if (!from || !through || !cutoff || !Number.isFinite(Date.parse(cutoff)) || new Date(cutoff).toISOString() !== cutoff ||
      cutoff > now || extra.length || (option && option !== "--capture"))
    throw Error("Use FROM THROUGH DAILY_CUTOFF_ISO [--capture]. Offline by default.");
  const days = ploverDays(from, through);
  if (days[0] !== from || days.at(-1) !== through || !ploverDelayPassed(through, now)) throw Error("Awaiting delayed session");
  const daily = (await readVerifiedPrivateRegularDaily(root, cutoff)).find(row => row.fund === "TLT")!;
  const pair = daily.bars.filter(row => row.session >= from && row.session <= through);
  if (pair.length !== days.length) throw Error("Selected daily receipt does not include requested dates");
  const issuer = await readTltIssuer(root, { kind: "firstrate", session: through }, now) ??
    await readTltIssuer(root, { kind: "kibot", session: through }, now);
  if (!issuer) throw Error("Missing issuer original for the last day");
  const folder = resolve(root, ".consensus/private-plover/daily-reconciliation");
  const file = resolve(folder, "TLT-" + from + "-" + through + ".json");
  const saved = await readResearchReceipt<PloverCapture>(file);
  if (!saved && !option) throw Error("Missing comparison receipt. Use --capture for one anonymous Plover request.");
  const rec = saved ?? await capturePlover("TLT", from, through);
  const bars = decodePlover(rec, "TLT", from, through, new Date().toISOString());
  const data = JSON.parse(Buffer.from(rec.body, "base64").toString("utf8"));
  if (data.ticker_change !== null || !Array.isArray(data.splits) || data.splits.length)
    throw Error("Separate listing or split review required");
  const result = compareTltDaily(from, through, pair,
    bars.map(({ date, open, close }) => ({ session: date, open, close })), issuer);
  if (!saved) {
    await durableDirectory(folder, 0o700);
    await durableJSON(file, rec, true);
  }
  console.log(JSON.stringify({ ...result, dailyReceipt: daily.receiptSha256, dailyRetrievedAt: daily.retrievedAt,
    referenceReceipt: rec.sha256, referenceRetrievedAt: rec.capturedAt,
    issuerReceipt: issuer.sha256, issuerRetrievedAt: issuer.capturedAt }));
  if (result.mismatches.length || result.priorCloseDifferences.length || result.cashWindowDifferences.length) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run();
