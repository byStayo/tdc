import {createHash} from "node:crypto";
import {join} from "node:path";
import {durableJSON} from "../publication-storage.ts";
import {extendedResearchSession, extendedResearchSessions} from "./extended-research-calendar.ts";
import type {InternationalFund} from "./international-equity.ts";
import {internationalIds} from "./international-equity-source.ts";
import {freeMarketHistoryBalance, MARKET_HISTORY_ETF_IDS, type MarketHistoryETF} from "./market-history-boundaries.ts";
import {authenticatedFreeMarketHistoryResponse} from "./market-history-hourly-access.ts";
import {parseDailyRecord} from "./regular-daily-delivery.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {sourceChunk} from "./source-failure.ts";

const start = "2022-01-03", end = "2026-11-02";
export const archiveDates = Object.freeze(extendedResearchSessions(start, end));
const limit = 1300, minimumReserve = 10_000, maxSize = 800_000;
const base = "https://getmarkethistory.com/query/v1/";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const allowed = ["content-type","date","x-hours","x-session","x-format","x-feed","x-bars-charged","x-bars-paid-remaining",
  "x-bars-remaining","x-cap-remaining","x-row-count","x-data-through","x-next-cursor","x-limit-clamped","link","x-adjust","x-adjustment"];
export type Original = {source: string; headers: Record<string,string>; receivedAt: string; text: string; sha256: string};
export type FetchOptions = {live?: boolean; fetcher?: typeof fetch; signal?: AbortSignal};

type Security = InternationalFund | MarketHistoryETF;
type Basis = "raw" | "splits";
const ids = Object.freeze({...internationalIds, ...MARKET_HISTORY_ETF_IDS});

export function archiveUrl(fund: Security, basis: Basis) {
  if (!Object.hasOwn(ids,fund) || !["raw","splits"].includes(basis))
    throw Error("Unknown security or adjustment");
  return base + "bars/stocks/us/" + fund + "/1d?" + new URLSearchParams({
    start, end, feed:"consolidated", hours:"regular", adjust:basis, tz:"exchange", limit:String(limit), format:"jsonl",
  });
}

export function checkArchive(fund: Security, basis: Basis, original: Original, cutoff: string) {
  const {headers:h, source, receivedAt, text, sha256} = original;
  const sent = Date.parse(h.date), through = Date.parse(h["x-data-through"]);
  if (source !== archiveUrl(fund,basis) || !rangeInstant(cutoff) || !rangeInstant(receivedAt) ||
      receivedAt > cutoff || !Number.isFinite(sent) || new Date(sent).toUTCString() !== h.date ||
      !(Date.parse(extendedResearchSession(end)!.closeAt) <= through && through <= sent && sent <= Date.parse(receivedAt)) ||
      typeof text !== "string" || Buffer.byteLength(text) > maxSize || sha(text) !== sha256 ||
      Object.entries(h).some(([key,v]) => !allowed.includes(key) || typeof v !== "string" || /[\r\n]/.test(v)) ||
      h["content-type"]?.split(";")[0].trim() !== "application/x-ndjson" ||
      h["x-format"] !== "jsonl" || h["x-feed"] !== "consolidated" || h["x-hours"] !== "regular" ||
      h["x-session"] !== "exchange America/New_York 00:00" ||
      [h["x-adjust"],h["x-adjustment"]].some(s => s !== undefined && s !== basis) ||
      ["x-next-cursor","x-limit-clamped","link"].some(key => key in h) ||
      archiveDates.length !== 1213 || h["x-row-count"] !== String(archiveDates.length) ||
      h["x-bars-charged"] !== String(limit) || freeMarketHistoryBalance(new Headers(h)) < minimumReserve)
    throw Error("Check daily history delivery for " + fund);
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  if (lines.length !== archiveDates.length) throw Error("Incomplete daily history for " + fund);
  return lines.map((line, i) => {
    const bar = parseDailyRecord(line, fund, ids[fund]);
    if (bar.session !== archiveDates[i]) throw Error("Unordered or missing daily history for " + fund);
    return bar;
  });
}

async function request(root: string, fund: Security, basis: Basis, options: FetchOptions) {
  const source = archiveUrl(fund,basis);
  if (!options.live) throw Error("Missing retained daily history for " + fund);
  const key = process.env.MARKET_HISTORY_KEY ??
    (await readResearchReceipt<{apiKey: string}>(join(root, ".consensus/private-market-history/credentials.json")))?.apiKey;
  if (!key) throw Error("Free Market History account unavailable");
  const send = (url: string) => authenticatedFreeMarketHistoryResponse(url, key, options.fetcher, options.signal);
  const fee = await send(base + "fee-rules?dataset=stocks%2Fus&scheme=regulatory_levy&at=" + end);
  try {
    if (fee.status !== 200 || fee.redirected || (fee.headers.get("x-bars-charged") ?? "0") !== "0" ||
        freeMarketHistoryBalance(fee.headers) < minimumReserve + limit)
      throw Error("Retaining free allowance for regular-session checks");
  } finally {await fee.body?.cancel();}
  const response = await send(source);
  if (response.status !== 200 || !response.body || response.redirected || response.url !== source ||
      response.headers.get("content-type")?.split(";")[0].trim() !== "application/x-ndjson") {
    await response.body?.cancel();
    throw Error("Expected one complete original history for " + fund);
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const chunk = await sourceChunk(reader);
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxSize) throw Error("Oversize daily history");
      chunks.push(chunk.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {reader.releaseLock();}
  const text = new TextDecoder("utf-8", {fatal:true}).decode(Buffer.concat(chunks));
  const headers = Object.fromEntries(allowed.flatMap(k => response.headers.has(k) ? [[k,response.headers.get(k)!]] : []));
  return {source, headers, text, sha256:sha(text), receivedAt:new Date().toISOString()};
}

/** An authenticated download is immutable even on a parse failure. Replays
 * can never spend units to replace an original that failed validation. */
export async function readArchive(root: string, fund: Security, basis: Basis, file: string, options: FetchOptions) {
  let original = await readResearchReceipt<Original>(file);
  if (!original) {
    original = await request(root, fund, basis, options);
    await durableJSON(file, original, true);
  }
  const bars = checkArchive(fund, basis, original, new Date().toISOString());
  return {bars, receivedAt:original.receivedAt, digest:sha(JSON.stringify(original))};
}
