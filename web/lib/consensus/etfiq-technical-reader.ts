/** Verify the mixed files in memory. Retain only ETFIQ computations, never the vendor price path. */
import {isDeepStrictEqual} from "node:util";
import {EXCHANGE_CALENDAR,trailingExchangeSessions} from "./exchange-calendar.ts";
import {historicalResearchSessions} from "./research-session-calendar.ts";
import {technicalPage,validTechnical,type TechnicalRow} from "./etfiq-technicals.ts";
import type {RangeFund} from "./regular-session-range.ts";

import type {TrendFund} from "./etfiq-technical-panel.ts";
export type TrendReading<F extends TrendFund=RangeFund>={row:TechnicalRow<F>;rsi:number[]};
export const technicalRule="2026-11-19 v1";
const words=["Bearish","Neutral","Bullish"];
const names=["RSI 14","Stochastic 14,3,3","MACD 12,26,9","ADX 14","CCI 20","ROC 12","Bollinger %b 20,2"];
const averageTerms=[10,20,50,100,200];
const horizons=["short","intermediate","long"];
const spans=[20,50,200], offsets=[5,10,20];
const finite=(value:unknown):value is number=>typeof value==="number"&&Number.isFinite(value);
const positive=(value:unknown)=>finite(value)&&value>0;
const level=(value:unknown)=>finite(value)&&value>=0&&value<=100;
const trend=(n:number)=>words[1+Math.sign(n)];
const momentum=(line:number,signal:number)=>line>0&&line>signal?1:line<0&&line<signal?-1:0;
const band=(score:number)=>score>=.6?"Strongly bullish":score>=.2?"Bullish":score>=-.2?"Neutral":
  score>=-.6?"Bearish":"Strongly bearish";

function check(test:unknown,field:string):asserts test{
  if(!test)throw Error("Check ETFIQ technical "+field);
}

export function trendDates(day:string){
  const days=trailingExchangeSessions(EXCHANGE_CALENDAR.from,day);
  if(days.length<252&&days[0]==="2026-01-02")days.unshift(...historicalResearchSessions(2025));
  check(days.length>=252&&days.at(-1)===day,"calendar");
  return days.slice(-252);
}

function tally(votes:string[]){
  const [bearish,neutral,bullish]=words.map(x=>votes.filter(v=>v===x).length);
  const n=votes.length,score=(bullish-bearish)/n;
  return {bullish,neutral,bearish,n,net:+score.toFixed(4),band:band(score)};
}

export function readTechnicalFund<F extends TrendFund>(text:string,fund:F,day:string):TrendReading<F>{
  const doc=JSON.parse(text),d=doc?.tf?.daily,s=d?.series;
  check(doc?.ticker===fund&&doc.asOf===day&&doc.rules===technicalRule&&doc.adjusted===true&&doc.adjustedWhy===null&&
    doc.basis==="daily closes adjusted for distributions"&&isDeepStrictEqual(doc.badPrints,[])&&d?.unit==="day"&&
    d.asOf===day&&d.bars===doc.sessions&&Number.isSafeInteger(d.bars)&&d.bars>=252&&d.hl?.used===true&&
    d.hl.bars===120&&isDeepStrictEqual(s?.d,trendDates(day)),"identity, adjustment and dates");
  const closes:number[]=s.c, rsi:number[]=s.rsi;
  check(Array.isArray(closes)&&closes.length===252&&closes.every(positive)&&closes.at(-1)===doc.quoted&&
    Array.isArray(rsi)&&rsi.length===252&&rsi.every(n=>level(n)&&+n.toFixed(2)===n)&&
    [s.macd,s.signal,s.hist].every(xs=>Array.isArray(xs)&&xs.length===252&&xs.every(finite)),"daily observations");
  const last=closes.at(-1)!;
  const mean=(n:number,back=0)=>closes.slice(-n-back,back?-back:undefined).reduce((sum,p)=>sum+p,0)/n;
  // Close series and moving averages independently round to four decimals.
  const closeEnough=(value:number,actual:number)=>positive(value)&&Math.abs(value-actual)<=.00010001;
  check(d.ma?.length===10&&d.labels?.length===3&&d.osc?.length===7&&
    [d.ma,d.labels,d.osc].every(Array.isArray),"indicator count");
  const ma:string[]=[];
  for(const [i,item] of d.ma.entries()){
    const n=averageTerms[Math.floor(i/2)],kind=i%2?"EMA":"SMA";
    check(item?.kind===kind&&item.n===n&&item.name===kind+" "+n&&positive(item.value)&&
      (kind!=="SMA"||closeEnough(item.value,mean(n)))&&
      finite(item.pct)&&Math.abs(item.pct-(last/item.value-1)*100)<.006&&
      item.vote===trend(last-item.value),"moving average "+n);
    ma.push(item.vote);
  }
  const trends:number[]=[];
  for(const [i,horizon] of horizons.entries()){
    const t=d.labels[i],n=spans[i],back=offsets[i];
    const average=d.ma.find((item:{name:string})=>item.name==="SMA "+n);
    check(t.horizon===horizon&&t.n===n&&t.back===back&&t.note===null&&
      t.ma===average.value&&t.pct===average.pct&&closeEnough(t.maBack,mean(n,back)),"trend window");
    const direction=last>t.ma&&t.ma>t.maBack?1:last<t.ma&&t.ma<t.maBack?-1:0;
    check(t.label===trend(direction),"trend slope");
    trends.push(direction);
  }
  const [strength,stoch,m,adx,cci,roc,pct]=d.osc.map((item:{value:unknown})=>item.value);
  check(strength===rsi.at(-1)&&[stoch?.k,stoch?.d,adx?.adx,adx?.pdi,adx?.mdi].every(level)&&
    m?.macd===s.macd.at(-1)&&m.signal===s.signal.at(-1)&&m.hist===s.hist.at(-1)&&
    Math.abs(m.macd-m.signal-m.hist)<=.00015001&&[cci,roc,pct].every(finite)&&
    Math.abs(roc-(last/closes.at(-13)!-1)*100)<.006,"oscillator fields");
  const values=[strength>=55?1:strength<=45?-1:0,stoch.k-stoch.d,momentum(m.macd,m.signal),
    adx.adx<20?0:adx.pdi-adx.mdi,cci>100?1:cci< -100?-1:0,roc,pct-.5];
  const osc=values.map(trend);
  check(names.every((name,i)=>d.osc[i].name===name&&d.osc[i].vote===osc[i]),"oscillator classification");
  const all=tally([...ma,...osc]);
  check(isDeepStrictEqual(d.votes,{ma:tally(ma),osc:tally(osc),all}),"indicator count or band");
  const {bullish,neutral,bearish}=all;
  const [short,intermediate,long]=trends;
  const row={fund,bullish,neutral,bearish,rsi:strength,short,intermediate,long};
  check(validTechnical(row,fund),"counts");
  return {row,rsi};
}

export function validateTechnicalPage(text:string,row:TechnicalRow<TrendFund>,day:string){
  const doc=JSON.parse(text),url=technicalPage(row.fund);
  const date=new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeZone:"UTC"}).format(new Date(day));
  check(doc?.url===url&&doc.section==="funds"&&doc.publisher?.name==="ETFIQ"&&doc.publisher.url==="https://etfiq.com"&&
    doc.license==="https://etfiq.com/license/"&&doc.truncated===false&&doc.as_of===date&&
    doc.citation==="ETFIQ, "+row.fund+" technical analysis, data as of "+date+". "+url&&
    typeof doc.content==="string","fund page identity");
  const lines:string[]=doc.content.split("\n").map((l:string)=>l.trim()).filter(Boolean);
  const summary=lines.find(line=>/^\d+ Bullish, /.test(line));
  const expected=`${row.bullish} Bullish, ${row.neutral} Neutral, ${row.bearish} Bearish of 17 votes: `+
    band((row.bullish-row.bearish)/17);
  check(lines[0]==="ETFIQ / "+row.fund+" / Technical"&&lines[1]==="As of "+date+"."&&
    summary?.startsWith(expected+" "),"dated daily totals");
  for(const [i,word] of ["Short","Intermediate","Long"].entries()){
    const prefix=word+" term: close against the "+spans[i]+"-day average ";
    const value=[row.short,row.intermediate,row.long][i];
    check(lines.find(l=>l.startsWith(prefix))?.split(prefix)[1].split(" ")[0]===words[value+1],"page trend");
  }
}
