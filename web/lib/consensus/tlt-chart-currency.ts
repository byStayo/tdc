import { ETF_CASH_SOURCES } from "./corporate-adjustment.ts";
import { ECB_FIXES, FX_CURRENCIES } from "./ecb-fixes.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { HOUR_PREFIX, HOUR_SOURCE } from "./prior-hour-labels.ts";
import { latestOptionSession } from "./option-activity-clock.ts";
import { newYorkDate } from "./time.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { afterPublication, auctionId, fxIds } from "./tlt-currency.ts";
import type { Snapshot } from "./types.ts";

const method = "tlt-two-session-currency-directions-v1";
export const chartId = HOUR_PREFIX + "regular-TLT";
export const cashCheck = "tlt-chart-cash-review";
const validHash = (h:unknown):h is string => typeof h==="string" && /^[a-f0-9]{64}$/.test(h);
type Summary={dollarDirection:-1|0|1; advances:number; declines:number};
export type ChartCurrency = Summary & {
  method:typeof method; from:string; through:string;
  archiveHash:string; chartHash:string; issuerHash:string; issuerAt:string;
  verifiedAt:string; helped:number; hurt:number;
};

export function chartInputs(s:Snapshot){
  return [chartId,...fxIds].map(id=>{
    const matches=s.signals.filter(v=>v.id===id);
    if(matches.length!==1) throw Error("Require one TLT chart and seven dated exchange rates");
    return matches[0];
  });
}

// This comparison concerns the regular chart, never the auction. If the
// auction is present it always has precedence, including on a failed check.
export function chartWindow(s:Snapshot,verifiedAt:string,issuer:{sha256:string;capturedAt:string}){
  const target=exchangeSession(newYorkDate(s.cutoff));
  if (!target || !rangeInstant(s.cutoff) || Date.parse(s.cutoff)<Date.parse(target.openAt)-130*60_000 ||
      !rangeInstant(s.issuedAt) || s.issuedAt<s.cutoff || s.issuedAt>=target.openAt ||
      s.tltCurrencyEffect!==undefined || s.signals.some(v=>v.id===auctionId)) throw Error("Unavailable chart comparison window");
  const [chart,...fx]=chartInputs(s);
  const through=latestOptionSession(s.cutoff,Date.parse(s.cutoff));
  const w=exchangeSession(through)!;
  const from=latestOptionSession(w.openAt,Date.parse(w.openAt));
  const first=exchangeSession(from)!;
  if ([w,first].some(session=>Date.parse(session.closeAt)-Date.parse(session.openAt)!==390*60_000) ||
      chart.source.url!==HOUR_SOURCE || chart.family!=="technicals" || chart.instruments.join()!=="TLT" ||
      chart.metrics[0]?.date!==through || chart.source.observedAt?.slice(0,10)!==through ||
      Date.parse(chart.source.retrievedAt)<Date.parse(w.closeAt)+20*60_000 ||
      !rangeInstant(issuer.capturedAt) || issuer.capturedAt<=w.closeAt || issuer.capturedAt>s.cutoff ||
      !validHash(issuer.sha256) || !rangeInstant(verifiedAt) || verifiedAt>s.cutoff ||
      !afterPublication(through,verifiedAt) ||
      [chart,...fx].some(v=>!v.instruments.includes("TLT") || v.status!=="available" ||
        !rangeInstant(v.source.retrievedAt) || v.source.retrievedAt>s.cutoff || !validHash(v.source.sha256)))
    throw Error("Check two full TLT sessions, issuer and source clocks");
  const chartHash=chart.source.sha256!, archiveHash=fx[0].source.sha256!;
  if(new Set([chartHash,archiveHash,issuer.sha256]).size!==3) throw Error("Distinct originals required");
  const rates=fx.map((v,i)=>{
    const a=v.series.at(-2), b=v.series.at(-1);
    if (v.id!=="fx-"+FX_CURRENCIES[i] || v.family!=="fx" || v.unit!=="USD" ||
        v.source.url!==ECB_FIXES || v.source.sha256!==archiveHash || v.source.observedAt!==through ||
        v.source.retrievedAt!==fx[0].source.retrievedAt || !afterPublication(through,v.source.retrievedAt) ||
        !a || !b || a.date!==from || b.date!==through ||
        ![a.value,b.value].every(n=>Number.isFinite(n)&&n>0))
      throw Error("Unmatched chart conversion dates or currency units");
    return {before:a.value,after:b.value};
  });
  return {from,through,chartHash,archiveHash,rates};
}

export function chartCurrency(s:Snapshot,summary:Summary,verifiedAt:string,issuer:{sha256:string;capturedAt:string}):ChartCurrency{
  const {from,through,chartHash,archiveHash,rates}=chartWindow(s,verifiedAt,issuer);
  const {dollarDirection,advances,declines}=summary;
  const helped=rates.filter(r=>r.before>r.after).length, hurt=rates.filter(r=>r.before<r.after).length;
  const flat=rates.length-advances-declines;
  if (![-1,0,1].includes(dollarDirection) || Object.is(dollarDirection,-0) ||
      ![advances,declines,flat].every(n=>Number.isInteger(n)&&n>=0&&!Object.is(n,-0)) ||
      (dollarDirection>0 && advances<rates.length-hurt) || (dollarDirection<0 && declines<rates.length-helped) ||
      (dollarDirection===0 && (advances>helped || declines>hurt))) throw Error("Impossible conversion counts");
  return {method,from,through,chartHash,archiveHash,issuerHash:issuer.sha256,issuerAt:issuer.capturedAt,
    verifiedAt,dollarDirection,advances,declines,helped,hurt};
}

export function validateChartCurrency(s:Snapshot){
  const v=s.tltChartCurrency;
  if(v===undefined)return;
  if(!v)throw Error("Missing chart comparison");
  const correct=chartCurrency(s,v,v.verifiedAt,{sha256:v.issuerHash,capturedAt:v.issuerAt});
  if(Object.keys(correct).length!==Object.keys(v).length ||
      (Object.keys(correct) as (keyof ChartCurrency)[]).some(k=>v[k]!==correct[k]))
    throw Error("Altered TLT currency comparison");
}

export function issuerCitation(v:ChartCurrency) {
  return {id:cashCheck,title:"TLT distribution history",observed:v.through,url:ETF_CASH_SOURCES.TLT,
    attribution:"iShares · post-close check for cash distributions"};
}
