import {ECB_FIXES,FX_CURRENCIES} from "./ecb-fixes.ts";
import {exchangeSession,trailingExchangeSessions} from "./exchange-calendar.ts";
import {isPriorExchangeSession} from "./option-activity-clock.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {localDate} from "./time.ts";
import type {Signal,Snapshot} from "./types.ts";

const method="tlt-unhedged-ecb-effect-v1";
export type CurrencyEffect={
  method:typeof method;from:string;through:string;verifiedAt:string;archiveHash:string;auctionHash:string;
  helped:number;hurt:number;medianPoints:number;
};
export const fxIds=FX_CURRENCIES.map(c=>"fx-"+c);
export const auctionId="tlt-nasdaq-closing-auctions";
const frankfurt=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Berlin",hourCycle:"h23",hour:"2-digit",minute:"2-digit"});
// Conservatively wait for the ECB's normal 16:00 publication time. The
// public value is dated by the fix, actual availability by the receipt.
export function afterPublication(through:string,received:string){
  const day=localDate(received,"Europe/Berlin");
  return day>through || (day===through && frankfurt.format(new Date(received))>="16:00");
}

export function fxInputSet(signals:Signal[]){
  const ids=[auctionId,...fxIds];
  return ids.map(id=>{
    const matches=signals.filter(s=>s.id===id);
    if(matches.length!==1)throw Error("Expected one TLT auction and all seven reference currencies");
    return matches[0];
  });
}
// Each reference rate is USD per unit of the other currency. Multiplying
// a USD return by the previous / latest fix gives the unhedged gross return.
export function currencyEffect(signals:Signal[],cutoff:string,verifiedAt:string):CurrencyEffect {
  const [auction,...rates]=fxInputSet(signals);
  const through=auction.series.at(-1)?.date,r=auction.metrics[0]?.value;
  if(!rangeInstant(verifiedAt) || !rangeInstant(cutoff) || verifiedAt>cutoff || !through ||
     !isPriorExchangeSession(through,cutoff) || auction.family!=="technicals" ||
     auction.source.observedAt?.slice(0,10)!==through || !Number.isFinite(r) || r<=-100 ||
     auction.metrics[0]?.label!=="One-session close change" || auction.series.at(-1)?.value!==r ||
     [auction,...rates].some(s=>!s.instruments.includes("TLT")||s.status!=="available"||
       !rangeInstant(s.source.retrievedAt)||s.source.retrievedAt>cutoff||!/^[a-f0-9]{64}$/.test(s.source.sha256??"")))
    throw Error("Expected an eligible prior TLT return and seven dated fixes");
  const start=new Date(Date.parse(through)-10*86400000).toISOString().slice(0,10);
  const from=trailingExchangeSessions(start,through).at(-2);
  if(!from || [from,through].some(d=>{
    const session=exchangeSession(d);
    return !session || Date.parse(session.closeAt)-Date.parse(session.openAt)!==390*60000;
  }))throw Error("Two consecutive full US sessions required");
  const archiveHash=rates[0].source.sha256!;
  const points=rates.map(s=>{
    const a=s.series.at(-2),b=s.series.at(-1);
    if(s.family!=="fx" || s.unit!=="USD" || s.source.url!==ECB_FIXES || s.source.sha256!==archiveHash ||
       s.source.observedAt!==through || s.source.retrievedAt!==rates[0].source.retrievedAt ||
       !afterPublication(through,s.source.retrievedAt) || !afterPublication(through,verifiedAt) ||
       !a || !b || a.date!==from || b.date!==through || !Number.isFinite(a.value) ||
       !Number.isFinite(b.value) || a.value<=0 || b.value<=0)throw Error("Currency dates or units do not match TLT");
    // The difference between the unhedged and USD returns, in percentage points.
    return (100+r)*(a.value/b.value-1);
  }).sort((a,b)=>a-b);
  if(points.some(p=>!Number.isFinite(p)))throw Error("Invalid currency conversion");
  return {method,from,through,verifiedAt,archiveHash,auctionHash:auction.source.sha256!,
    helped:points.filter(p=>p>0).length,hurt:points.filter(p=>p<0).length,medianPoints:Number(points[3].toFixed(3))||0};
}
export function validateCurrencyEffect(snapshot:Snapshot,at=snapshot.cutoff){
  const effect=snapshot.tltCurrencyEffect;
  if(effect===undefined)return;
  if(!effect)throw Error("Missing TLT currency evidence");
  const expected=currencyEffect(snapshot.signals,at,effect.verifiedAt);
  if(Object.keys(effect).length!==Object.keys(expected).length ||
     (Object.keys(expected) as (keyof CurrencyEffect)[]).some(k=>effect[k]!==expected[k]))
    throw Error("TLT currency effect changed");
}
