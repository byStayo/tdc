import {createHash} from "node:crypto";
import {join} from "node:path";
import {durableDirectory, durableJSON} from "../publication-storage.ts";
import {extendedResearchSession, extendedResearchSessions} from "./extended-research-calendar.ts";
import {INTERNATIONAL_FUNDS, type InternationalFund} from "./international-equity.ts";
import {internationalIds, internationalReturn} from "./international-equity-source.ts";
import {freeMarketHistoryBalance} from "./market-history-boundaries.ts";
import {authenticatedFreeMarketHistoryResponse} from "./market-history-hourly-access.ts";
import {parseDailyRecord} from "./regular-daily-delivery.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {sourceChunk} from "./source-failure.ts";

const start = "2022-01-03", end = "2026-11-02";
export const internationalDates = Object.freeze(extendedResearchSessions(start, end));
export const internationalMethod = "prelaunch-international-regular-v1";
export const internationalDirectory = (root: string) => join(root, ".consensus/private-market-history", internationalMethod);
const limit = 1300, minimumReserve = 10_000, maxSize = 800_000;
const base = "https://getmarkethistory.com/query/v1/";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const allowed = ["content-type","date","x-hours","x-session","x-format","x-feed","x-bars-charged","x-bars-paid-remaining",
  "x-bars-remaining","x-cap-remaining","x-row-count","x-data-through","x-next-cursor","x-limit-clamped","link","x-adjust","x-adjustment"];
export type Original = {source: string; headers: Record<string,string>; receivedAt: string; text: string; sha256: string};
type FetchOptions = {live?: boolean; fetcher?: typeof fetch; signal?: AbortSignal};

export function internationalHistoryUrl(fund: InternationalFund) {
  if (!INTERNATIONAL_FUNDS.includes(fund)) throw Error("Unknown international security");
  return base + "bars/stocks/us/" + fund + "/1d?" + new URLSearchParams({
    start, end, feed:"consolidated", hours:"regular", adjust:"raw", tz:"exchange", limit:String(limit), format:"jsonl",
  });
}

export function checkInternationalHistory(fund: InternationalFund, original: Original, cutoff: string) {
  const {headers:h, source, receivedAt, text, sha256} = original;
  const sent = Date.parse(h.date), through = Date.parse(h["x-data-through"]);
  if (source !== internationalHistoryUrl(fund) || !rangeInstant(cutoff) || !rangeInstant(receivedAt) ||
      receivedAt > cutoff || !Number.isFinite(sent) || new Date(sent).toUTCString() !== h.date ||
      !(Date.parse(extendedResearchSession(end)!.closeAt) <= through && through <= sent && sent <= Date.parse(receivedAt)) ||
      typeof text !== "string" || Buffer.byteLength(text) > maxSize || sha(text) !== sha256 ||
      Object.entries(h).some(([key,v]) => !allowed.includes(key) || typeof v !== "string" || /[\r\n]/.test(v)) ||
      h["content-type"]?.split(";")[0].trim() !== "application/x-ndjson" ||
      h["x-format"] !== "jsonl" || h["x-feed"] !== "consolidated" || h["x-hours"] !== "regular" ||
      h["x-session"] !== "exchange America/New_York 00:00" ||
      [h["x-adjust"],h["x-adjustment"]].some(s => s !== undefined && s !== "raw") ||
      ["x-next-cursor","x-limit-clamped","link"].some(key => key in h) ||
      internationalDates.length !== 1213 || h["x-row-count"] !== String(internationalDates.length) ||
      h["x-bars-charged"] !== String(limit) || freeMarketHistoryBalance(new Headers(h)) < minimumReserve)
    throw Error("Check international history delivery for " + fund);
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  if (lines.length !== internationalDates.length) throw Error("Incomplete daily history for " + fund);
  return lines.map((line, i) => {
    const bar = parseDailyRecord(line, fund, internationalIds[fund]);
    if (bar.session !== internationalDates[i]) throw Error("Unordered or missing daily history for " + fund);
    return internationalReturn(bar.open, bar.close);
  });
}

async function request(root: string, fund: InternationalFund, options: FetchOptions) {
  if (!options.live) throw Error("Missing retained international history for " + fund);
  const key = process.env.MARKET_HISTORY_KEY ??
    (await readResearchReceipt<{apiKey: string}>(join(root, ".consensus/private-market-history/credentials.json")))?.apiKey;
  if (!key) throw Error("Free Market History account unavailable");
  const send = (url: string) => authenticatedFreeMarketHistoryResponse(url, key, options.fetcher, options.signal);
  const fee = await send(base + "fee-rules?dataset=stocks%2Fus&scheme=regulatory_levy&at=" + end);
  try {
    if ((fee.headers.get("x-bars-charged") ?? "0") !== "0" ||
        freeMarketHistoryBalance(fee.headers) < minimumReserve + limit)
      throw Error("Retaining free allowance for regular-session checks");
  } finally {await fee.body?.cancel();}
  const source = internationalHistoryUrl(fund);
  const response = await send(source);
  if (response.status !== 200 || response.redirected || response.url !== source ||
      response.headers.get("content-type")?.split(";")[0].trim() !== "application/x-ndjson") {
    await response.body?.cancel();
    throw Error("Expected one complete original history for " + fund);
  }
  const reader = response.body!.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const chunk = await sourceChunk(reader);
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxSize) throw Error("Oversize international equity history");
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

/** Private, one-time signed historical read. Never called from the daily publisher. */
export async function internationalHistory(root: string, options: FetchOptions = {}) {
  const directory = internationalDirectory(root);
  if (options.live) await durableDirectory(directory, 0o700);
  const histories = [];
  for (const fund of INTERNATIONAL_FUNDS) {
    const file = join(directory, fund + ".json");
    let original = await readResearchReceipt<Original>(file);
    if (!original) {
      original = await request(root, fund, options);
      // Save each paid-in-free-units response for diagnosis before parsing.
      // Always revalidate that same packet before consuming its values.
      await durableJSON(file, original, true);
    }
    const values = checkInternationalHistory(fund, original, new Date().toISOString());
    histories.push({fund, values, receivedAt:original.receivedAt, digest:sha(JSON.stringify(original))});
  }
  return histories;
}
