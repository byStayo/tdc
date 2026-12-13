import { createHash } from "node:crypto";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { MARKET_HISTORY_ETF_IDS } from "./market-history-boundaries.ts";
import { fetchDailyPreview, parseConsolidatedBars, parseDailyPreview, priorRegularDay as prior, type DailyDelivery } from "./regular-daily-delivery.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

const method = "keyless-regular-us-equity-daily-v1";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const now = () => new Date().toISOString();
const instant = (stamp: string) => Number.isFinite(Date.parse(stamp)) && new Date(stamp).toISOString() === stamp;
type Delivery = DailyDelivery<RangeFund>;
type Packet = { method: string; session: string; deliveries: Delivery[] };
type Receipt = { packet: Packet; sha256: string };
export type RegularDirection = { fund: RangeFund; session: string; direction: -1 | 0 | 1;
  observedAt: string; retrievedAt: string; receiptSha256: string };

export function parseRegularDailyBars(lines: string[], fund: RangeFund, target: string, today?: string) {
  return parseConsolidatedBars(lines, fund, MARKET_HISTORY_ETF_IDS[fund], target, today);
}

const folder = (root: string) => join(root, ".consensus/private-market-history/free-regular-daily-v1");
const filename = (root: string, session: string) => join(folder(root), session + ".json");

function verify(receipt: Receipt, cutoff: string) {
  const target = prior(cutoff), { packet } = receipt;
  if (receipt.sha256 !== sha(JSON.stringify(packet)) || packet.method !== method ||
      packet.session !== target || packet.deliveries.length !== RANGE_FUNDS.length)
    throw Error("Daily collection differs from the pinned five-fund receipt");
  return RANGE_FUNDS.map((fund, i) => {
    const doc = packet.deliveries[i];
    return { fund, bars: parseDailyPreview(doc, fund, MARKET_HISTORY_ETF_IDS[fund], target, cutoff), retrievedAt: doc.retrievedAt, receiptSha256: receipt.sha256 };
  });
}

async function read(root: string, cutoff: string) {
  const receipt = await readResearchReceipt<Receipt>(filename(root, prior(cutoff)));
  if (!receipt) throw Error("No verified five-fund daily receipt for " + prior(cutoff));
  return verify(receipt, cutoff);
}

/** Read high and low only from the exact target row of an already verified
 * regular daily file. Keep the public direction and price contracts unchanged. */
export async function verifiedTltCoreBar(root:string, session:string, cutoff:string) {
  if (!instant(cutoff) || prior(cutoff)!==session) throw Error("Not the last completed regular session");
  const receipt=await readResearchReceipt<Receipt>(filename(root,session));
  if (!receipt) throw Error("No daily OHLC receipt");
  const verified=verify(receipt,cutoff).find(r=>r.fund==="TLT")!;
  const daily=verified.bars.at(-1)!;
  const source=receipt.packet.deliveries.find(d=>d.fund==="TLT")!;
  const row=JSON.parse(source.text.trim().split(/\r?\n/)[verified.bars.length-1]);
  if (daily.session!==session || row.timestamp.slice(0,10)!==session || daily.open!==row.open || daily.close!==row.close)
    throw Error("Different TLT regular daily observation");
  return {daily:{...daily,high:row.high as number,low:row.low as number},receipt:verified.receiptSha256};
}

/** Private chart input from one verified five-fund packet. Parsing the high,
 * low and activity here avoids a second read of a mutable file. Never include
 * the provisional row that parseDailyPreview excluded from trading history. */
export async function readRegularChartWindows(root:string, cutoff:string) {
  const receipt=await readResearchReceipt<Receipt>(filename(root,prior(cutoff)));
  if(!receipt) throw Error("Missing five-fund chart originals");
  return verify(receipt,cutoff).map(({fund,bars,retrievedAt,receiptSha256},i)=>{
    const lines=receipt.packet.deliveries[i].text.trim().split(/\r?\n/);
    if (bars.length<21) throw Error("Missing chart sessions");
    const raw=bars.slice(-21).map((bar,j)=>{
      const row=JSON.parse(lines[bars.length-21+j]);
      if (row.timestamp.slice(0,10)!==bar.session||row.open!==bar.open||row.close!==bar.close)
        throw Error("Unexpected daily chart row");
      return {...bar,high:row.high as number,low:row.low as number,volume:row.volume as number,
        trade_count:row.trade_count as number};
    });
    return {fund,raw,retrievedAt,receiptSha256};
  });
}

/** Historical context only. Each observation keeps its real retrieval clock, never a backfilled forecast. */
export async function loadFreeRegularDailyHistory(root: string, cutoff = now()): Promise<RegularDirection[]> {
  return (await read(root, cutoff)).flatMap(({fund, bars, retrievedAt, receiptSha256}) =>
    bars.map(({session, open, close}) => ({ fund, session, direction: Math.sign(close - open) as -1 | 0 | 1,
      observedAt: exchangeSession(session)!.closeAt, retrievedAt, receiptSha256 })));
}

export async function loadFreeRegularDaily(root: string, cutoff = now()) {
  const session = prior(cutoff);
  return { session, rows: (await loadFreeRegularDailyHistory(root, cutoff)).filter(r => r.session === session) };
}

/** Single immutable all-five packet. No credentials, simulations, adjusted prices or paid fallback. */
export async function collectFreeRegularDaily(root: string, fetcher: typeof fetch = fetch) {
  const session = prior(now()), file = filename(root, session);
  if (!await readResearchReceipt<Receipt>(file)) {
    const deliveries = await Promise.all(RANGE_FUNDS.map(fund => fetchDailyPreview(fund, fetcher)));
    const packet = { method, session, deliveries };
    const receipt = { packet, sha256: sha(JSON.stringify(packet)) };
    verify(receipt, now());
    await durableDirectory(folder(root), 0o700);
    try { await durableJSON(file, receipt, true); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  return loadFreeRegularDaily(root);
}

/** Compare to existing private controls without returning prices or writing outcomes. */
export async function compareFreeRegularDaily(root: string, cutoff = now()) {
  const { reviewedMarketHistoryRangeSources } = await import("./market-history-ranges.ts");
  const { loadFirstRatePrices } = await import("./firstrate.ts");
  const firstRate = await loadFirstRatePrices(root, cutoff);
  const results = [];
  for (const {fund, bars} of await read(root, cutoff)) {
    const refs = firstRate.find(p => p.instrument === fund)?.sessions ?? [];
    // FirstRate approval returns cash-adjusted levels. Compare only the
    // within-session sign, which is invariant to a common positive factor.
    const reference = { basis: "first-rate-adjusted", checked: 0, directionMatches: 0 };
    const hourly = { checked: 0, rawMatches: 0, splitMatches: 0, differences: [] as string[] };
    for (const {session, open, close} of bars) {
      const price = refs.find(row => row.session === session);
      if (price) {
        reference.checked++;
        reference.directionMatches += Number(Math.sign(close - open) === Math.sign(price.close - price.open));
      }
      const controls = await reviewedMarketHistoryRangeSources(root, fund, session, cutoff);
      if (!controls) continue;
      const clock = exchangeSession(session)!;
      const matches = controls.native.map((leg, i) => {
        const edge = i % 2 ? Date.parse(clock.closeAt) - 3600000 : Date.parse(clock.openAt);
        const rows = leg.text.trim().split(/\r?\n/).map(line => JSON.parse(line)).filter(r => Date.parse(r.timestamp) === edge);
        return rows.length === 1 && (i % 2 ? rows[0].close === close : rows[0].open === open);
      });
      hourly.checked++;
      hourly.rawMatches += Number(matches[0] && matches[1]);
      hourly.splitMatches += Number(matches[2] && matches[3]);
      if (!matches.every(Boolean)) hourly.differences.push(session);
    }
    results.push({fund, count: bars.length, from: bars[0].session, through: bars.at(-1)!.session, hourly, reference});
  }
  return results;
}

/** Internal replay for private cross-checks. Never include the underlying bars in a report. */
export { read as readVerifiedPrivateRegularDaily };
