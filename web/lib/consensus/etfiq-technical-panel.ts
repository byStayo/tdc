/** ETFIQ's related price indicators describe one technical reading per ETF. */
import {exchangeSession} from "./exchange-calendar.ts";
import {adjacent} from "./daily-rule-window.ts";
import {isPriorExchangeSession} from "./option-activity-clock.ts";
import {RANGE_FUNDS,rangeInstant,type RangeFund} from "./regular-session-range.ts";
import type {Signal} from "./types.ts";

import type {InternationalFund} from "./international-identity.ts";
export type TrendFund=RangeFund|InternationalFund;
export type TechnicalRow<F extends TrendFund=RangeFund>={fund:F;bullish:number;neutral:number;bearish:number;rsi:number;
  short:number;intermediate:number;long:number};
type Stamp={sha256:string;retrievedAt:string};
const prefix="etfiq-technical-";
export const technicalPage=(fund:TrendFund)=>"https://etfiq.com/funds/"+fund.toLowerCase()+"/technical/";
export const hasTechnical=(s:Signal)=>s.id.startsWith(prefix);
export const trendMethod="https://etfiq.com/methodology/technical-analysis";
const label=(value:number)=>["bearish","neutral","bullish"][value+1];
const expected=["bearish","bullish","fund","intermediate","long","neutral","rsi","short"];

export function technicalExpiry(day:string){
  const next=adjacent(day,1);
  if(!next)throw Error("Cannot establish the next scheduled regular close");
  return next.closeAt;
}

export function validTechnical<F extends TrendFund>(row:TechnicalRow<F>,fund:F){
  return row?.fund===fund&&JSON.stringify(Object.keys(row).sort())===JSON.stringify(expected)&&
    [row.bullish,row.neutral,row.bearish].every(n=>Number.isSafeInteger(n)&&n>=0)&&
    row.bullish+row.neutral+row.bearish===17&&[row.short,row.intermediate,row.long].every(n=>[-1,0,1].includes(n))&&
    Number.isFinite(row.rsi)&&row.rsi>=0&&row.rsi<=100&&+row.rsi.toFixed(2)===row.rsi&&
    (row.rsi>=55?row.bullish:row.rsi<=45?row.bearish:row.neutral)>0;
}

export function etfiqTechnicals(rows:TechnicalRow[],day:string,stamp:Stamp,cutoff:string):Signal[]{
  const {retrievedAt,sha256}=stamp,clock=exchangeSession(day);
  if(!clock||!rangeInstant(retrievedAt)||!rangeInstant(cutoff)||retrievedAt>cutoff||retrievedAt<=clock.closeAt||
    !isPriorExchangeSession(day,retrievedAt)||!isPriorExchangeSession(day,cutoff)||cutoff>=technicalExpiry(day)||
    !/^[a-f0-9]{64}$/.test(sha256)||rows.length!==RANGE_FUNDS.length||
    !RANGE_FUNDS.every((fund,i)=>validTechnical(rows[i],fund)))throw Error("Check ETFIQ technical inputs and dates");
  const metric=(label:string,value:number,unit="indicators")=>({label,value,unit,date:day});
  const base=(url:string)=>({
    family:"technicals" as const,status:"available" as const,directionalInstruments:[],
    scores:{daily:null,weekly:null,monthly:null},staleAfterDays:5,source:{
      name:"ETFIQ · Technical analysis",url,observedAt:clock.closeAt,retrievedAt,releasedAt:null,sha256,
      frequency:"completed US trading sessions",attribution:"Source · ETFIQ (etfiq.com), data as of "+day+".",
      usage:"ETFIQ computed indicators used with attribution under https://etfiq.com/license/."},
    limitation:"These indicators share price history. Their balance describes the prior session and has no forecast weight.",
  });
  const funds=rows.map((r):Signal=>({
    ...base(technicalPage(r.fund)),id:prefix+r.fund,instruments:[r.fund],title:r.fund+" · Technical indicators",
    shortLabel:r.fund+" indicators",unit:"indicator balance",series:[{date:day,value:r.bullish-r.bearish}],
    metrics:[metric("Bullish",r.bullish),metric("Neutral",r.neutral),metric("Bearish",r.bearish),
      metric("Relative strength index · 14 sessions",r.rsi,"points"),metric("Short trend",r.short,"direction"),
      metric("Intermediate trend",r.intermediate,"direction"),metric("Long trend",r.long,"direction")],
    summary:`${r.fund} had ${r.bullish} bullish, ${r.neutral} neutral and ${r.bearish} bearish indicators at the ${day} close. `+
      `The short, intermediate and long trends were ${label(r.short)}, ${label(r.intermediate)} and ${label(r.long)}.`,
    methodology:"ETFIQ compares the adjusted close with ten moving averages and evaluates seven oscillators. "+
      "The balance subtracts bearish readings from bullish ones. The trend tests use the level and slope of the 20, 50 and 200-day averages.",
  }));
  const equity=rows.filter(r=>r.fund!=="TLT");
  const up=equity.filter(r=>r.bullish>r.bearish).length,down=equity.filter(r=>r.bearish>r.bullish).length;
  const market:Signal={...base("https://etfiq.com/technical-analysis/"),id:prefix+"MARKET",instruments:["MARKET"],
    title:"Technical breadth across four equity ETFs",shortLabel:"Equity ETF breadth",unit:"net funds",
    series:[{date:day,value:up-down}],
    metrics:[metric("Positive balance",up,"funds"),metric("Even balance",4-up-down,"funds"),metric("Negative balance",down,"funds")],
    summary:`At the ${day} close, bullish indicators outnumbered bearish ones in ${up} of four equity ETFs. `+
      `Bearish indicators led in ${down}.`+(up+down<4?` ${4-up-down} had an even balance.`:""),
    methodology:"For SPY, QQQ, IWM and DIA, count bullish and bearish readings among ETFIQ’s 17 daily indicators. "+
      "Subtract the number of funds with a negative balance from those with a positive balance. TLT is tracked separately."};
  return [...funds,market];
}

// The publisher supplies strict object equality. The client receives its
// verified, serialized signals and repeats the same calculation for display.
export function checkTechnicalSignals(signals:Signal[],cutoff:string,issuedAt:string,
  same:(a:Signal,b:Signal|undefined)=>boolean=(a,b)=>JSON.stringify(a)===JSON.stringify(b)){
  const selected=signals.filter(hasTechnical);
  if(!selected.length)return;
  const byId=new Map(selected.map(s=>[s.id,s]));
  const rows=RANGE_FUNDS.map(fund=>{
    const data=byId.get(prefix+fund);
    if(!data)throw Error("Missing ETFIQ technical peer");
    const [bullish,neutral,bearish,rsi,short,intermediate,long]=data.metrics.map(m=>m.value);
    return {fund,bullish,neutral,bearish,rsi,short,intermediate,long};
  });
  const {sha256,retrievedAt}=selected[0].source,day=selected[0].series[0]?.date;
  const expected=etfiqTechnicals(rows,day,{sha256:sha256??"",retrievedAt},cutoff);
  if(!rangeInstant(issuedAt)||issuedAt<cutoff||issuedAt>=technicalExpiry(day)||selected.length!==expected.length||
    !expected.every(s=>same(s,byId.get(s.id))))throw Error("Changed ETFIQ technical evidence");
}
