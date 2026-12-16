import {isDeepStrictEqual} from "node:util";
import {adjustETFPrices, type CashDistribution} from "./corporate-adjustment.ts";
import {exchangeSession, exchangeSessions} from "./exchange-calendar.ts";
import {fibonacci} from "./math.ts";
import {rangeInstant, RANGE_FUNDS, type RangeFund} from "./regular-session-range.ts";
import {nextPremarketOpen} from "./tlt-premarket-signal.ts";
import type {Signal} from "./types.ts";

import {CHART_PREFIX,HOUR_SIDES,RETRACEMENT_ZONES} from "./regular-chart-labels.ts";
export {CHART_PREFIX};
export type ChartBar={session:string;open:number;high:number;low:number;close:number;volume:number;trade_count:number};
type Hour=Pick<ChartBar,"open"|"high"|"low"|"close">;
const fields=["open","high","low","close"] as const;
const rounded=(x:number)=>Number(x.toFixed(1))||0;
function valid(b:Hour){
  return fields.every(k=>Number.isFinite(b[k])&&b[k]>0) &&
    b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close);
}

// The high and low in the prior 20 sessions determine the swing BEFORE the
// new session starts. The last day cannot move its own reference levels.
export function regularChartValues(raw:ChartBar[],split:ChartBar[],cash:CashDistribution[],firstHour:Hour){
  if(raw.length!==21||split.length!==21)throw Error("Expected 21 closes for a 20-session move");
  const through=raw[20], dates=exchangeSessions(raw[0].session,through.session);
  if(dates.length!==21)throw Error("Nonconsecutive chart dates");
  const sessions=raw.map((row,i)=>{
    const comp=split[i];
    if(row.session!==dates[i]||!valid(row)||row.volume<=0||!Number.isFinite(row.volume)||
      !Number.isSafeInteger(row.trade_count)||row.trade_count<=0||
      !(["session",...fields,"volume","trade_count"] as const).every(k=>row[k]===comp[k]))
      throw Error("Unverified daily price or split basis on "+dates[i]);
    return {...exchangeSession(row.session)!,open:row.open,close:row.close};
  });
  const last=sessions[20];
  if(Date.parse(last.closeAt)-Date.parse(last.openAt)!==390*60_000||!valid(firstHour)||
      firstHour.open!==through.open||firstHour.low<through.low||firstHour.high>through.high||
      firstHour.high<=firstHour.low)
    throw Error("Inconsistent first hour of the full regular session");
  if(cash.some((a,i)=>!dates.includes(a.session)||(i>0&&cash[i-1].session>=a.session)||
      !Number.isFinite(a.amount)||a.amount<=0))throw Error("Ambiguous chart distributions");
  // A payment on the first day is already reflected in every observation.
  const adjusted=adjustETFPrices(sessions,cash.filter(a=>a.session>dates[0]),[]);
  const prior=adjusted.slice(0,20).map((r,i)=>{
    const a=raw[i], factor=r.close/a.close;
    return {time:r.openAt,end:r.closeAt,volume:a.volume,open:r.open,close:r.close,
      low:Math.min(r.open,r.close,a.low*factor),high:Math.max(r.open,r.close,a.high*factor)};
  });
  const swing=fibonacci(prior,last.openAt);
  if(!swing||prior.length!==20||swing.start!==prior[0].time||
      prior.findLastIndex(x=>x.low===swing.low)===prior.findLastIndex(x=>x.high===swing.high))
    throw Error("No unambiguous prior swing");
  const up=swing.direction==="up";
  const levels=[up?swing.high:swing.low,...swing.levels.map(l=>l.value),up?swing.low:swing.high];
  const band=levels.filter(level=>up?last.close<=level:last.close>=level).length;
  const side=last.close>firstHour.high?1:last.close<firstHour.low?-1:0;
  const variance=adjusted.slice(1).reduce((a,r,i)=>a+Math.log(r.close/adjusted[i].close)**2,0)/20;
  return [rounded(100*(firstHour.high-firstHour.low)/firstHour.open),side,
    rounded(100*(last.close/adjusted[0].close-1)),rounded(100*Math.sqrt(variance)),up?1:-1,band];
}

const labels=["First hour’s range as a share of the open","Close versus first hour","20-session change",
  "Daily volatility over 20 sessions","Prior swing","Retracement band"];
const signed=(n:number)=>(n>0?"+":"")+n.toFixed(1)+"%";

export function regularChartExpiry(session: string) {
  return exchangeSession(nextPremarketOpen(session).slice(0,10))!.closeAt;
}

export function regularChartSignal(fund:RangeFund,session:string,values:number[],
  retrievedAt:string,sha256:string,cutoff:string):Signal{
  const [width,side,change,vol,direction,band]=values;
  const clock=exchangeSession(session);
  if(!clock||!RANGE_FUNDS.includes(fund)||Date.parse(clock.closeAt)-Date.parse(clock.openAt)!==390*60_000||
      !rangeInstant(retrievedAt)||!rangeInstant(cutoff)||retrievedAt<=clock.closeAt||retrievedAt>cutoff||
      !/^[a-f0-9]{64}$/.test(sha256)||values.length!==6||!values.every(v=>Number.isFinite(v)&&v===rounded(v))||
      width<0||![-1,0,1].includes(side)||change<=-100||vol<0||![-1,1].includes(direction)||
      !Number.isInteger(band)||band<0||band>7)throw Error("Invalid regular chart values or source");
  const expires=regularChartExpiry(session);
  if(cutoff>=expires)throw Error("Expired regular chart");
  const issuer=fund==="QQQ"?"Invesco":fund==="TLT"||fund==="IWM"?"iShares":"State Street";
  const units=["%","side","%","%","sign","band"];
  return {id:CHART_PREFIX+fund,title:fund+" · First hour and 20-session trend",shortLabel:fund+" first hour and trend",
    family:"technicals",instruments:[fund],directionalInstruments:[],status:"available",
    unit:"%",scores:{daily:null,weekly:null,monthly:null},
    summary:`On ${session}, ${fund} closed ${HOUR_SIDES[side+1].toLowerCase()} its first hour’s range. Its dividend-adjusted 20-session change was ${signed(change)}. The Fibonacci retracement of the prior ${direction===1?"upswing":"downswing"} was ${RETRACEMENT_ZONES[band].toLowerCase()}.`,
    methodology:"Compare the final regular trade with the 9:30–10:30 a.m. New York range. A close above is recorded as +1, inside as 0 and below as −1. Check daily bars on both share bases and adjust them for each issuer distribution. Volatility is the root mean square of 20 daily log changes.",
    limitation:"The swing runs between the prior 20 sessions’ last extremes, +1 for low to high and −1 for high to low. Bands 0 through 7 count the levels reached from its end at 0, 23.6, 38.2, 50, 61.8, 78.6 and 100%. Regular trades can differ from listing auctions. This calculation cannot settle a forecast.",
    series:[{date:session,value:width}],
    metrics:values.map((value,i)=>({label:labels[i],value,unit:units[i],date:session})),
    staleAfterDays:(Date.parse(expires)-Date.parse(clock.closeAt)-1)/86_400_000,
    source:{name:"Market History and "+issuer,url:"https://getmarkethistory.com/docs/bars/",
      attribution:"Consolidated US trading via Market History, "+issuer+" distributions and calculations by The Daily Consensus.",
      usage:"Only non-reconstructible indicators are shown. Underlying prices stay private.",
      observedAt:clock.closeAt,releasedAt:null,retrievedAt,frequency:"completed regular sessions",sha256}};
}

export function validateRegularCharts(signals:Signal[],cutoff:string){
  const seen=new Set<string>();
  for(const s of signals.filter(s=>s.id.startsWith(CHART_PREFIX))){
    if(seen.has(s.id)||!isDeepStrictEqual(s,regularChartSignal(s.id.slice(CHART_PREFIX.length) as RangeFund,
      s.source.observedAt?.slice(0,10)??"",s.metrics.map(m=>m.value),s.source.retrievedAt,s.source.sha256??"",cutoff)))
      throw Error("Changed regular chart");
    seen.add(s.id);
  }
}
