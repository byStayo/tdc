import {ECB_FIXES,FX_CURRENCIES} from "./ecb-fixes.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {latestOptionSession} from "./option-activity-clock.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {newYorkDate} from "./time.ts";
import {chartId} from "./tlt-chart-currency.ts";
import {afterPublication,auctionId,fxIds} from "./tlt-currency.ts";
import type {Snapshot} from "./types.ts";

export type FxTranslation = {
  method:"tlt-usd-conversion-factor-v1"; from:string; through:string; verifiedAt:string; archiveHash:string;
  stronger:number; weaker:number; medianPercent:number;
};

export function mayUseTranslation(s:Snapshot) {
  if(!rangeInstant(s.cutoff) || !rangeInstant(s.issuedAt) || s.issuedAt<s.cutoff)return false;
  const entry=exchangeSession(newYorkDate(s.cutoff));
  return !!entry && Date.parse(s.cutoff)>=Date.parse(entry.openAt)-130*60_000 && s.issuedAt<entry.openAt &&
    s.tltCurrencyEffect===undefined && s.tltChartCurrency===undefined &&
    !s.signals.some(signal=>signal.id===auctionId || signal.id===chartId);
}

export function translationInputs(s:Snapshot) {
  return fxIds.map(id=>{
    const matches=s.signals.filter(v=>v.id===id);
    if(matches.length!==1)throw Error("Missing or duplicate reference currency");
    return matches[0];
  });
}

// Holding one US dollar isolates the currency multiplier of a positive
// unhedged position. This neither needs nor estimates the fund's return.
export function translation(s:Snapshot,verifiedAt:string):FxTranslation {
  if(!mayUseTranslation(s) || !rangeInstant(verifiedAt))throw Error("Invalid currency-only comparison");
  const through=latestOptionSession(s.cutoff,Date.parse(s.cutoff));
  const recent=exchangeSession(through);
  const from=recent && latestOptionSession(recent.openAt,Date.parse(recent.openAt));
  if(!from || [recent,exchangeSession(from)].some(w=>!w||Date.parse(w.closeAt)-Date.parse(w.openAt)!==390*60000))
    throw Error("Two full US sessions are required");
  const inputs=translationInputs(s);
  const {sha256:archiveHash,retrievedAt}=inputs[0].source;
  if(!archiveHash || !/^[a-f0-9]{64}$/.test(archiveHash) || !rangeInstant(retrievedAt) ||
      verifiedAt>retrievedAt || retrievedAt>s.cutoff || !afterPublication(through,verifiedAt))
    throw Error("Late or unverifiable ECB delivery");
  const values=inputs.map((signal,i)=>{
    const {source,series,metrics}=signal;
    const a=series.at(-2), b=series.at(-1);
    if(signal.status!=="available" || signal.family!=="fx" || !signal.instruments.includes("TLT") ||
        signal.unit!=="USD" || source.url!==ECB_FIXES || source.observedAt!==through ||
        source.frequency!=="daily" || source.retrievedAt!==retrievedAt || source.sha256!==archiveHash ||
        !a || !b || a.date!==from || b.date!==through || !Number.isFinite(a.value) || !Number.isFinite(b.value) ||
        a.value<=0 || b.value<=0 || metrics.length!==2 || metrics[0].label!=="1 "+FX_CURRENCIES[i]+" in USD" ||
        metrics[0].value!==b.value || metrics[0].unit!=="USD" || metrics[0].date!==through ||
        metrics[1].label!=="Daily change" || metrics[1].unit!=="%" || metrics[1].date!==through ||
        metrics[1].value!==(b.value/a.value-1)*100)
      throw Error("Wrong reference rate, unit or quote convention");
    // The issue records dollars per foreign unit. Invert each rate before
    // measuring the percentage change in foreign units per dollar.
    return (a.value/b.value-1)*100;
  }).sort((a,b)=>a-b);
  if(values.length!==7 || !values.every(Number.isFinite))throw Error("Invalid exchange-rate multiplier");
  return {method:"tlt-usd-conversion-factor-v1",from,through,verifiedAt,archiveHash,
    stronger:values.filter(x=>x>0).length,weaker:values.filter(x=>x<0).length,
    medianPercent:Number(values[3].toFixed(4))||0};
}

export function validateTranslation(s:Snapshot) {
  const observed=s.tltFxTranslation;
  if(observed===undefined)return;
  if(!observed)throw Error("Missing currency translation");
  const expected=translation(s,observed.verifiedAt);
  const keys=Object.keys(expected) as (keyof FxTranslation)[];
  if(Object.keys(observed).length!==keys.length || keys.some(k=>expected[k]!==observed[k]))
    throw Error("Currency translation differs from dated rates");
}
