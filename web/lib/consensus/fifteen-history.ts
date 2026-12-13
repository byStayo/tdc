// Public Market History previews for a private prelaunch study only.
// Two extended-hours daily records put separate boundaries on the premarket.
// Neither daily return is used. Other fields may belong to a *later* session.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { extendedResearchSession } from "./extended-research-calendar.ts";
import {freeMarketHistoryBalance} from "./market-history-boundaries.ts";
import { marketHistoryPreview } from "./market-history-preview.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { durableDirectory, durableJSON } from "../publication-storage.ts";

export const fifteenHome = ".consensus/private-research/fifteen-v1";
export const zones = ["UTC-09:00","UTC+09:30","UTC-08:00","UTC+10:30"] as const;
export type Zone = typeof zones[number];
export const windows = [
  ["2024-12-17","2024-12-31"],["2025-01-02","2025-01-31"],["2025-02-03","2025-02-06"],
  ["2025-03-07","2025-03-18"],["2025-04-16","2025-04-30"],["2025-05-01","2025-05-01"],
  ["2025-06-06","2025-06-30"],["2025-07-01","2025-07-31"],["2025-08-01","2025-08-29"],
  ["2025-09-02","2025-09-30"],["2025-10-01","2025-10-09"],["2026-01-16","2026-01-30"],
  ["2026-02-02","2026-02-10"],["2026-03-06","2026-03-31"],["2026-04-01","2026-04-30"],
] as const;
export const earlierWindows=[
  ["2024-01-03","2024-01-31"],["2024-02-01","2024-02-01"],["2024-03-08","2024-03-28"],
  ["2024-04-02","2024-04-30"],["2024-05-01","2024-05-31"],["2024-06-03","2024-06-28"],
  ["2024-07-01","2024-07-31"],["2024-08-01","2024-08-30"],["2024-09-03","2024-09-30"],
  ["2024-10-01","2024-10-31"],["2024-11-01","2024-11-26"],["2024-12-02","2024-12-16"],
] as const;
export const reserve=100_000;
export const barLimit=400;
export const prefix="earlier-";
export const freeAccountRoute=(key:string)=>key.startsWith(prefix+"UTC");
export const actualKey=(key:string)=>key.startsWith(prefix)?key.slice(prefix.length):key;
const minute = 60_000;
export const firstMinute = (day:string) => Date.parse(extendedResearchSession(day)!.openAt)-330*minute;
export const bellAt = (day:string) => firstMinute(day)+330*minute;
export const iso = (t:number) => new Date(t).toISOString();

export type Preview = { path:string; sha256:string; text:string; retrievedAt:string; headers:Record<string,string> };
export const originalPath = (fund:RangeFund,key:string) => {
  if(!RANGE_FUNDS.includes(fund))throw Error("Unexpected ticker");
  const slot=actualKey(key);
  const dates=slot===key?windows:earlierWindows;
  const query = dates.find(([from])=>from.slice(0,7)===slot);
  const stem = "stocks/us/"+fund;
  if (query) return stem+"/gaps?"+new URLSearchParams({timeframe:"1m",hours:"extended",
    start:iso(firstMinute(query[0])),end:iso(bellAt(query[1])-minute)});
  if (!zones.some(t=>t===slot)) throw Error("Unknown premarket edge");
  if(freeAccountRoute(key))return "https://getmarkethistory.com/query/v1/bars/"+stem+"/1d?"+new URLSearchParams({
    start:"2024-01-01",end:"2024-12-31",feed:"consolidated",hours:"extended",adjust:"raw",tz:slot,
    limit:String(barLimit),format:"jsonl"});
  return "bars/"+stem+"/1d?"+new URLSearchParams({hours:"extended",tz:key,adjust:"raw",
    start:"2024-12-15",end:"2026-05-01",limit:"1000"});
};
export const originalFile = (root:string,fund:RangeFund,key:string) => join(root,fifteenHome,"sources",
  fund+"-"+key.replace(":","")+".json");
export const months=windows.map(([from])=>from.slice(0,7));
export const requests=[...zones,...months].flatMap(key=>RANGE_FUNDS.map(fund=>({fund,key})));
export const earlierMonths=earlierWindows.map(([from])=>from.slice(0,7));
export const earlierRequests=[...zones,...earlierMonths].flatMap(value=>RANGE_FUNDS.map(fund=>({fund,key:prefix+value})));
export const keepHeaders=["date","content-type","x-session","x-preview-from","x-hours","x-format","x-row-count",
  "x-feed","x-data-through","x-next-cursor","x-bars-charged","x-content-type-options","x-bars-remaining",
  "x-bars-paid-remaining","x-cap-remaining","x-limit-clamped","x-adjust","x-adjustment","link"];
export function checkPreview(doc:Preview, fund:RangeFund, key:string) {
  const h=doc.headers, account=freeAccountRoute(key);
  const path=originalPath(fund,key);
  if (doc.path!==path || !doc.text || Buffer.byteLength(doc.text)>500000 ||
    createHash("sha256").update(doc.text).digest("hex")!==doc.sha256 ||
    !Number.isFinite(Date.parse(h.date)) || !Number.isFinite(Date.parse(doc.retrievedAt)) ||
    new Date(doc.retrievedAt).toISOString()!==doc.retrievedAt || doc.retrievedAt<"2026-12-13T00:00:00.000Z" ||
    Math.abs(Date.parse(h.date)-Date.parse(doc.retrievedAt))>60_000 || h["x-feed"]!=="consolidated" ||
    (!account&&h["x-bars-charged"]!==undefined&&h["x-bars-charged"]!=="0") ||
    ["x-next-cursor","x-limit-clamped","link"].some(k=>Object.hasOwn(h,k)) ||
    Object.entries(h).some(([k,v])=>!keepHeaders.includes(k)||typeof v!=="string"||/[\r\n]/.test(v)) ||
    [h["x-adjust"],h["x-adjustment"]].some(a=>a!==undefined&&a!=="raw"))
    throw Error("Unverified premarket source");
  if(path.startsWith("bars/")||account){
    const rows=doc.text.trim().split(/\r?\n/);
    if (!h["content-type"].includes("application/x-ndjson") || h["x-format"]!=="jsonl" ||
      h["x-session"]!==actualKey(key)+" 00:00" || h["x-hours"]!=="extended" ||
      (!account&&!(Date.parse(h["x-preview-from"])<=Date.parse("2024-12-15"))) ||
      !(Date.parse(h["x-data-through"])>Date.parse("2026-05-01")) ||
      h["x-row-count"]!==String(rows.length) || rows.length<(account?250:330) || rows.length>(account?barLimit:1000) ||
      (account&&(h["x-bars-charged"]!==String(100*Math.ceil(rows.length/100)) || freeMarketHistoryBalance(new Headers(h))<reserve)))
      throw Error("Incomplete premarket boundaries");
  }else{
    const data=JSON.parse(doc.text);
    const q=new URLSearchParams(path.split("?")[1]);
    if(!h["content-type"].includes("application/json") || data.ticker!==fund || data.dataset!=="stocks/us" ||
      data.feed!=="consolidated"||data.hours!=="extended"||data.timeframe!=="1m" ||
      iso(Date.parse(data.start))!==q.get("start") || iso(Date.parse(data.end))!==q.get("end") ||
      !Array.isArray(data.ranges))throw Error("Incomplete premarket minute map");
  }
}

export async function historyOriginal(root:string, fund:RangeFund, key:string) {
  const file=originalFile(root,fund,key);
  const doc=await readResearchReceipt<Preview>(file);
  if(doc)checkPreview(doc,fund,key);
  return doc;
}

export async function missingOriginal(root:string,fund:RangeFund,key:string,fetcher:typeof fetch){
  const path=originalPath(fund,key);
  if(freeAccountRoute(key))throw Error("A separate free-only allowance check is required");
  const d=await marketHistoryPreview(path,fetcher);
  const doc={path,sha256:d.sha256,text:d.text,retrievedAt:new Date().toISOString(),
    headers:Object.fromEntries([...d.headers].filter(([k])=>keepHeaders.includes(k)))};
  checkPreview(doc,fund,key);
  await durableDirectory(join(root,fifteenHome,"sources"),0o700);
  await durableJSON(originalFile(root,fund,key),doc,true);
}
