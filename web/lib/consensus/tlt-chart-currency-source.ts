import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {closingChart,decodeFiveDay,readClosingChart,type ChartDocument} from "./morning-tape-source.ts";
import {regularSessionFromChart} from "./morning-tape-bars.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {readTltObservationIssuer} from "./tlt-observation-issuer.ts";
import {priorHourWindow} from "./prior-hours.ts";
import {chartCurrency,chartId,chartInputs,chartWindow,validateChartCurrency} from "./tlt-chart-currency.ts";
import {auctionId} from "./tlt-currency.ts";
import {verifiedEcbTime} from "./tlt-currency-source.ts";
import {newYorkDate} from "./time.ts";
import type {Snapshot} from "./types.ts";

type Issuer = Pick<NonNullable<Awaited<ReturnType<typeof readTltObservationIssuer>>>, "capturedAt"|"sha256"|"cash">;

// Scale each positive decimal to the same integer basis before comparing
// ratios. A move smaller than half a basis point is flat. At the boundary
// round away from zero. Only counts and the USD direction leave the reader.
function scaled(n:number){
  const value=String(n);
  if(!/^\d{1,6}(\.\d{1,20})?$/.test(value)||n<=0)throw Error("Unsupported precision");
  const [whole,fraction=""]=value.split(".");
  return BigInt(whole+fraction.padEnd(20,"0"));
}
function direction(a:bigint,b:bigint){
  const change=(b-a)*20_000n;
  return change>=a?1 as const:change<=-a?-1 as const:0 as const;
}

export function checkedChartMove(doc:ChartDocument,issuer:Issuer,s:Snapshot,verifiedAt:string){
  const {from,through,chartHash,rates}=chartWindow(s,verifiedAt,issuer);
  const chart=chartInputs(s)[0];
  if (!issuer.cash.length || issuer.cash[0].session>from ||
      issuer.cash.some(c=>c.session>from) || doc.sha256!==chartHash || doc.retrievedAt!==chart.source.retrievedAt)
    throw Error("Require a matched chart and no distribution after entry");
  const recent=closingChart(doc,"TLT",s.cutoff);
  const rows=decodeFiveDay(doc,"TLT",doc.retrievedAt,s.cutoff);
  const earlier=regularSessionFromChart(rows,newYorkDate(doc.retrievedAt),from);
  if(recent.session!==through)throw Error("Unexpected chart session");
  const a=scaled(earlier.full.close), b=scaled(recent.full.close);
  // USD per unit of currency. Divide each chart close by its own fix.
  const converted=rates.map(x=>direction(a*scaled(x.after),b*scaled(x.before)));
  return {dollarDirection:direction(a,b),advances:converted.filter(n=>n>0).length,declines:converted.filter(n=>n<0).length};
}

async function original(root:string,s:Snapshot) {
  const [anchor,...fx]=chartInputs(s);
  const w=priorHourWindow(s.cutoff);
  if(!w)throw Error("Not a pre-open reading");
  const selected=await readClosingChart(root,"TLT",s.cutoff);
  if(!selected||selected.sha256!==anchor.source.sha256||selected.retrievedAt!==anchor.source.retrievedAt)
    throw Error("Missing original five-day chart");
  const file=join(root,".consensus/private-sentisense/intraday-review","TLT-5D-"+selected.retrievedAt.slice(0,10)+".json");
  const doc=await readResearchReceipt<ChartDocument>(file);
  const issuer=await readTltObservationIssuer(root,w.session,s.cutoff);
  if(!doc||!issuer)throw Error("Verify the original chart and iShares distributions");
  const at=await verifiedEcbTime(root,fx,s.cutoff);
  return chartCurrency(s,checkedChartMove(doc,issuer,s,at),at,issuer);
}

export async function attachChartCurrency(root:string,s:Snapshot):Promise<Snapshot> {
  const next={...s};
  delete next.tltChartCurrency;
  if (next.tltCurrencyEffect!==undefined || next.signals.some(v=>v.id===auctionId) ||
      !next.signals.some(v=>v.id===chartId)) return next;
  try { next.tltChartCurrency=await original(root,next); }
  catch { console.error("TLT currency chart unavailable. Check both full sessions, the issuer cash date and seven ECB rates."); }
  return next;
}
export async function verifyChartCurrency(root:string,s:Snapshot) {
  validateChartCurrency(s);
  if(s.tltChartCurrency && !isDeepStrictEqual(s.tltChartCurrency,await original(root,s)))
    throw Error("TLT chart conversion differs from original evidence");
}
