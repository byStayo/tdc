import { createHash } from "node:crypto";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { MARKET_HISTORY_ETF_IDS } from "./market-history-boundaries.ts";
import { marketHistoryPreview } from "./market-history-preview.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";

const method = "keyless-regular-us-equity-daily-v1";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const path = (fund: RangeFund) => "bars/stocks/us/" + fund + "/1d?hours=regular&adjust=raw";
const origin = "https://getmarkethistory.com/api/v1/";
const now = () => new Date().toISOString();
const instant = (stamp: string) => Number.isFinite(Date.parse(stamp)) && new Date(stamp).toISOString() === stamp;
const headerNames = ["date", "content-type", "x-hours", "x-session", "x-format", "x-feed",
  "x-preview-limit", "x-bars-charged", "x-data-through", "x-row-count", "x-adjust", "x-adjustment", "x-next-cursor"];
type Delivery = { fund: RangeFund; source: string; text: string; sha256: string;
  retrievedAt: string; headers: Record<string, string | null> };
type Packet = { method: string; session: string; deliveries: Delivery[] };
type Receipt = { packet: Packet; sha256: string };
type PrivateBar = { session: string; open: number; close: number };
export type RegularDirection = { fund: RangeFund; session: string; direction: -1 | 0 | 1;
  observedAt: string; retrievedAt: string; receiptSha256: string };

function prior(cutoff: string) {
  if (!instant(cutoff)) throw Error("Invalid daily observation cutoff");
  const midnight = Date.parse(newYorkDate(cutoff));
  for (let n = 1; n <= 10; n++) {
    const day = new Date(midnight - n * 86400000).toISOString().slice(0, 10);
    if (exchangeSession(day)) return day;
  }
  throw Error("Missing prior regular session");
}

function parse(delivery: Delivery, fund: RangeFund, target: string, cutoff: string) {
  const h = delivery.headers, lines = delivery.text.trim().split(/\r?\n/);
  const through = Date.parse(h["x-data-through"] ?? ""), sent = Date.parse(h.date ?? "");
  const clock = exchangeSession(target)!;
  // The keyless API accepts only raw prices. No dividend or split series
  // may be inferred from the absence of an adjustment header.
  if (delivery.fund !== fund || delivery.source !== origin + path(fund) ||
      delivery.sha256 !== sha(delivery.text) || !instant(delivery.retrievedAt) ||
      delivery.retrievedAt > cutoff || prior(delivery.retrievedAt) !== target ||
      !(sent >= through && through >= Date.parse(clock.closeAt) && sent <= Date.parse(delivery.retrievedAt)) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(h["x-data-through"] ?? "") ||
      new Date(through).toISOString() !== h["x-data-through"]!.replace(/(\d{2}:\d{2}:\d{2})Z$/, "$1.000Z") ||
      [h["x-adjust"], h["x-adjustment"]].some(v => v != null && v !== "raw") || h["x-next-cursor"] != null ||
      h["x-hours"] !== "regular" || h["x-feed"] !== "consolidated" ||
      !["exchange America/New_York 00:00", "venue America/New_York 00:00"].includes(h["x-session"] ?? "") ||
      h["x-format"] !== "jsonl" || h["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/x-ndjson" ||
      h["x-preview-limit"] !== "100" || lines.length > 100 || h["x-row-count"] !== String(lines.length) ||
      (h["x-bars-charged"] !== null && h["x-bars-charged"] !== "0"))
    throw Error("Unverified regular daily delivery for " + fund);
  return parseRegularDailyBars(lines, fund, target, newYorkDate(delivery.retrievedAt));
}

/** Share the bar and exchange checks across the raw preview and signed split-only controls.
 * Only a preview may carry an additional in-progress row. Signed deliveries must be exact. */
export function parseRegularDailyBars(lines: string[], fund: RangeFund, target: string, today?: string) {
  const bars: PrivateBar[] = [];
  for (const line of lines) {
    const r = JSON.parse(line);
    const session = String(r.timestamp).slice(0, 10);
    const midnight = newYorkTimestamp(session.replaceAll("-", "") + "T000000");
    if (!midnight || !exchangeSession(session) || (today && (session > today || bars.at(-1)?.session === today)) ||
        Object.keys(r).sort().join() !== "close,gap_fill_method,high,is_gap,low,open,symbol,symbol_id,timestamp,trade_count,volume,vwap" ||
        (r.timestamp !== midnight && r.timestamp !== midnight.replace(".000Z", "Z")) ||
        r.symbol !== fund || r.symbol_id !== MARKET_HISTORY_ETF_IDS[fund] ||
        r.is_gap !== false || r.gap_fill_method !== 0 || !Number.isSafeInteger(r.trade_count) || r.trade_count <= 0 ||
        ![r.open, r.close, r.high, r.low, r.vwap, r.volume].every(v => Number.isFinite(v) && v > 0) ||
        r.high < Math.max(r.open, r.close, r.vwap) || r.low > Math.min(r.open, r.close, r.vwap))
      throw Error("Invalid regular daily bar for " + fund);
    bars.push({ session, open: r.open, close: r.close });
  }
  // An in-progress row can be present in a daytime preview. Never return today's session.
  if (today && bars.at(-1)?.session === today) bars.pop();
  if (!bars.length || exchangeSessions(bars[0].session, target).join() !== bars.map(r => r.session).join())
    throw Error("Incomplete or unordered daily session history for " + fund);
  return bars;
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
    return { fund, bars: parse(doc, fund, target, cutoff), retrievedAt: doc.retrievedAt, receiptSha256: receipt.sha256 };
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
    const deliveries = await Promise.all(RANGE_FUNDS.map(async fund => {
      const { text, headers, sha256 } = await marketHistoryPreview(path(fund), async (url, init) => {
        const response = await fetcher(url, init);
        if (response.status === 200 && !response.redirected && (!response.url || response.url === url)) return response;
        await response.body?.cancel();
        throw Error("Incomplete keyless daily response");
      });
      return { fund, source: origin + path(fund), text, sha256, retrievedAt: now(),
        headers: Object.fromEntries(headerNames.map(k => [k, headers.get(k)])) };
    }));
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
