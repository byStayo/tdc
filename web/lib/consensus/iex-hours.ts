import {createHash} from "node:crypto";
import {extendedResearchSession,extendedResearchSessions} from "./extended-research-calendar.ts";
import {freeMarketHistoryBalance,type MarketHistoryETF} from "./market-history-boundaries.ts";
import {rangeInstant} from "./regular-session-range.ts";

export const IEX_HISTORY={from:"2024-01-03",through:"2024-12-09"} as const;
export const iexIds={SPY:8022,QQQ:6999,IWM:4639,DIA:2281,TLT:8421} as const;
export type IexFund=MarketHistoryETF;
export type IexPacket={source:string;receivedAt:string;status:number;headers:Record<string,string>;sha256:string;text:string};
export type IexHour={symbol:string;symbol_id:number;timestamp:string;open:number;high:number;low:number;close:number;
  is_gap:boolean;gap_fill_method:number;volume:number;trade_count:number;vwap:number};

export const iexHash=(data:string)=>createHash("sha256").update(data).digest("hex");
export function iexRequest(fund:IexFund,day:string){
  const history=day==="history";
  if(!Object.hasOwn(iexIds,fund)) throw Error("Unknown IEX fund");
  const {from,through}=history?IEX_HISTORY:{from:day,through:day};
  const dates=extendedResearchSessions(from,through);
  if(!dates.length||dates[0]!==from||dates.at(-1)!==through||(!history&&day<"2026-12-14"))
    throw Error("Use a reviewed, completed IEX session");
  const url=new URL("https://getmarkethistory.com/query/v1/bars/stocks/us/"+fund+"/1h");
  const limit=history?1700:100;
  url.search=new URLSearchParams({start:from,end:through,feed:"iex",adjust:"raw",tz:"exchange",
    limit:String(limit),format:"jsonl",hours:"regular"}).toString();
  return {source:url.href,dates,through,limit,history};
}
const hour=3_600_000;
export function iexClock(day:string){
  const clock=extendedResearchSession(day);
  if(!clock) throw Error("Missing session");
  const open=Date.parse(clock.openAt),close=Date.parse(clock.closeAt);
  const times=[];
  for(let t=open-hour/2;t<close;t+=hour) times.push(new Date(t).toISOString().replace(".000Z","Z"));
  return {day,open,close,times};
}

const shape="close,gap_fill_method,high,is_gap,low,open,symbol,symbol_id,timestamp,trade_count,volume,vwap";
export function genuine(b:IexHour) {
  return !b.is_gap&&b.gap_fill_method===0&&Number.isSafeInteger(b.volume)&&b.volume>0&&
    Number.isSafeInteger(b.trade_count)&&b.trade_count>0&&b.volume>=b.trade_count&&
    [b.open,b.close,b.low,b.high,b.vwap].every(n=>Number.isFinite(n)&&n>0&&n>=b.low&&n<=b.high);
}

export function parseIex(packet:IexPacket,fund:IexFund,day:string,asOf:string){
  const {source,dates,limit,through}=iexRequest(fund,day),h=packet.headers;
  const date=Date.parse(h.date),last=Date.parse(h["x-data-through"]),throughClock=iexClock(through);
  const body=packet.text.trim(),records=body?body.split("\n"):[];
  if(!rangeInstant(packet.receivedAt)||!rangeInstant(asOf)||packet.receivedAt>asOf||
      !Number.isFinite(date)||new Date(date).toUTCString()!==h.date||date> Date.parse(packet.receivedAt)||
      date<throughClock.close||!Number.isFinite(last)||last<throughClock.close-hour||last>date||
      packet.status!==200||packet.source!==source||iexHash(packet.text)!==packet.sha256||
      h["x-session"]!=="exchange America/New_York 00:00"||h["x-feed"]!=="iex"||h["x-hours"]!=="regular"||
      h["content-type"]!=="application/x-ndjson"||["link","x-next-cursor","x-limit-clamped"].some(k=>Object.hasOwn(h,k))||
      !records.length||records.length>limit||h["x-row-count"]!==String(records.length)||
      h["x-bars-charged"]!==String(100*Math.ceil(records.length/100)))
    throw Error("Invalid or incomplete IEX delivery");
  freeMarketHistoryBalance(new Headers(h));
  const clocks=dates.map(iexClock),expected=new Set(clocks.flatMap(x=>x.times));
  const hours=new Map<string,IexHour>();
  let prev="";
  for(const row of records){
    const b=JSON.parse(row) as IexHour;
    if(!b||Object.keys(b).sort().join()!==shape||b.symbol_id!==iexIds[fund]||b.symbol!==fund||
        typeof b.is_gap!=="boolean"||!expected.has(b.timestamp)||prev>=b.timestamp)
      throw Error("Incorrect IEX fund, timestamp or schema");
    prev=b.timestamp;
    hours.set(prev,b);
  }
  const sessions=clocks.map(({day:d,times})=>{
    const bars=times.map(t=>hours.get(t));
    const final=bars.at(-1);
    return {day:d,expected:times.length,missing:bars.filter(b=>!b).length,
      invalid:bars.filter(b=>b&&!genuine(b)).length,
      value:final&&genuine(final)?Math.log(final.close/final.vwap):null};
  });
  return {fund,receivedAt:packet.receivedAt,through,sessions,sha256:packet.sha256,units:Number(h["x-bars-charged"])};
}
