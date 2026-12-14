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

export const signedReturn = (n: number) => (n < 0 ? "−" : n > 0 ? "+" : "") + Math.abs(n).toFixed(1) + "%";
export const periods = [1,5,20] as const;
export function moveCaption(rows:ReturnType<typeof closingMoves>, selected:string, period:0|1|2) {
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
  const periodText = period===0?"the last trading day":"the last "+periods[period]+" trading days";
  const words=["No", "One", "Two", "Three", "Four", "Five"];
  const balance=[gain && words[gain]+" rose", loss && words[loss]+" fell", unchanged && words[unchanged]+" finished flat"].filter(Boolean);
  const breadth = count===1?"One fund had a verified return.":"Of the "+count+" funds, "+new Intl.ListFormat("en-US").format((balance as string[]).map(part=>part.toLowerCase()))+".";
  const number = Math.abs(n).toFixed(1)+"%";
  const title = tied ? "Funds at the close" : n===0 ? first.symbol+" finished flat" :
    first.symbol+(n>0?" rose ":" fell ")+number;
  const other = sorted.at(-1)!;
  const comparison = loss>0 && gain>0 && other.values[period]!==sorted.at(-2)?.values[period]
    ? " "+other.symbol+" fell the most, down "+Math.abs(other.values[period]).toFixed(1)+"%." : "";
  const periodLabel = period===0?"the last session":periods[period]+" trading days";
  const description = fund ? fund.name+" · "+periodText+". "+breadth :
    tied ? "The highest return was shared over "+periodLabel+". "+breadth :
    gain===0 ? "No fund gained over "+periodLabel+". "+breadth :
    count===1 ? "The only reported move over "+periodLabel+"." :
    words[gain]+" of "+words[count].toLowerCase()+" ETFs gained over "+periodLabel+"."+comparison;
  return {title,description};
}
