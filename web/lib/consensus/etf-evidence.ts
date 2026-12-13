import {isDeepStrictEqual} from "node:util";
import {trailingExchangeSessions} from "./exchange-calendar.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {RANGE_FUNDS,rangeInstant,type RangeFund} from "./regular-session-range.ts";
import {newYorkDate} from "./time.ts";
import type {Signal,Snapshot} from "./types.ts";

export const EQUITY_FUNDS=["SPY","QQQ","IWM","DIA"] as const;
export type EquityFund=typeof EQUITY_FUNDS[number];
export const newsId=(fund:RangeFund)=>"etf-news-tone-"+fund.toLowerCase();
export const analystId=(fund:EquityFund)=>"etf-analyst-range-"+fund.toLowerCase();
export const etfEvidence=(s:Signal)=>s.id.startsWith("etf-news-tone-") || s.id.startsWith("etf-analyst-range-");
const scores=()=>({daily:null,weekly:null,monthly:null});
type Stamp={retrievedAt:string;sha256:string};
const shift=(d:string,n:number)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10);
const validDate=(d:string)=>typeof d==="string" && /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) && shift(d,0)===d;
const whole=(n:number,lo:number,hi:number)=>Number.isSafeInteger(n) && n>=lo && n<=hi;
const checked=(stamp:Stamp,cutoff:string)=>{
  if(!rangeInstant(stamp.retrievedAt) || !rangeInstant(cutoff) || stamp.retrievedAt>cutoff ||
    !/^[0-9a-f]{64}$/.test(stamp.sha256)) throw Error("Undated or unverified fund analysis");
};

export function newsWindow(cutoff:string) {
  const end=priorRegularDay(cutoff);
  const dates=trailingExchangeSessions(shift(end,-16),end).slice(-5);
  if(dates.length!==5 || dates[4]!==end) throw Error("Need five completed news dates");
  return dates;
}
export type NewsBreadth={stories:number;sites:number;dates:number;siteDays:number;tone:number};
export function newsSignal(fund:RangeFund, tally:NewsBreadth, stamp:Stamp, cutoff:string):Signal {
  checked(stamp,cutoff);
  const {stories,sites,dates,siteDays,tone}=tally;
  const window=newsWindow(cutoff),day=window[4];
  if(!RANGE_FUNDS.includes(fund) || priorRegularDay(stamp.retrievedAt)!==day ||
    !whole(stories,6,995) || !whole(sites,3,Math.min(29,stories)) || !whole(dates,3,5) ||
    !whole(siteDays,Math.max(sites,dates),Math.min(stories,sites*dates)) ||
    !Number.isFinite(tone) || Math.abs(tone)>100 || Math.round(tone*10)/10!==tone)
    throw Error("News sample is too small, late or inconsistent");
  const reading=tone>0 ? "+"+tone : String(tone);
  return {
    id:newsId(fund),family:"news",title:fund+" · News tone by publisher",shortLabel:"News tone",
    status:"available",instruments:[fund],directionalInstruments:[],scores:scores(),unit:"points",staleAfterDays:5,
    series:[{date:day,value:tone}],
    metrics:[{label:"Included articles",value:stories,unit:"articles",date:day},
      {label:"Publishing sites",value:sites,unit:"sites",date:day},
      {label:"Dates with coverage",value:dates,unit:"days",date:day},
      {label:"Site and date combinations",value:siteDays,unit:"site-days",date:day}],
    summary:fund+" news tone was "+reading+" on a scale of −100 to +100. The sample included "+stories+
      " articles from "+sites+" publishing sites on "+dates+" of the five trading dates ending "+day+".",
    methodology:"Use the fund’s own SentiSense tag on financial news articles. Assign positive, neutral and negative tags +1, 0 and −1. Average once per site and UTC date, then per site. Multiply the equal-site average by 100.",
    limitation:"An article can discuss several funds. Syndication and automated tagging can distort the sample. News tone describes coverage and carries no forecast weight.",
    source:{name:"SentiSense · Financial news",url:"https://sentisense.ai/docs/api/documents/",
      ...stamp,observedAt:day,releasedAt:null,frequency:"five trading dates",
      attribution:"The Daily Consensus analysis of SentiSense fund-specific news classifications.",
      usage:"Publisher-balanced aggregate only. Source articles, links and individual tags are excluded."},
  };
}

export type AnalystBounds={fund:EquityFund;composition:string;low:number;high:number;coveredTenth:number};
const median=(a:number[])=>[...a].sort((a,b)=>a-b)[1];
/** The unknown part of each portfolio can take either extreme. Do not assign
 * a relative direction when the fund and peers could swap rank within it. */
export function analystSignals(bounds:AnalystBounds[], computed:string, stamp:Stamp,cutoff:string):Signal[]{
  checked(stamp,cutoff);
  if (!rangeInstant(computed) || computed>stamp.retrievedAt || newYorkDate(computed)!==newYorkDate(stamp.retrievedAt) ||
      newYorkDate(computed)!==newYorkDate(cutoff) || bounds.length!==4 ||
      bounds.some((r,i)=>r.fund!==EQUITY_FUNDS[i] || !validDate(r.composition) ||
        r.composition>newYorkDate(computed) || r.composition<shift(newYorkDate(computed),-14) ||
        !whole(r.coveredTenth,5,10) || !whole(r.low,-100,r.high) || !whole(r.high,r.low,100) ||
        r.high-r.low<Math.max(0,200-20*(r.coveredTenth+1)) || r.high-r.low>202-20*r.coveredTenth))
    throw Error("Four current, compatible analyst ranges are required");
  return bounds.map((b,i)=>{
    const peers=bounds.filter((_,j)=>j!==i);
    const bottom=median(peers.map(p=>p.low)), top=median(peers.map(p=>p.high));
    const distance=b.low>top?b.low-top:b.high<bottom?b.high-bottom:0;
    const day=newYorkDate(computed);
    const label=distance>0?"above":distance<0?"below":"overlapping";
    return {
      id:analystId(b.fund),family:"analysts",title:b.fund+" · Analyst ratings across holdings",
      shortLabel:"Ratings across holdings",status:"available",instruments:[b.fund],directionalInstruments:[],
      scores:scores(),unit:"points",staleAfterDays:4,series:[{date:day,value:distance}],
      metrics:[
        {label:"Lowest possible balance",value:b.low,unit:"points",date:day},
        {label:"Highest possible balance",value:b.high,unit:"points",date:day},
        {label:"Peer median lower bound",value:bottom,unit:"points",date:day},
        {label:"Peer median upper bound",value:top,unit:"points",date:day},
        {label:"Minimum portfolio coverage",value:b.coveredTenth*10,unit:"%",date:b.composition},
      ],
      summary:b.fund+"’s ratings balance ranged from "+b.low+" to "+b.high+" points, "+label+
        " the peer range of "+bottom+" to "+top+". The ratings cover at least "+(b.coveredTenth*10)+
        "% of portfolio weight using holdings dated "+b.composition+".",
      methodology:"Calculate the fund weight rated buy minus the weight rated sell. Assign all uncovered weight first to sell and then to buy. Round outwards. Compare both bounds with the median bounds of the other three equity ETFs. Overlap counts as zero.",
      limitation:"Ratings concern individual holdings over a longer horizon. Holdings overlap across funds, composition dates can differ and ratings can predate the calculation. This comparison carries no forecast weight.",
      source:{name:"SentiSense · Fund holdings",url:"https://sentisense.ai/docs/api/etfs/",...stamp,
        observedAt:computed,releasedAt:null,frequency:"at calculation",
        attribution:"The Daily Consensus calculations from SentiSense holding-weighted analyst distributions.",
        usage:"Derived peer comparisons. Individual ratings, targets and holdings stay private."},
    };
  });
}

export function validateEtfEvidence(signals:Signal[],cutoff:string){
  const rows=signals.filter(etfEvidence);
  if(!rows.length) return;
  const index=new Map(rows.map(s=>[s.id,s]));
  if(index.size!==rows.length) throw Error("Repeated fund evidence");
  const stamp=(s:Signal)=>({retrievedAt:s.source.retrievedAt,sha256:s.source.sha256!});
  for(const fund of RANGE_FUNDS){
    const s=index.get(newsId(fund));
    if (!s) continue;
    const [stories,sites,dates,siteDays]=s.metrics.map(r=>r.value);
    if(!isDeepStrictEqual(newsSignal(fund,{stories,sites,dates,siteDays,tone:s.series[0]?.value},stamp(s),cutoff),s))
      throw Error("Fund news was altered");
    index.delete(s.id);
  }
  if(!index.size)return;
  if(index.size!==EQUITY_FUNDS.length)throw Error("Incomplete peer comparison");
  const bounds=EQUITY_FUNDS.map(fund=>{
    const row=index.get(analystId(fund));
    if(!row || row.metrics.length!==5) throw Error("Missing analyst peer or metric");
    const [low,high,,,coverage]=row.metrics;
    return {fund,composition:coverage.date,low:low.value,high:high.value,coveredTenth:coverage.value/10};
  });
  const first=index.get(analystId("SPY"))!;
  for (const s of analystSignals(bounds,first.source.observedAt!,stamp(first),cutoff)) {
    if(!isDeepStrictEqual(s,index.get(s.id))) throw Error("Fund analyst evidence was altered");
  }
}

export function replaceEtfEvidence(snapshot:Snapshot,rows:Signal[]){
  if(rows.some(s=>!etfEvidence(s))) throw Error("Unexpected fund analysis");
  validateEtfEvidence(rows,snapshot.cutoff);
  const signals=snapshot.signals.filter(s=>!etfEvidence(s));
  return {...snapshot,signals:[...signals,...rows],sourcesAttempted:snapshot.sourcesAttempted+rows.length};
}
