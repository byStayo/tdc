/** Replayed, private listing executions. A close alone never identifies an opening cross or settles a forecast. */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { parseRegularDailyBars } from "./free-regular-daily.ts";
import { digest } from "./history.ts";
import { freeMarketHistoryBalance } from "./market-history-boundaries.ts";
import { authenticatedFreeMarketHistoryResponse } from "./market-history-hourly-access.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { sourceChunk } from "./source-failure.ts";

export type NasdaqFund = "QQQ" | "TLT";
export type AuctionOriginal = {
  source: string; status: number; receivedAt: string; headers: Record<string, string>; raw: string; sha256: string;
};
type Options = { live?: boolean; asOf?: string; fetcher?: typeof fetch; environmentKey?: string; signal?: AbortSignal };
const base = "https://getmarkethistory.com/query/v1/";
const retained = ["date", "content-type", "x-row-count", "x-bars-charged", "x-bars-paid-remaining",
  "x-bars-remaining", "x-cap-remaining", "x-next-cursor", "x-limit-clamped", "link", "x-data-through", "x-format"];
const dailyHeaders = [...retained, "x-feed", "x-session", "x-hours", "x-adjust", "x-adjustment"];
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const now = () => new Date().toISOString();
const maxBytes = 45_000;

export function listingCloseUrl(symbol: NasdaqFund, from: string, through: string) {
  if (!["TLT","QQQ"].includes(symbol) || !exchangeSession(from) || !exchangeSession(through) ||
      from > through || Date.parse(through) - Date.parse(from) > 35 * 86_400_000)
    throw Error("Invalid Nasdaq closing execution window");
  return base + "auction-close?" + new URLSearchParams({ dataset: "stocks/us", ticker: symbol, start: from, end: through, format: "jsonl" });
}

export function tltSplitUrl(from: string, through: string) {
  return dailySplitUrl("TLT",from,through);
}

export function dailySplitUrl(symbol: RangeFund, from: string, through: string) {
  if (!RANGE_FUNDS.includes(symbol) || !exchangeSession(from) || !exchangeSession(through) ||
      from > through || Date.parse(through) - Date.parse(from) > 35 * 86_400_000)
    throw Error("Invalid ETF split-only comparison window");
  return base + "bars/stocks/us/" + symbol + "/1d?" + new URLSearchParams({ start: from, end: through, feed: "consolidated",
    hours: "regular", adjust: "splits", tz: "exchange", limit: "100", format: "jsonl" });
}

function delivery(c: AuctionOriginal, source: string, from: string, through: string, asOf: string, basis: boolean) {
  const names = basis ? dailyHeaders : retained;
  const sessions = exchangeSessions(from, through);
  if (Object.keys(c).sort().join() !== "headers,raw,receivedAt,sha256,source,status" || c.source !== source ||
      c.status !== 200 || typeof c.raw !== "string" || !c.raw || Buffer.byteLength(c.raw) > maxBytes ||
      sha(c.raw) !== c.sha256 || !rangeInstant(asOf) || !rangeInstant(c.receivedAt) || c.receivedAt > asOf ||
      Date.parse(c.receivedAt) > Date.now()) throw Error("Invalid Nasdaq closing execution receipt");
  const h = c.headers, sent = Date.parse(h.date), last = Date.parse(exchangeSession(through)!.closeAt);
  // The December 13 auction responses omitted X-Format. Newer originals
  // declare the requested JSON Lines encoding. Bind it when present.
  if (("x-format" in h && h["x-format"] !== "jsonl") ||
      Object.entries(h).some(([k,v]) => !names.includes(k) || typeof v !== "string" || /[\r\n]/.test(v)) ||
      !(sent > last && sent <= Date.parse(c.receivedAt)) || new Date(sent).toUTCString() !== h.date ||
      h["content-type"]?.split(";")[0].trim() !== "application/x-ndjson" || h["x-row-count"] !== String(sessions.length) ||
      h["x-bars-charged"] !== (basis ? "100" : "1000") || "x-next-cursor" in h || "x-limit-clamped" in h || "link" in h ||
      ("x-data-through" in h && !(Date.parse(h["x-data-through"]) >= last && Date.parse(h["x-data-through"]) <= sent)))
    throw Error("Incomplete or mistimed Nasdaq closing execution response");
  freeMarketHistoryBalance(new Headers(h));
  const lines = c.raw.replace(/\r?\n$/, "").split(/\r?\n/);
  if (lines.length !== sessions.length) throw Error("Missing Nasdaq closing execution");
  return { sessions, lines };
}

export function verifyTltDailySplits(from: string, through: string, c: AuctionOriginal, asOf: string) {
  return verifyDailySplits("TLT",from,through,c,asOf);
}

export function verifyDailySplits(symbol: RangeFund, from: string, through: string, c: AuctionOriginal, asOf: string) {
  const { lines } = delivery(c, dailySplitUrl(symbol,from,through), from, through, asOf, true);
  const h = c.headers;
  if (!h["x-data-through"] || h["x-hours"] !== "regular" || h["x-feed"] !== "consolidated" ||
      h["x-format"] !== "jsonl" || h["x-session"] !== "exchange America/New_York 00:00" ||
      [h["x-adjust"], h["x-adjustment"]].some(v => v !== undefined && v !== "splits"))
    throw Error("Unverified " + symbol + " daily share basis");
  const bars = parseRegularDailyBars(lines, symbol, through);
  if (bars[0].session !== from) throw Error("Inexact split-only comparison window");
  return { from, through, receivedAt: c.receivedAt, sha256: digest(c), bars };
}

export function verifyListingCloses(symbol: NasdaqFund, from: string, through: string, c: AuctionOriginal, asOf: string) {
  const { lines, sessions } = delivery(c, listingCloseUrl(symbol, from, through), from, through, asOf, false);
  const sent = Date.parse(c.headers.date);
  const rows = sessions.map((session, i) => {
    const r = JSON.parse(lines[i]);
    const clock = exchangeSession(session)!, close = Date.parse(clock.closeAt);
    const utc = typeof r.printed_at === "string" && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/.exec(r.printed_at);
    const at = utc ? Date.parse(utc[1] + "." + (utc[2] ?? "").padEnd(3,"0").slice(0,3) + "Z") : NaN;
    // Reject indicative/fallback official prices, sub-round-lot prints, late corrections and wrong-venue executions.
    if (Object.keys(r).sort().join() !== "condition,day,price,printed_at,size,symbol,venue" ||
        r.symbol !== symbol || r.venue !== "Nasdaq" || r.condition !== "closing_print" || r.day !== session ||
        !Number.isSafeInteger(r.size) || r.size < 100 || !Number.isFinite(r.price) || r.price <= 0 ||
        !utc || !(at >= close && at < close + 15 * 60_000 && at <= sent) ||
        new Date(at).toISOString().slice(0,19) !== utc[1])
      throw Error("Invalid Nasdaq closing execution for " + symbol + " on " + session);
    return { session, printedAt: r.printed_at as string, price: r.price as number, shares: r.size as number,
      earlyClose: close - Date.parse(clock.openAt) === 210 * 60_000 };
  });
  return { symbol, from, through, receivedAt: c.receivedAt, sha256: digest(c), rows };
}

async function acquire(root: string, source: string, through: string, options: Options,
  byteLimit = maxBytes, required = 11_000): Promise<AuctionOriginal> {
  const key = options.environmentKey ?? process.env.MARKET_HISTORY_KEY ??
    (await readResearchReceipt<{apiKey: string}>(resolve(root, ".consensus/private-market-history/credentials.json")))?.apiKey;
  if (!key) throw Error("No free Market History account for closing executions");
  const request = (url: string) => authenticatedFreeMarketHistoryResponse(url, key, options.fetcher, options.signal);
  const fee = await request(base + "fee-rules?dataset=stocks%2Fus&scheme=regulatory_levy&at=" + through);
  try {
    if (fee.status !== 200 || fee.redirected || (fee.headers.has("x-bars-charged") && fee.headers.get("x-bars-charged") !== "0"))
      throw Error("Unexpected fee on the free balance check");
    if (freeMarketHistoryBalance(fee.headers) < required) throw Error("Retaining free allowance for regular-session collection");
  } finally { await fee.body?.cancel(); }
  const response = await request(source);
  const chunks: Uint8Array[] = [], reader = response.body!.getReader();
  let size = 0;
  try {
    if (response.status !== 200 || response.url !== source || response.redirected) throw Error("Unexpected Nasdaq execution delivery");
    freeMarketHistoryBalance(response.headers);
    for (;;) {
      const part = await sourceChunk(reader);
      if (part.done) break;
      size += part.value.length;
      if (size > byteLimit) throw Error("Oversized listing execution delivery");
      chunks.push(part.value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  const headers = Object.fromEntries(dailyHeaders.filter(k => response.headers.has(k)).map(k => [k, response.headers.get(k)!]));
  return { source, status: response.status, receivedAt: now(), headers, raw, sha256: sha(raw) };
}

/** This private historical request never extends the short, live Nasdaq windows used for published observations. */
export const auctionHistoryLimit = 500_000;
export function auctionHistoryUrl(symbol: RangeFund) {
  if (!RANGE_FUNDS.includes(symbol)) throw Error("Unknown historical listing");
  return base + "auction-close?" + new URLSearchParams({ dataset: "stocks/us", ticker: symbol,
    start: "2022-01-03", end: "2026-11-02", format: "jsonl" });
}

export function acquireAuctionHistory(root: string, symbol: RangeFund, options: Options): Promise<AuctionOriginal> {
  if (!options.live || options.asOf !== undefined) throw Error("A historical download requires explicit collection");
  return acquire(root, auctionHistoryUrl(symbol), "2026-11-02", options, auctionHistoryLimit, 12_000);
}

async function load<T>(root: string, symbol: RangeFund, from: string, through: string, options: Options, source: string,
  dir: string, verify: (c: AuctionOriginal, asOf: string) => T) {
  const cutoff = options.asOf ?? now();
  if (!rangeInstant(cutoff) || cutoff <= exchangeSession(through)!.closeAt || Date.parse(cutoff) > Date.now() ||
      (options.live && options.asOf)) throw Error("Closing executions require a completed session and a valid cutoff");
  const folder = resolve(root, ".consensus/private-market-history", dir);
  const file = resolve(folder, [symbol,from,through].join("-") + ".json");
  const original = await readResearchReceipt<AuctionOriginal>(file);
  if (original) return verify(original, cutoff);
  if (!options.live) return null;
  const capture = await acquire(root, source, through, options);
  const verified = verify(capture, now());
  await durableDirectory(folder, 0o700);
  await durableJSON(file, capture, true);
  return verified;
}

export function loadListingCloses(root: string, symbol: NasdaqFund, from: string, through: string, options: Options = {}) {
  return load(root, symbol, from, through, options, listingCloseUrl(symbol, from, through), "listing-auctions-v1",
    (original, cutoff) => verifyListingCloses(symbol, from, through, original, cutoff));
}

export function loadTltDailySplits(root: string, from: string, through: string, options: Options = {}) {
  return loadDailySplits(root,"TLT",from,through,options);
}

export function loadDailySplits(root: string, symbol: RangeFund, from: string, through: string, options: Options = {}) {
  return load(root, symbol, from, through, options, dailySplitUrl(symbol,from,through), "listing-basis-v1",
    (original, cutoff) => verifyDailySplits(symbol,from,through,original,cutoff));
}
