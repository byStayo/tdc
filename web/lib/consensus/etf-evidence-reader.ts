import {createHash} from "node:crypto";
import {publicDate} from "../public-normalization.ts";
import {EQUITY_FUNDS,type AnalystBounds,type EquityFund,type NewsBreadth} from "./etf-evidence.ts";
import {rangeInstant,RANGE_FUNDS,type RangeFund} from "./regular-session-range.ts";
import {newYorkDate} from "./time.ts";

export type EtfDocument={path:string;text:string;retrievedAt:string;sha256:string};
const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
export const evidenceHash=(v:unknown)=>sha(JSON.stringify(v));
export const identities={
  SPY:["kb/etf/3","SPDR","SPDR S&P 500 ETF Trust"],
  QQQ:["kb/etf/22","Invesco","Invesco QQQ Trust"],
  IWM:["kb/etf/17","iShares","iShares Russell 2000 ETF"],
  DIA:["kb/etf/4","SPDR","SPDR Dow Jones Industrial Average ETF Trust"],
  TLT:["kb/etf/21","iShares","iShares 20+ Year Treasury Bond ETF"],
} as const;
const date=(d:string)=>typeof d==="string" && /^\d{4}-\d\d-\d\d$/.test(d) && publicDate(d)===d;
const bare=(r:object,fields:string[])=>r && typeof r==="object" && Object.keys(r).sort().join("|")===[...fields].sort().join("|");
function verify(d:EtfDocument,route:string,cutoff:string) {
  if(!bare(d,["path","text","retrievedAt","sha256"]) || d.path!==route || !rangeInstant(cutoff) ||
    !rangeInstant(d.retrievedAt) || d.retrievedAt>cutoff || typeof d.text!=="string" || !d.text ||
    Buffer.byteLength(d.text)>2_000_000 || d.sha256!==sha(d.text) || /\bss_live_/i.test(d.text))
    throw Error("Unexpected fund document or timestamp");
  return JSON.parse(d.text);
}

export function fundDirectory(d:EtfDocument,cutoff:string) {
  const list=verify(d,"etfs",cutoff);
  if(!Array.isArray(list)) throw Error("Missing fund directory");
  for(const ticker of RANGE_FUNDS){
    const [id,issuer,name]=identities[ticker];
    const hits=list.filter(r=>r.ticker===ticker || r.kbEntityId===id);
    const f=hits[0];
    if (hits.length!==1 || f.ticker!==ticker || f.kbEntityId!==id || f.issuer!==issuer ||
        f.name!==name || f.assetClass!==(ticker==="TLT"?"Bond":"Equity"))
      throw Error("Unverified fund identifier for "+ticker);
  }
}

export function articlePath(t:RangeFund,day:string) {
  if(!date(day)||!RANGE_FUNDS.includes(t)) throw Error("Invalid fund or news day");
  return "documents/ticker/"+t+"/range?startDate="+day+"&endDate="+day+"&source=NEWS&limit=200";
}
export function analystPath(t:EquityFund) {
  if(!EQUITY_FUNDS.includes(t)) throw Error("Unexpected bond rating request");
  return "etfs/"+t+"/aggregates/analyst";
}

const domains=new Set([
  "247wallst.com","finance.yahoo.com","seekingalpha.com","kalkine.ca","kalkine.com.au","trefis.com",
  "marketbeat.com","fool.com","nasdaq.com","cnbc.com","bloomberg.com","marketwatch.com","benzinga.com",
  "investors.com","reuters.com","barrons.com","investopedia.com","etf.com","etftrends.com","wsj.com","ft.com",
  "businessinsider.com","fortune.com","morningstar.com","stockanalysis.com","forbes.com","tipranks.com",
  "investing.com","thestreet.com",
]);
type Article={id:string;url:string;published:number;source:string;sentiment:{
  ticker:string|null;name:string|null;entityType:string|null;entityId:string;sentiment:string;
}[]};
type Vote={id:string;address:string;day:string;site:string;score:number};

// Match a single ETF tag from the directory. The ticker field is commonly null
// for ETFs. Document-average tone can refer to a different company.
export function articleVotes(t:RangeFund,day:string,d:EtfDocument,cutoff:string){
  const o=verify(d,articlePath(t,day),cutoff);
  const articles:Article[]=o.documents;
  if(!bare(o,["searchTicker","totalCount","startDate","endDate","source","documents"]) || o.searchTicker!==t || o.source!=="NEWS" || o.startDate!==day || o.endDate!==day || day>=newYorkDate(d.retrievedAt) ||
    !Array.isArray(articles) || o.totalCount!==articles.length || articles.length>=200)
    throw Error("Incomplete or capped daily fund news");
  const votes:Vote[]=[];
  for(const a of articles){
    if(!bare(a,["id","url","published","source","sourceName","averageSentiment","reliability","sentiment"]) ||
      a.source!=="NEWS" || !/^[0-9a-f]{64}$/.test(a.id) || !Number.isSafeInteger(a.published) ||
      a.published<1 || a.published*1000>Date.parse(d.retrievedAt) || !Array.isArray(a.sentiment) ||
      !a.sentiment.every(s=>bare(s,["ticker","name","entityId","entityType","sentiment"])))
      throw Error("Invalid news record, time or source");
    if(new Date(a.published*1000).toISOString().slice(0,10)!==day) continue;
    const hits=a.sentiment.filter(s=>s.entityId===identities[t][0]);
    if(hits.length!==1) continue;
    const [{ticker,entityType,sentiment}]=hits;
    if((ticker!==null && ticker!==t) || (entityType!==null && entityType!=="ETF") ||
      !["POSITIVE","NEGATIVE","NEUTRAL"].includes(sentiment)) throw Error("Ambiguous fund news mapping");
    const url=URL.parse(a.url);
    if(!url || url.protocol!=="https:" || url.username || url.password || url.port) continue;
    const host=url.hostname.replace(/^www\./,""), path=url.pathname.replace(/^\/+|\/+$/g,"");
    if(!domains.has(host) || !path) continue;
    const site=host.startsWith("kalkine.") ? "kalkine" : host;
    const score=sentiment==="POSITIVE"?1:sentiment==="NEGATIVE"?-1:0;
    votes.push({id:a.id,address:sha(host+"/"+path),day,site,score});
  }
  return votes;
}
const average=(values:number[])=>values.reduce((a,b)=>a+b,0)/values.length;
export function newsBreadth(days:Vote[][]):NewsBreadth | null {
  return reviewNewsBreadth(days).breadth;
}

// Preserve only aggregate coverage in the preparation report. Keep the
// same eligibility test for the reader and for the published observation.
export function reviewNewsBreadth(days:Vote[][]) {
  if(days.length!==5) throw Error("Incomplete news window");
  const ids=new Map<string,Vote>(),addresses=new Map<string,Vote>(),dates=new Set<string>();
  const sites=new Map<string,Map<string,number[]>>();
  let stories=0,siteDays=0;
  for (const row of days.flat()) {
    const duplicate=ids.get(row.id)??addresses.get(row.address);
    if(duplicate){
      if (duplicate.address!==row.address || duplicate.score!==row.score || duplicate.day!==row.day)
        throw Error("Conflicting duplicate news item");
      ids.set(row.id,duplicate); continue;
    }
    ids.set(row.id,row);
    addresses.set(row.address,row);
    const group=sites.get(row.site)??new Map<string,number[]>();
    const scores=group.get(row.day)??[];
    if(!scores.length) siteDays++;
    scores.push(row.score); group.set(row.day,scores); sites.set(row.site,group);
    dates.add(row.day); stories++;
  }
  const counts={stories,sites:sites.size,dates:dates.size,latest:days[4].length>0};
  if(stories<6 || sites.size<3 || dates.size<3 || !counts.latest) return {counts,breadth:null};
  const mean=average([...sites.values()].map(d=>average([...d.values()].map(average))));
  const tone=Math.sign(mean)*Math.round(1000*Math.abs(mean))/10 || 0;
  return {counts,breadth:{stories,sites:sites.size,dates:dates.size,siteDays,tone}};
}

type Contributor={ticker:string;weightPct:number;upsidePercent:number;contributionPp:number;consensusLabel:string};
const buckets=["BUY","HOLD","SELL"];
const finite=(a:number,lo:number,hi:number)=>Number.isFinite(a) && a>=lo && a<=hi;
export function ratingsRange(fund:EquityFund,d:EtfDocument,cutoff:string):{bounds:AnalystBounds;computed:string} {
  const wrapper=verify(d,analystPath(fund),cutoff);
  const {ticker,asOfDate,computedAt,coverage,weightedConsensus,topContributors}=wrapper.data;
  const sent=Date.parse(d.retrievedAt), calculated=computedAt*1000;
  if(wrapper.isPreview!==false || wrapper.previewReason!==null || ticker!==fund || !date(asOfDate) ||
    !Number.isSafeInteger(computedAt) || calculated>sent || sent-calculated>86_400_000 ||
    newYorkDate(d.retrievedAt)!==newYorkDate(cutoff) || newYorkDate(new Date(calculated).toISOString())!==newYorkDate(cutoff))
    throw Error("Incomplete or outdated fund analyst comparison");
  const {holdingsCount:n,holdingsCovered:k,weightCovered:weight,partial,totalKnownHoldings}=coverage;
  if(![n,k].every(Number.isSafeInteger) || k<20 || k>n || !finite(weight,50,100) ||
    (partial!==null && partial!==false) || (totalKnownHoldings!==null && totalKnownHoldings!==n))
    throw Error("Insufficient or truncated holdings coverage");
  const {consensusLabel,distribution,totalAnalysts,upsidePercent}=weightedConsensus;
  const fractions=buckets.map(b=>Object.hasOwn(distribution,b)?distribution[b]:0);
  if(!Number.isSafeInteger(totalAnalysts) || totalAnalysts<k || !Number.isFinite(upsidePercent) ||
     Object.keys(distribution).some(key=>!buckets.includes(key)) ||
     !fractions.every(v=>finite(v,0,1)) || Math.abs(fractions.reduce((x,y)=>x+y,0)-1)>0.0002 ||
     !buckets.includes(consensusLabel) || distribution[consensusLabel]!==Math.max(...fractions))
    throw Error("Inconsistent holdings-weighted analyst balance");
  const leaders:Contributor[]=topContributors;
  if(!Array.isArray(leaders)||leaders.length!==10 || new Set(leaders.map(p=>p.ticker)).size!==10 ||
     leaders.some(p=>typeof p.ticker!=="string" || !p.ticker || !finite(p.weightPct,0.000001,weight) ||
       !buckets.includes(p.consensusLabel) || !Number.isFinite(p.upsidePercent) || !Number.isFinite(p.contributionPp) ||
       Math.abs(p.weightPct*p.upsidePercent/weight-p.contributionPp)>0.001) ||
     leaders.reduce((a,p)=>a+p.weightPct,0)>weight+0.01)
    throw Error("Fund analyst contribution arithmetic failed");
  const balance=weight*(fractions[0]-fractions[2]);
  // Coverage is reported to two decimals, distribution to four. Widen by
  // 0.02 points for input rounding before taking conservative integer bounds.
  const allowance=100-weight+0.02;
  const low=Math.max(-100,Math.floor(balance-allowance));
  // Math.ceil can yield -0. The original and the JSON draft must compare
  // identically when the upper bound falls between -1 and 0.
  const upper=Math.min(100,Math.ceil(balance+allowance));
  const high=upper===0?0:upper;
  return {bounds:{fund,composition:asOfDate,low,high,coveredTenth:Math.floor(weight/10)},
    computed:new Date(calculated).toISOString()};
}
