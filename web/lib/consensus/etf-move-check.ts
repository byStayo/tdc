/** Option moves stay descriptive. These are recent data vintages, not a
 * time-stamped sequence of publicly issued forecasts or settled outcomes. */
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {adjustETFPrices,type CashDistribution} from "./corporate-adjustment.ts";
import {exchangeSession,trailingExchangeSessions} from "./exchange-calendar.ts";
import {OCC_VOLUME_SYMBOLS as funds} from "./occ-volume.ts";
import {OPTION_PROFILE_URL,profileId,type ProfileFund} from "./option-profile.ts";
import {CHART_PREFIX} from "./regular-chart-labels.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {rangeInstant} from "./regular-session-range.ts";
import type {Point,Signal} from "./types.ts";

export const MOVE_PREFIX="etf-implied-moves-";
export const isMove=(s:Signal)=>s.id.startsWith(MOVE_PREFIX);
export type Price={session:string;open:number;close:number};
export type OptionDay={date:string;atmIv:number;expectedMove1s1d:number;expectedMove1s5d:number;
  expectedMove1s20d:number;expectedMove1d:number};
const positive=(v:number)=>Number.isFinite(v)&&v>0&&v<100&&Number(v.toFixed(4))===v;
const start=(day:string)=>new Date(Date.parse(day)-110*86400000).toISOString().slice(0,10);
const method="etf-realized-vs-implied-v1";

export function moveCheck(rows:OptionDay[],bars:Price[],cash:CashDistribution[],day:string){
  const dates=trailingExchangeSessions(start(day),day).slice(-61);
  const options=rows.slice(-61);
  if(options.length!==61 || dates.length!==61 || dates[60]!==day || bars.length!==21 ||
     bars.some((v,i)=>v.session!==dates[i+40]))throw Error("Expected 61 option sessions and 21 matching closes");
  for(const [i,r] of options.entries()){
    const terms=[r.expectedMove1s1d,r.expectedMove1s5d,r.expectedMove1s20d];
    if(r.date!==dates[i] || !positive(r.atmIv) || !positive(r.expectedMove1d) ||
       r.expectedMove1d<=r.expectedMove1s1d ||
       terms.some((x,j)=>!positive(x)||Math.abs(x-r.atmIv*Math.sqrt([1,5,20][j]/252))>0.00005000001))
      throw Error("Expected moves and implied volatility do not reconcile on "+dates[i]);
  }
  const prices=bars.map(r=>({...exchangeSession(r.session)!,open:r.open,close:r.close}));
  const adjusted=adjustETFPrices(prices,cash.filter(c=>c.session>dates[40]&&c.session<=day),[]);
  const spot=options[60].atmIv;
  const below=options.slice(0,60).reduce((n,o)=>n+(o.atmIv<spot?1:o.atmIv===spot?0.5:0),0);
  const fifth=Math.min(5,1+Math.floor(below/12));
  // Settle an absolute close-to-close change against the previous session's
  // rounded, published range. Include equality even at float precision.
  const series=adjusted.slice(1).map((to,i)=>{
    const from=adjusted[i];
    const range=options[40+i];
    if(range.date!==from.session)throw Error("Expected move is not from the preceding session");
    const change=Math.abs(to.close/from.close-1);
    const over=(level:number)=>change-level>16*Number.EPSILON;
    return {date:to.session,value:over(range.expectedMove1d)?2:over(range.expectedMove1s1d)?1:0};
  });
  return {fifth,series};
}

export function moveSignal(fund:ProfileFund,profile:Signal,chart:Signal,series:Point[],fifth:number,
  checkedAt:string,cutoff:string):Signal{
  const day=priorRegularDay(cutoff);
  const dates=trailingExchangeSessions(start(day),day).slice(-20);
  if(!funds.includes(fund)||chart.id!==CHART_PREFIX+fund||profile.id!==profileId(fund)||
    !Array.isArray(series)||series.length!==20||dates.length!==20||
    series.some((r,i)=>r.date!==dates[i]||![0,1,2].includes(r.value))||
    !Number.isInteger(fifth)||fifth<1||fifth>5||!rangeInstant(checkedAt)||checkedAt>cutoff||
    [profile,chart].some(s=>s.status!=="available" || s.instruments.length!==1||s.instruments[0]!==fund||
      s.source.observedAt!==(s===profile?day:exchangeSession(day)!.closeAt) || !rangeInstant(s.source.retrievedAt) ||s.source.retrievedAt>checkedAt||
      !/^[a-f0-9]{64}$/.test(s.source.sha256??"")))
    throw Error("Invalid fund, interval or source for ETF realized moves");
  const beyond=series.filter(x=>x.value===2).length;
  const inner=series.filter(x=>x.value===0).length;
  const sha256=createHash("sha256").update(JSON.stringify([method,day,fund,chart.source.sha256,
    profile.source.sha256,checkedAt])).digest("hex");
  return {
    id:MOVE_PREFIX+fund,title:fund+" · Moves versus option ranges", shortLabel:fund+" option ranges",
    status:"available",family:"options",instruments:[fund],directionalInstruments:[],staleAfterDays:5,
    scores:{daily:null,weekly:null,monthly:null},unit:"band",series:series.map(({date,value})=>({date,value})),
    summary:fund+" finished inside the prior one-day option range in "+(20-beyond)+" of the last 20 sessions.",
    metrics:[
      {date:day,label:"30-day implied volatility rank",value:fifth,unit:"of 5"},
      {date:day,label:"Inside one standard deviation",value:inner,unit:"sessions"},
      {date:day,label:"Inside the wider range only",value:20-beyond-inner,unit:"sessions"},
      {date:day,label:"Outside the wider range",value:beyond,unit:"sessions"},
    ],
    methodology:"For each close, compare the absolute dividend-adjusted change with the previous session’s one-day estimates. Band 0 is within one standard deviation. Band 1 is farther out but within the provider’s 90% range. Band 2 is beyond that range. Rank the latest near-30-day at-the-money implied volatility against 60 earlier closes, counting ties by half.",
    limitation:"The provider can revise its history. These are reconstructed comparisons. The 90% label describes the provider’s model and does not promise future coverage or measure trading accuracy.",
    source:{name:"SentiSense · Market History · ETF issuers",url:OPTION_PROFILE_URL,observedAt:day,releasedAt:null,
      retrievedAt:checkedAt,sha256,frequency:"daily after the close",
      attribution:"The Daily Consensus calculation using SentiSense options, Market History regular closes and issuer distributions.",
      usage:"Only derived bands and counts. Original prices and options remain private."},
  };
}

export function validateMoves(signals:Signal[],cutoff:string){
  const moves=signals.filter(isMove);
  if(!moves.length)return;
  const byId=new Map(signals.map(s=>[s.id,s]));
  const required=funds.filter(f=>byId.has(CHART_PREFIX+f)&&byId.has(profileId(f)));
  if(moves.length!==required.length)throw Error("Incomplete set of ETF moves");
  for(const [i,fund] of required.entries()){
    const s=moves[i];
    const rebuilt=moveSignal(fund,byId.get(profileId(fund))!,byId.get(CHART_PREFIX+fund)!,s.series,
      s.metrics[0]?.value,s.source.retrievedAt,cutoff);
    if(!isDeepStrictEqual(rebuilt,s))throw Error("Unexpected realized move fields, count or score");
  }
}
