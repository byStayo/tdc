import {createHash} from "node:crypto";
import {lstat} from "node:fs/promises";
import {join} from "node:path";
import {durableJSON} from "../publication-storage.ts";
import {extendedResearchSessions} from "./extended-research-calendar.ts";
import {freeMarketHistoryBalance} from "./market-history-boundaries.ts";
import {authenticatedFreeMarketHistoryResponse} from "./market-history-hourly-access.ts";
import {marketHistoryPreview} from "./market-history-preview.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {sourceChunk} from "./source-failure.ts";

export const spySkewMethod = "prelaunch-spy-spx-skew-v1";
export const spySkewFolder = (root: string) => join(root, ".consensus/private-market-history", spySkewMethod);
const start = "2022-01-03", end = "2026-11-02";
export const spySkewSessions = Object.freeze(extendedResearchSessions(start, end));
const sessions = new Set(spySkewSessions);
const indexes = {
  SKEW: {id:4, name:"Skew Index (S&P 500)"},
  VIX: {id:5, name:"Volatility Index (S&P 500, 30-day)"},
} as const;
export type SpyIndex = keyof typeof indexes;
const query = "https://getmarkethistory.com/query/v1/";
const limit = 1300, reserve = 10_000, maxSize = 800_000;
const catalogPath = (symbol: SpyIndex) => "volatility/us/" + symbol;
const catalogUrl = (symbol: SpyIndex) => "https://getmarkethistory.com/api/v1/" + catalogPath(symbol);
export const spyIndexUrl = (symbol: SpyIndex) => query + "bars/" + catalogPath(symbol) + "/1d?" +
  new URLSearchParams({start, end, limit:String(limit), format:"jsonl"});
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const headers = ["content-type", "date", "x-format", "x-session", "x-row-count", "x-data-through",
  "x-bars-charged", "x-bars-remaining", "x-bars-paid-remaining", "x-cap-remaining",
  "x-next-cursor", "x-limit-clamped", "link", "x-preview-limit", "x-adjust", "x-adjustment"];
type Packet = {source:string; receivedAt:string; text:string; sha256:string};
export type SpyIndexReceipt = Packet & {catalog:Packet; headers:Record<string,string>};

export async function spyReceipt<T>(path:string) {
  const item = await readResearchReceipt<T>(path);
  if (item === null) {
    // An existing JSON null is corrupt evidence, never an invitation to refetch.
    try { await lstat(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    throw Error("Invalid private SPY skew receipt");
  }
  return item;
}

function checkPacket(packet:Packet, source:string, cutoff:string, limitBytes:number) {
  if (packet.source !== source || !rangeInstant(cutoff) || !rangeInstant(packet.receivedAt) ||
      packet.receivedAt > cutoff || typeof packet.text !== "string" ||
      Buffer.byteLength(packet.text) > limitBytes || sha(packet.text) !== packet.sha256)
    throw Error("Invalid SPY skew source or digest");
}

export function checkSpyCatalog(symbol: SpyIndex, catalog:Packet, cutoff:string) {
  checkPacket(catalog,catalogUrl(symbol),cutoff,500_000);
  const meta = JSON.parse(catalog.text);
  const contract = meta.contract;
  const daily = meta.bars.timeframes.filter((r:{timeframe:string}) => r.timeframe === "1d");
  const frame = daily[0];
  // Cboe's proposed recalculation starts in 2013. Reject a replacement history
  // even when it would still include the whole study period.
  if (meta.dataset !== "volatility/us" || meta.ticker !== symbol || meta.revised_at !== null ||
      contract.asset_class !== "volatility" || contract.name !== indexes[symbol].name ||
      contract.country !== "US" || contract.currency !== "USD" || contract.exchange !== "Cboe" ||
      contract.status !== "active" || daily.length !== 1 || frame.first !== "1990-01-02T00:00:00Z" ||
      !Number.isSafeInteger(frame.rows) || frame.rows < 9000 ||
      !/^\d{4}-\d\d-\d\dT00:00:00Z$/.test(frame.last) || frame.last < end + "T00:00:00Z" ||
      !(Date.parse(frame.last) < Date.parse(frame.updated) && Date.parse(frame.updated) <= Date.parse(catalog.receivedAt)))
    throw Error("Changed methodology, revision or catalogue for " + symbol);
}

export function checkSpyIndex(symbol: SpyIndex, receipt:SpyIndexReceipt, cutoff:string) {
  checkPacket(receipt,spyIndexUrl(symbol),cutoff,maxSize);
  checkSpyCatalog(symbol,receipt.catalog,receipt.receivedAt);
  const h = receipt.headers, lines = receipt.text.replace(/\r?\n$/, "").split(/\r?\n/);
  const sent = Date.parse(h.date), through = Date.parse(h["x-data-through"]);
  if (!Number.isFinite(sent) || new Date(sent).toUTCString() !== h.date ||
      !(Date.parse(end) <= through && through <= sent && sent <= Date.parse(receipt.receivedAt)) ||
      Object.entries(h).some(([key,v]) => !headers.includes(key) || typeof v !== "string" || /[\r\n]/.test(v)) ||
      h["content-type"]?.split(";")[0].trim() !== "application/x-ndjson" || h["x-format"] !== "jsonl" ||
      h["x-session"] !== "UTC 00:00" || ["x-next-cursor","x-limit-clamped","link","x-preview-limit"].some(k => k in h) ||
      [h["x-adjust"],h["x-adjustment"]].some(v => v !== undefined && v !== "raw") ||
      h["x-row-count"] !== String(lines.length) || lines.length > limit ||
      h["x-bars-charged"] !== String(limit) || freeMarketHistoryBalance(new Headers(h)) < reserve)
    throw Error("Invalid SPY skew history headers for " + symbol);
  const values = new Map<string,number>();
  let previous = "";
  for (const line of lines) {
    const row = JSON.parse(line);
    const date = String(row.timestamp).slice(0,10);
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !rangeInstant(date+"T00:00:00.000Z") ||
        date < start || date > end || date <= previous || [0,6].includes(new Date(date).getUTCDay()) ||
        row.timestamp !== date+"T00:00:00Z" || row.symbol !== symbol || row.symbol_id !== indexes[symbol].id ||
        row.is_gap !== false || row.gap_fill_method !== 0 || row.trade_count !== 0 || row.volume !== 0 ||
        ![row.open,row.high,row.low,row.close].every(v => Number.isFinite(v) && v > 0) ||
        row.low > Math.min(row.close,row.open) || row.high < Math.max(row.close,row.open))
      throw Error("Invalid or unordered volatility observation for " + symbol);
    previous = date;
    // Cboe can disseminate index values on an equity holiday. Those dates
    // cannot enter the exchange-session lag or replace an equity session.
    if (sessions.has(date)) values.set(date,row.close);
  }
  if (sessions.size !== 1213 || spySkewSessions.some(date =>
      values.has(date) !== !(symbol === "SKEW" && date === "2024-11-29")))
    throw Error("Changed SPY skew calendar coverage for " + symbol);
  return values;
}

export function checkSpyAllowance(response: Headers, requests: number) {
  if ((response.get("x-bars-charged") ?? "0") !== "0" || ![1,2].includes(requests) ||
      freeMarketHistoryBalance(response) < reserve + limit*requests)
    throw Error("Insufficient free allowance for SPY skew and the regular-session reserve");
}

async function fetchCatalog(symbol:SpyIndex) {
  const {text,sha256} = await marketHistoryPreview(catalogPath(symbol), async (url,init) => {
    const r = await fetch(url,init);
    if (r.status === 200 && !r.redirected && r.url === url) return r;
    await r.body?.cancel();
    throw Error("Unexpected volatility catalogue response");
  });
  const catalog = {source:catalogUrl(symbol),text,sha256,receivedAt:new Date().toISOString()};
  checkSpyCatalog(symbol,catalog,catalog.receivedAt);
  return catalog;
}

async function fetchIndex(symbol:SpyIndex, catalog:Packet, send:(url:string) => Promise<Response>, remaining:number) {
  // Use the same unmetered account check as the other historical studies.
  const status = await send(query + "fee-rules?dataset=stocks%2Fus&scheme=regulatory_levy&at=" + end);
  try { checkSpyAllowance(status.headers,remaining); }
  finally { await status.body?.cancel(); }
  const source = spyIndexUrl(symbol);
  const response = await send(source);
  if (response.status !== 200 || response.redirected || response.url !== source ||
      response.headers.get("content-type")?.split(";")[0].trim() !== "application/x-ndjson") {
    await response.body?.cancel();
    throw Error("Incomplete volatility history response for " + symbol);
  }
  const reader = response.body!.getReader(), chunks:Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await sourceChunk(reader);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxSize) throw Error("Oversize volatility history");
      chunks.push(part.value);
    }
  } catch (error) { await reader.cancel().catch(() => undefined); throw error; }
  finally { reader.releaseLock(); }
  const text = new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks));
  return {source,catalog,text,sha256:sha(text),receivedAt:new Date().toISOString(),
    headers:Object.fromEntries(headers.flatMap(k => response.headers.has(k) ? [[k,response.headers.get(k)!]] : []))};
}

export async function spySkewSources(root:string, allowMissing:boolean) {
  const symbols = ["SKEW","VIX"] as const;
  const path = (symbol:SpyIndex) => join(spySkewFolder(root),symbol+".json");
  const saved = new Map<SpyIndex,{receipt:SpyIndexReceipt; values:Map<string,number>}>();
  function accept(symbol:SpyIndex,receipt:SpyIndexReceipt) {
    const values = checkSpyIndex(symbol,receipt,new Date().toISOString());
    saved.set(symbol,{receipt,values});
  }
  for (const symbol of symbols) {
    const receipt = await spyReceipt<SpyIndexReceipt>(path(symbol));
    if (receipt !== null) accept(symbol,receipt);
    else if (!allowMissing) throw Error("Missing frozen volatility source for " + symbol);
  }
  const missing = symbols.filter(s => !saved.has(s));
  if (missing.length) {
    const catalogs = {SKEW:await fetchCatalog("SKEW"), VIX:await fetchCatalog("VIX")};
    const key = process.env.MARKET_HISTORY_KEY ??
      (await readResearchReceipt<{apiKey:string}>(join(root,".consensus/private-market-history/credentials.json")))?.apiKey;
    if (!key) throw Error("Missing free Market History access");
    const signal = AbortSignal.timeout(155_000);
    const send = (url:string) => authenticatedFreeMarketHistoryResponse(url,key,fetch,signal);
    for (const [i,symbol] of missing.entries()) {
      const original = await fetchIndex(symbol,catalogs[symbol],send,missing.length-i);
      // Keep a delivered packet even when validation fails. Do not spend bars
      // again to replace a questionable packet.
      await durableJSON(path(symbol),original,true);
      accept(symbol,original);
    }
  }
  return {SKEW:saved.get("SKEW")!,VIX:saved.get("VIX")!};
}
