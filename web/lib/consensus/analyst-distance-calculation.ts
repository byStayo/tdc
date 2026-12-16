import { createHash } from "node:crypto";
import { distanceSignal, type distanceWindow } from "./analyst-distance.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { type DisclosureFund } from "./fund-current-reports.ts";
import { parseConsolidatedBars, type DailyDelivery } from "./regular-daily-delivery.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";

export type DistanceWindow = NonNullable<ReturnType<typeof distanceWindow>>;
export type FirmPair = { ticker:string; firm:string; earlier:string; later:string; first:string; last:string };
export type Sample = { fund:DisclosureFund; holdings:string; companies:number; pairs:FirmPair[] };
export type Universe = { proof:string; funds:Sample[] };
export const hash = (s:string) => createHash("sha256").update(s).digest("hex");
export const tickerSymbol = (t:string) => typeof t === "string" && /^[A-Z]{1,5}$/.test(t);

export function validatePairs(sample:Sample, days:string[]) {
  const unique = new Set<string>();
  const symbols = new Set<string>();
  for (const {ticker,firm,earlier,later,first,last} of sample.pairs) {
    const id = ticker+"/"+firm;
    if (unique.has(id) || !tickerSymbol(ticker) || !firm || firm.trim()!==firm ||
        !days.includes(earlier) || !days.includes(later) || earlier>=later ||
        ![first,last].every(v=>typeof v==="string" && /^[0-9]{1,9}(?:\.[0-9]{1,6})?$/.test(v) && +v>0))
      throw Error("Invalid or duplicate pair");
    unique.add(id);
    symbols.add(ticker);
  }
  if (!Number.isSafeInteger(sample.companies) || symbols.size>sample.companies ||
      sample.companies>5000 || unique.size>25_000) throw Error("Invalid company census");
  return [...symbols].sort();
}

// One unmetered 100-record response. Require every session in the
// preselected period, independently of when a newer daily row arrives.
export function closeSeries(d:DailyDelivery<string>, ticker:string, w:DistanceWindow, after:string, at:string) {
  const h = d.headers;
  const through = Date.parse(h["x-data-through"] ?? "");
  const sent = Date.parse(h.date ?? "");
  const lines = d.text.trim().split(/\r?\n/);
  if (!tickerSymbol(ticker) || d.fund!==ticker ||
      d.source!=="https://getmarkethistory.com/api/v1/bars/stocks/us/"+ticker+"/1d?hours=regular&adjust=raw" ||
      hash(d.text)!==d.sha256 || !rangeInstant(d.retrievedAt) || d.retrievedAt<after || d.retrievedAt>at ||
      !(sent>=through && through>=Date.parse(exchangeSession(w.through)!.closeAt) && sent<=Date.parse(d.retrievedAt)) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(h["x-data-through"]??"") ||
      new Date(through).toISOString()!==h["x-data-through"]!.replace(/(\d{2}:\d{2}:\d{2})Z$/,"$1.000Z") ||
      [h["x-adjust"],h["x-adjustment"]].some(x=>x!=null && x!=="raw") ||
      h["x-next-cursor"]!=null || h["x-hours"]!=="regular" || h["x-feed"]!=="consolidated" ||
      !["exchange America/New_York 00:00","venue America/New_York 00:00"].includes(h["x-session"]??"") ||
      h["x-format"]!=="jsonl" || h["content-type"]?.split(";")[0].trim().toLowerCase()!=="application/x-ndjson" ||
      h["x-preview-limit"]!=="100" || lines.length>100 || h["x-row-count"]!==String(lines.length) ||
      (h["x-bars-charged"]!==null && h["x-bars-charged"]!=="0"))
    throw Error("Unverified regular daily source");
  const id:number = JSON.parse(lines[0]).symbol_id;
  const last = String(JSON.parse(lines.at(-1)!).timestamp).slice(0,10);
  if (!Number.isSafeInteger(id) || id<1 || last<w.through || last>newYorkDate(d.retrievedAt))
    throw Error("Unverified stock or time window");
  const bars = parseConsolidatedBars(lines,ticker,id,last).filter(b=>b.session>=w.from && b.session<=w.through);
  if (bars.map(b=>b.session).join()!==w.days.join()) throw Error("Missing session in analyst window");
  return {id,close:new Map(bars.map(b=>[b.session,b.close]))};
}

// Keep exact decimal half points. A $1.00005 target on a $1.00 close
// widens the distance by 1 bp, and a $0.99995 target narrows it by 1 bp.
function scaled(text:string) {
  if (!/^\d{1,12}(?:\.\d{1,10})?$/.test(text) || !(Number(text)>0)) throw Error("Invalid report-date number");
  const [whole, part=""] = text.split(".");
  return BigInt(whole+part.padEnd(10,"0"));
}

export function distanceBp(target:string,close:number) {
  const c = scaled(String(close));
  const n = (scaled(target)-c)*10000n;
  return n<0n ? -((-2n*n+c)/(2n*c)) : (2n*n+c)/(2n*c);
}

export function aggregateTargets(sample:Sample, days:string[], sources:Map<string,Map<string,number>>,
  checkedAt:string, proof:string) {
  const symbols = validatePairs(sample,days);
  const firms = new Set(sample.pairs.map(row=>row.firm));
  if (symbols.length<5 || firms.size<3) return null;
  const totals = new Map(symbols.map(t=>[t,0]));
  let latest="";
  for (const {ticker,earlier,later,first,last} of sample.pairs) {
    const series=sources.get(ticker);
    const a=series?.get(earlier), b=series?.get(later);
    if (!a || !b) throw Error("Missing report-date price");
    const delta=distanceBp(last,b)-distanceBp(first,a);
    totals.set(ticker,totals.get(ticker)!+(delta>0n?1:delta<0n?-1:0));
    if (later>latest) latest=later;
  }
  const counts=[...totals.values()];
  return distanceSignal({fund:sample.fund,holdings:sample.holdings,latest,checkedAt,proof,firms:firms.size,
    pairs:sample.pairs.length,wider:counts.filter(v=>v>0).length,narrower:counts.filter(v=>v<0).length,
    tied:counts.filter(v=>v===0).length});
}
