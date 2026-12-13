import { isDeepStrictEqual } from "node:util";
import { adjustETFPrices, type CashDistribution } from "./corporate-adjustment.ts";
import { exchangeSession, exchangeSessions, trailingExchangeSessions } from "./exchange-calendar.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { TLT_CLOSE_ID } from "./tlt-close-signal.ts";
import type { Signal } from "./types.ts";

export const TLT_AUCTION_TREND = "tlt-nasdaq-closing-auctions";
const source = "https://getmarkethistory.com/docs/auction-close/";
const labels = ["One-session close change","Five-session close change","Twenty-session close change","Twenty-session daily volatility"];
const rounded = (x:number) => Number(x.toFixed(1)) || 0;
type Bar = {session:string;open:number;close:number};
type Closing = {session:string;printedAt:string;price:number;shares:number;earlyClose:boolean};
const printClock = (session:string, at:string) => {
  const clock=exchangeSession(session);
  const t=Date.parse(at), end=Date.parse(clock?.closeAt??"");
  if (!clock || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(at) ||
       !(t>=end && t<end+15*60_000) || new Date(t).toISOString().slice(0,19)!==at.slice(0,19))
    throw Error("Missing or mistimed Nasdaq closing print");
  return new Date(t).toISOString();
};

// Only closes are compared. The official closing auction can follow the last
// regular bar. These data never supply a regular open or an outcome price.
export function tltAuctionChanges(
  regular: Bar[], splits: Bar[], closing: Closing[], cash: CashDistribution[], shortDays:string[],
) {
  const length=regular.length, last=length-1;
  if (![16,21].includes(length) || splits.length!==length || closing.length!==length)
    throw Error("Expected a complete 16 or 21 session TLT source window");
  const days=exchangeSessions(regular[0].session,regular[last].session);
  if(days.length!==length)throw Error("Missing TLT trading sessions");
  const early:string[]=[];
  const listed=days.map((session,i)=>{
    const clock=exchangeSession(session)!;
    const r=regular[i], s=splits[i], c=closing[i];
    const short=Date.parse(clock.closeAt)-Date.parse(clock.openAt)===210*60_000;
    if(short)early.push(session);
    if(r.session!==session || s.session!==session || c.session!==session || c.earlyClose!==short ||
       !Number.isSafeInteger(c.shares) || c.shares<100 ||
       ![r.open,r.close,c.price].every(v=>Number.isFinite(v) && v>0) ||
       r.open!==s.open || r.close!==s.close || Math.abs(r.close/c.price-1)*10000>15 ||
       Math.sign(r.close-r.open)!==Math.sign(c.price-r.open))
      throw Error("TLT close, share or session check failed on "+session);
    printClock(session,c.printedAt);
    return {...clock, open:r.open, close:c.price};
  });
  if(!isDeepStrictEqual(early,shortDays))throw Error("Missing confirmation of the short-session closing size");
  for(const [i,action] of cash.entries()) {
    const pos=days.indexOf(action.session);
    if(pos<0 || (i>0 && cash[i-1].session>=action.session) || !Number.isFinite(action.amount) || action.amount<=0 ||
       (pos>0 && Math.abs(listed[pos-1].close-regular[pos-1].close)>=action.amount/2))
      throw Error("TLT cash adjustment cannot be corroborated");
  }
  // The first close is already ex-dividend for a payment on the first date.
  const ex=cash.filter(a=>a.session>days[0]);
  const auction=adjustETFPrices(listed,ex,[]);
  const control=adjustETFPrices(listed.map((v,i)=>({...v,close:regular[i].close})),ex,[]);
  const changes=(length===21?[1,5,20]:[1,5]).map(lag=>{
    const move=auction[last].close/auction[last-lag].close-1;
    const check=control[last].close/control[last-lag].close-1;
    if(Math.sign(move)!==Math.sign(check) || Math.abs(move-check)*10_000>15)
      throw Error("Different TLT holding moves at "+lag+" sessions");
    return rounded(100*move);
  });
  if (length===21) {
    const sum=auction.slice(1).reduce((n,bar,i)=>n+Math.log(bar.close/auction[i].close)**2,0);
    changes.push(rounded(100*Math.sqrt(sum/20)));
  }
  return {observedAt:printClock(days[last],closing[last].printedAt),values:changes};
}

export function auctionTrendSignal(data:ReturnType<typeof tltAuctionChanges>,retrievedAt:string,sha256:string):Signal {
  const {observedAt,values}=data;
  const day=observedAt.slice(0,10), full=values.length===4;
  const start=new Date(Date.parse(day)-41*86400_000).toISOString().slice(0,10);
  if(!rangeInstant(observedAt) || !rangeInstant(retrievedAt) || observedAt!==printClock(day,observedAt) ||
      trailingExchangeSessions(start,day).length<(full?21:16) || retrievedAt<observedAt || !/^[a-f0-9]{64}$/.test(sha256) ||
      ![2,4].includes(values.length) || values.some(v=>!Number.isFinite(v) || v<=-100 || rounded(v)!==v) || (full && values[3]<0))
    throw Error("Invalid TLT auction observation");
  const show=(n:number)=>n>0?"+"+n.toFixed(1):n.toFixed(1);
  return {id:TLT_AUCTION_TREND,family:"technicals",title:"TLT · Nasdaq closing auctions", shortLabel:"TLT closing auctions",
    instruments:["TLT"],directionalInstruments:[],status:"available",unit:"%",staleAfterDays:5,
    scores:{daily:null,weekly:null,monthly:null},
    summary:`TLT’s dividend-adjusted change through ${day} was ${show(values[0])}% over one session${full?", ":" and "}${show(values[1])}% over five${full?" and "+show(values[2])+"% over twenty":""}.`,
    methodology:"Compare Nasdaq closing auction trades over "+(full?21:16)+" consecutive sessions. Check share adjustments and regular closes, then use each iShares distribution and its preceding close."+
      (full?" Daily volatility is the root mean square of 20 daily log changes.":" The 20-session change and volatility require 21 consecutive closing auctions."),
    limitation:"A closing auction can trade after the final regular minute. These returns describe past closes only. They cannot establish an opening price or settle a forecast.",
    metrics:values.map((value,i)=>({label:labels[i],value,unit:"%",date:day})),
    series:[{date:day,value:values[0]}],
    source:{name:"Market History and iShares",url:source,attribution:"Nasdaq closing trades via Market History and iShares TLT distributions. Calculations by The Daily Consensus.",
      usage:"Derived statistics only. The underlying trades and regular bars stay private.",frequency:"completed Nasdaq closing auctions",
      observedAt,retrievedAt,releasedAt:null,sha256}};
}

export function validateAuctionTrend(signals:Signal[], cutoff:string) {
  const rows=signals.filter(s=>s.id===TLT_AUCTION_TREND);
  if(!rows.length)return;
  const s=rows[0];
  if(rows.length!==1 || signals.some(r=>r.id===TLT_CLOSE_ID) || !rangeInstant(cutoff) || !rangeInstant(s.source?.observedAt) ||
      !rangeInstant(s.source?.retrievedAt) || s.source.retrievedAt>cutoff || typeof s.source.sha256!=="string" ||
      !isDeepStrictEqual(s,auctionTrendSignal({observedAt:s.source.observedAt,values:s.metrics.map(m=>m.value)},
        s.source.retrievedAt,s.source.sha256)))
    throw Error("Invalid TLT auction trend or source clock");
}

// One observation per scope. Keep a same-day reviewed regular close in
// preference to an auction. Never double count both versions of a close.
export function newestTltTrend(regular:Signal|null, auction:Signal|null) {
  if (!auction) return regular;
  return !regular || regular.series[0].date<auction.series[0].date ? auction : regular;
}
