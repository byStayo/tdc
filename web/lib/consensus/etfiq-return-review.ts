import {isDeepStrictEqual} from "node:util";
import {adjustETFPrices, type CashDistribution} from "./corporate-adjustment.ts";
import {exchangeSession, exchangeSessions} from "./exchange-calendar.ts";
import type {ChartEvidence} from "./regular-chart-source.ts";
import {RANGE_FUNDS, type RangeFund} from "./regular-session-range.ts";

export type ReturnWindow = {fund:RangeFund; benchmark:number; long:number; inverse:number};
export type ReturnSeries = {from:string; through:string; rows:ReturnWindow[]};

// ETFIQ's 1M window is the last quote on or before the 30-day boundary.
// Choose both endpoints from the reviewed calendar, never from the smaller file.
export function monthDates(through:string){
  if(!exchangeSession(through))throw Error("Expected a completed trading date");
  const before=(n:number)=>new Date(Date.parse(through)-n*86400000).toISOString().slice(0,10);
  const from=exchangeSessions(before(40),before(30)).at(-1);
  if(!from)throw Error("Missing return comparison start");
  return exchangeSessions(from,through);
}

// If the month contains more than 20 changes, the second chart must end at
// the first full session at or before the 21st close. A holiday cannot move it.
export function earlierChart(dates:string[]) {
  if(dates.length<=21)return null;
  const day=dates.slice(0,21).reverse().find(d=>{
    const c=exchangeSession(d)!;
    return Date.parse(c.closeAt)-Date.parse(c.openAt)===390*60000;
  });
  if(!day)throw Error("No full session for the earlier chart");
  return day;
}

type PathInput=Pick<ChartEvidence,"raw"|"cash">;
export function monthlyPath(through:string,current:PathInput,earlier?:PathInput) {
  const dates=monthDates(through), from=dates[0], previous=earlierChart(dates);
  const bars=new Map<string,PathInput["raw"][number]>();
  const distributions=new Map<string,number>();
  function add(chart:PathInput,end:string){
    const rows=chart.raw, start=rows[0]?.session;
    if(rows.length!==21 || rows[20].session!==end ||
        !isDeepStrictEqual(rows.map(b=>b.session),exchangeSessions(start,end)))
      throw Error("Incomplete monthly chart");
    const events=new Map<string,number>();
    for(const {session,amount} of chart.cash){
      if(session<start||session>end)continue;
      if(!rows.some(b=>b.session===session)||events.has(session)||!(amount>0&&Number.isFinite(amount)))
        throw Error("Invalid monthly distribution");
      events.set(session,amount);
    }
    for(const v of rows){
      const d=v.session, amount=events.get(d)??0;
      if(bars.has(d)&&(!isDeepStrictEqual(bars.get(d),v)||distributions.get(d)!==amount))
        throw Error("Overlapping price or distribution changed");
      bars.set(d,v);
      distributions.set(d,amount);
    }
  }
  add(current,through);
  if(previous){
    if(!earlier)return null;
    add(earlier,previous);
  }else if(earlier)throw Error("Unexpected extra chart");
  const cash:CashDistribution[]=[];
  const raw=dates.map(session=>{
    const b=bars.get(session);
    if(!b)throw Error("Missing daily close");
    const amount=distributions.get(session)!;
    if(amount&&session>from)cash.push({session,amount});
    return {...exchangeSession(session)!,open:b.open,close:b.close};
  });
  return {cash,raw,adjusted:adjustETFPrices(raw,cash,[])};
}

type Path=NonNullable<ReturnType<typeof monthlyPath>>;
export function resetReturns(bars:readonly {close:number}[]) {
  if(bars.length<2||bars.some(b=>!Number.isFinite(b.close)||b.close<=0))
    throw Error("Invalid monthly prices");
  let long=1,inverse=1;
  for(let i=1;i<bars.length;i++){
    const move=bars[i].close/bars[i-1].close-1;
    if(Math.abs(move)>=0.5)throw Error("Daily reset would exhaust a portfolio");
    long*=1+2*move;
    inverse*=1-2*move;
  }
  return {benchmark:100*(bars.at(-1)!.close/bars[0].close-1),long:100*(long-1),inverse:100*(inverse-1)};
}

const keys=["benchmark","long","inverse"] as const;
export function validReturns(row:ReturnWindow) {
  return RANGE_FUNDS.includes(row?.fund)&&Object.keys(row).length===4&&
    keys.every(k=>Number.isFinite(row[k])&&row[k]>-100&&row[k]<1000);
}

export function comparePath(row:ReturnWindow,path:Path) {
  if(!validReturns(row))throw Error("Invalid ETFIQ comparison");
  const a=resetReturns(path.adjusted), unadjusted=resetReturns(path.raw);
  const delta=(r:typeof a)=>keys.map(k=>Number((Math.abs(r[k]-row[k])*100).toFixed(10)));
  const adjusted=delta(a), raw=delta(unadjusted);
  const match=(bp:number)=>bp<0.005;
  const bp=(errors:number[])=>errors.map(x=>Number(x.toFixed(2)));
  return {
    fund:row.fund, exDates:path.cash.map(c=>c.session), changes:path.raw.length-1,
    errorBp:bp(adjusted), withoutCashBp:bp(raw), matched:adjusted.map(match), all:adjusted.every(match),
    sameSign:keys.map(k=>Math.sign(a[k])===Math.sign(row[k])),
    sameRounded:Number(a.benchmark.toFixed(1))===Number(row.benchmark.toFixed(1)),
    cashChangesMatch:adjusted.some((v,i)=>match(v)!==match(raw[i])),
    cashNearer:path.cash.length?adjusted[0]<raw[0]:null,
  };
}
