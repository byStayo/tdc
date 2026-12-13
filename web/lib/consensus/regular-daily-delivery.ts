import { createHash } from "node:crypto";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { marketHistoryPreview } from "./market-history-preview.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const path = (fund: string) => "bars/stocks/us/" + fund + "/1d?hours=regular&adjust=raw";
const origin = "https://getmarkethistory.com/api/v1/";
const now = () => new Date().toISOString();
const instant = (stamp: string) => Number.isFinite(Date.parse(stamp)) && new Date(stamp).toISOString() === stamp;
const headerNames = ["date", "content-type", "x-hours", "x-session", "x-format", "x-feed",
  "x-preview-limit", "x-bars-charged", "x-data-through", "x-row-count", "x-adjust", "x-adjustment", "x-next-cursor"];
export type DailyDelivery<T extends string> = { fund: T; source: string; text: string; sha256: string;
  retrievedAt: string; headers: Record<string, string | null> };
type PrivateBar = { session: string; open: number; close: number };

export function priorRegularDay(cutoff: string) {
  if (!instant(cutoff)) throw Error("Invalid daily observation cutoff");
  const midnight = Date.parse(newYorkDate(cutoff));
  for (let n = 1; n <= 10; n++) {
    const day = new Date(midnight - n * 86400000).toISOString().slice(0, 10);
    if (exchangeSession(day)) return day;
  }
  throw Error("Missing prior regular session");
}

export function parseDailyPreview<T extends string>(delivery: DailyDelivery<T>, fund: T, expectedId: number, target: string, cutoff: string) {
  const h = delivery.headers, lines = delivery.text.trim().split(/\r?\n/);
  const through = Date.parse(h["x-data-through"] ?? ""), sent = Date.parse(h.date ?? "");
  const clock = exchangeSession(target)!;
  // The keyless API accepts only raw prices. No dividend or split series
  // may be inferred from the absence of an adjustment header.
  if (delivery.fund !== fund || delivery.source !== origin + path(fund) ||
      delivery.sha256 !== sha(delivery.text) || !instant(delivery.retrievedAt) ||
      delivery.retrievedAt > cutoff || priorRegularDay(delivery.retrievedAt) !== target ||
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
  return parseConsolidatedBars(lines, fund, expectedId, target, newYorkDate(delivery.retrievedAt));
}

// Validate the bar independently of the caller's calendar. The normal
// publisher keeps its original exchange range. Prelaunch dates are checked
// against the longer research calendar in a separate private reader.
export function parseDailyRecord(line: string, fund: string, expectedId: number): PrivateBar {
  const r = JSON.parse(line);
  const session = String(r.timestamp).slice(0, 10);
  const midnight = newYorkTimestamp(session.replaceAll("-", "") + "T000000");
  if (!midnight ||
      Object.keys(r).sort().join() !== "close,gap_fill_method,high,is_gap,low,open,symbol,symbol_id,timestamp,trade_count,volume,vwap" ||
      (r.timestamp !== midnight && r.timestamp !== midnight.replace(".000Z", "Z")) ||
      r.symbol !== fund || !Number.isSafeInteger(expectedId) || r.symbol_id !== expectedId ||
      r.is_gap !== false || r.gap_fill_method !== 0 || !Number.isSafeInteger(r.trade_count) || r.trade_count <= 0 ||
      ![r.open, r.close, r.high, r.low, r.vwap, r.volume].every(v => Number.isFinite(v) && v > 0) ||
      r.high < Math.max(r.open, r.close, r.vwap) || r.low > Math.min(r.open, r.close, r.vwap))
    throw Error("Invalid regular daily bar for " + fund);
  return {session, open: r.open, close: r.close};
}

/** Share the bar and exchange checks across the raw preview and signed split-only controls.
 * Only a preview may carry an additional in-progress row. Signed deliveries must be exact. */
export function parseConsolidatedBars(lines: string[], fund: string, expectedId: number, target: string, today?: string) {
  const bars: PrivateBar[] = [];
  for (const line of lines) {
    const bar = parseDailyRecord(line, fund, expectedId);
    if (!exchangeSession(bar.session) || (today && (bar.session > today || bars.at(-1)?.session === today)))
      throw Error("Invalid regular daily bar for " + fund);
    bars.push(bar);
  }
  // An in-progress row can be present in a daytime preview. Never return today's session.
  if (today && bars.at(-1)?.session === today) bars.pop();
  if (!bars.length || exchangeSessions(bars[0].session, target).join() !== bars.map(r => r.session).join())
    throw Error("Incomplete or unordered daily session history for " + fund);
  return bars;
}

export async function fetchDailyPreview<T extends string>(fund:T, fetcher:typeof fetch): Promise<DailyDelivery<T>> {
  const { text, headers, sha256 } = await marketHistoryPreview(path(fund), async (url, init) => {
    const response = await fetcher(url, init);
    if (response.status === 200 && !response.redirected && (!response.url || response.url === url)) return response;
    await response.body?.cancel();
    throw Error("Incomplete keyless daily response");
  });
  return { fund, source: origin + path(fund), text, sha256, retrievedAt: now(),
    headers: Object.fromEntries(headerNames.map(k => [k, headers.get(k)])) };
}
