import type { Snapshot } from "./consensus/types.ts";
import { INSTRUMENT_REPORTS } from "./instrument-reports.ts";
import { CHART_PREFIX } from "./consensus/regular-chart-labels.ts";

// The edition contains reviewed changes, never the underlying trades. Compare
// only matching regular closes. An older edition may have no comparison at all.
export function closingMoves(snapshot: Pick<Snapshot, "signals" | "regularComparisons" | "cutoff">) {
  const rows = snapshot.regularComparisons ?? [];
  const session = rows[0]?.session;
  if (!session || rows.some(row => row.session !== session) || session > snapshot.cutoff.slice(0,10)) return [];
  return INSTRUMENT_REPORTS.flatMap(({symbol, name})=>{
    const matching = rows.filter(r => r.fund === symbol);
    const signal = snapshot.signals.find(s => s.id === CHART_PREFIX + symbol);
    if (matching.length !== 1 || signal?.status !== "available" || signal.metrics[0]?.date !== session) return [];
    const item = matching[0];
    const longer = signal.metrics[2];
    const values = [item.oneSession, item.fiveSessions, longer?.value] as const;
    if (longer?.unit !== "%" || longer.date !== session || !values.every(Number.isFinite)) return [];
    return [{symbol, name, session, values, source:signal.source.url}];
  });
}

export type ComparisonRow = ReturnType<typeof closingMoves>[number] & { hourly?: true };
export const earlyPeriods = ["4–5", "5–6", "6–7"] as const;
export const signedReturn = (n: number, hourly = false) =>
  (n < 0 ? "−" : n > 0 ? "+" : "") + Math.abs(n).toFixed(hourly ? 2 : 1) + "%";
// A $100 starting amount changes by exactly one dollar per percentage point.
// Use the same rounded return readers see on the chart.
export const hundredDollars = (n: number, hourly = false) =>
  "$" + (100 + Number(n.toFixed(hourly ? 2 : 1))).toFixed(2);
export const periods = [1,5,20] as const;
export function moveCaption(rows:ComparisonRow[], selected:string, period:0|1|2) {
  const hourly = rows[0]?.hourly;
  if (rows.some(r => r.hourly !== hourly || r.session !== rows[0].session)) return null;
  const fund = rows.find(r=>r.symbol===selected);
  if (!rows.length || (selected!=="MARKET" && !fund)) return null;
  const count = rows.length;
  const sorted = [...rows].sort((a,b)=>b.values[period]-a.values[period]);
  const first = fund ?? sorted[0];
  const n = first.values[period];
  const tied = !fund && count>1 && sorted[1].values[period]===n;
  const gain = rows.filter(row=>row.values[period]>0).length;
  const loss = rows.filter(row=>row.values[period]<0).length;
  const unchanged = count - gain - loss;
  const periodText = hourly ? "the "+earlyPeriods[period]+" a.m. ET window" : period===0?"the last trading day":"the last "+periods[period]+" trading days";
  const words=["No", "One", "Two", "Three", "Four", "Five"];
  const balance = [[gain,"rose"],[loss,"fell"],[unchanged,"finished flat"]] as const;
  const breadth = new Intl.ListFormat("en-US").format(balance.filter(([n])=>n>0).map(([n,verb],i)=>{
    const subject = i>0 ? "" : n===1 ? " fund" : " funds";
    return words[n].toLowerCase()+subject+" "+verb;
  }));
  const number = Math.abs(n).toFixed(hourly ? 2 : 1)+"%";
  const action = n===0 ? "finished flat" : (n>0?"rose ":"fell ")+number;
  const title = tied ? (hourly ? "Funds before the open" : "Funds at the close") : first.symbol+" "+action;
  const fundName = (row: typeof first) => row.symbol === "TLT" ? "Long-term Treasury fund" : row.name+" fund";
  const other = sorted.at(-1)!;
  const comparison = loss>0 && gain>0 && other.values[period]!==sorted.at(-2)?.values[period]
    ? " The "+(other.symbol === "TLT" ? "long-term Treasury fund" : fundName(other))+" fell the most, down "+Math.abs(other.values[period]).toFixed(hourly ? 2 : 1)+"%." : "";
  const description = count===1 ? "Only one fund had a verified return over "+periodText+"." :
    fund || tied || gain===0 ? "Over "+periodText+", "+breadth+"." :
    words[gain]+" of "+words[count].toLowerCase()+" funds rose over "+periodText+"."+comparison;
  const focus = tied ? null : { symbol:first.symbol, name:fundName(first), action, change:n };
  return {title,description,focus};
}
