import { checkPreview, firstMinute, bellAt, iso, months, zones, historyOriginal, prefix, earlierMonths, actualKey,
  type Preview, type Zone } from "./fifteen-history.ts";
import { MARKET_HISTORY_ETF_IDS } from "./market-history-boundaries.ts";
import { newYorkTimestamp } from "./time.ts";
import { digest } from "./history.ts";
import type { RangeFund } from "./regular-session-range.ts";

const minute=60_000, day=1440*minute;
type Span={from:number;through:number;lost:boolean};
const kinds=["venue_break","this_ticker","market_wide"] as const;
const instant=(s:string)=>{
  const t=Date.parse(s);
  if(!Number.isSafeInteger(t)||t%minute || iso(t).replace(".000Z","Z")!==s)throw Error("Unknown minute");
  return t;
};

// Market History excludes the extended-hours weekend from both missing and present.
// Require its exact New York duration, including the spring clock change.
export function weekends(from:number,through:number) {
  const spans:{start:number;end:number}[]=[];
  const localEnd=(n:number)=>Date.parse(newYorkTimestamp(iso(n).slice(0,10).replaceAll("-","")+"T200000")!);
  for(let t=from;t<through;t+=day){
    if(new Date(t).getUTCDay()!==5)continue;
    const start=localEnd(t),end=localEnd(t+2*day);
    if(start<through)spans.push({start,end});
  }
  return spans;
}

export function coverageMap(doc:Preview,fund:RangeFund,key:string) {
  checkPreview(doc,fund,key);
  const d=JSON.parse(doc.text);
  const start=instant(d.start),end=instant(d.end)+minute;
  if(!(key.startsWith(prefix)?earlierMonths:months).includes(actualKey(key))||d.reliable!==true||d.witness!=="iex" || d.bars!==(end-start)/minute ||
    !Number.isInteger(d.present)||d.present<0||d.present>d.bars || !d.missing || d.breaks?.length!==0)
    throw Error("Missing independent minute check");
  const breaks=weekends(start,end);
  const minutesOff=breaks.reduce((sum,w)=>sum+(w.end-w.start)/minute,0);
  const taken:Record<string,number>={this_ticker:0,market_wide:0,venue_break:0};
  const spans:Span[]=[];
  let last=start, trades=0, flagged=0, total=0;
  for(const r of d.ranges){
    const from=instant(r.start),through=instant(r.end);
    if(from<last || from>=through || through>end || breaks.some(w=>from<w.end&&through>w.start) ||
      !kinds.includes(r.kind)||r.bars!==(through-from)/minute ||
      !Number.isInteger(r.traded)||r.traded<0||r.traded>r.bars ||
      (r.reason!==undefined&&r.reason!=="missing_data") || (r.traded && !r.reason))
      throw Error("Invalid consolidated coverage gap");
    const lost=r.reason==="missing_data";
    spans.push({from,through,lost});
    trades+=r.traded;
    if(lost)flagged+=r.bars;
    taken[r.kind]+=r.bars;
    total+=r.bars;
    last=through;
  }
  if(total+d.present+minutesOff!==d.bars || kinds.some(k=>taken[k]!==d.missing[k]) ||
    trades!==d.missing.traded || (d.missing.reasons?.missing_data??0)!==flagged ||
    Object.keys(d.missing.reasons).some(k=>k!=="missing_data"))throw Error("Minute totals differ");
  return {start,end,spans};
}

export function activeTime(map:ReturnType<typeof coverageMap>,session:string){
  const a=firstMinute(session), b=bellAt(session);
  if(a<map.start || b>map.end)throw Error("Missing premarket map");
  let active=330, first=a, last=b-minute;
  for(const {from,through,lost} of map.spans) {
    if(through<=a)continue;
    if(from>=b)break;
    if(lost)return null;
    active-=(Math.min(b,through)-Math.max(a,from))/minute;
    if(from<=first && through>first)first=through;
  }
  if(active<2)return null;
  for(let i=map.spans.length-1;i>=0;i--){
    const {from,through}=map.spans[i];
    if(through<=last)break;
    if(from<=last)last=from-minute;
  }
  if(first>=last || (last-first)/minute+1<active)throw Error("Impossible active interval");
  return {active,first:iso(first),last:iso(last)};
}

const dailyUTC={"UTC-09:00":540,"UTC+09:30":870,"UTC-08:00":480,"UTC+10:30":810};
export function extractEdges(doc:Preview,fund:RangeFund,zone:Zone,earlier=false){
  checkPreview(doc,fund,(earlier?prefix:"")+zone);
  const side=zone.startsWith("UTC-")?"open":"close";
  const rows=new Map<number,number>();
  let previous=0;
  for(const line of doc.text.trim().split(/\r?\n/)){
    const row=JSON.parse(line);
    const t=instant(row.timestamp);
    if(t<=previous || t%day!==dailyUTC[zone]*minute || row.symbol!==fund || row.symbol_id!==MARKET_HISTORY_ETF_IDS[fund] ||
      row.gap_fill_method!==0 || row.is_gap!==false || !Number.isSafeInteger(row.trade_count)||row.trade_count<1 ||
      !Number.isFinite(row[side])||row[side]<=0)
      throw Error("Non-trading or incorrect price edge");
    previous=t;
    rows.set(t,row[side]);
  }
  return rows;
}

export function compareEdges(first:Map<number,number>,second:Map<number,number>,zone:Zone){
  const start=Date.parse("2024-12-16")+dailyUTC[zone]*minute;
  const end=Date.parse("2024-12-30")+dailyUTC[zone]*minute;
  let matched=0;
  for(let t=start;t<=end;t+=day) {
    if(first.get(t)!==second.get(t))throw Error("The free premarket deliveries disagree");
    if(first.has(t))matched++;
  }
  if(matched<8)throw Error("Incomplete common premarket window");
  return matched;
}

export async function premarketDates(root:string, fund:RangeFund,sessions:string[],earlier=false,
  control?:Map<Zone,Map<number,number>>){
  const stamps:string[]=[];
  let vintage:string|undefined;
  const pages=new Map<Zone,Map<number,number>>();
  const coverage=new Map<string,ReturnType<typeof coverageMap>>();
  const keyset=earlier?earlierMonths:months;
  const matches:number[]=[];
  for(const value of [...zones,...keyset]){
    const key=(earlier?prefix:"")+value;
    const doc=await historyOriginal(root,fund,key);
    if(!doc || Date.parse(doc.retrievedAt)>Date.now())throw Error("No valid original for "+fund+" "+key);
    stamps.push(digest(doc));
    if(keyset.includes(value)){
      coverage.set(value,coverageMap(doc,fund,key));
    }else{
      const h=doc.headers["x-data-through"];
      if(!h||Date.parse(h)>Date.parse(doc.retrievedAt)||(vintage&&h!==vintage))throw Error("Different boundary vintages");
      vintage=h;
      const zone=value as Zone;
      const map=extractEdges(doc,fund,zone,earlier);
      if(earlier){
        const retained=control?.get(zone);
        if(!retained)throw Error("The same zone must be checked twice");
        matches.push(compareEdges(retained,map,zone));
      }
      pages.set(zone,map);
    }
  }
  const rows=sessions.map(session=>{
    const time=activeTime(coverage.get(session.slice(0,7))!,session);
    if(!time)return null;
    const start=firstMinute(session), bell=bellAt(session);
    const winter=new Date(bell).getUTCHours()===14;
    const first=pages.get(zones[winter?0:2])!.get(start);
    const last=pages.get(zones[winter?1:3])!.get(bell-day);
    if(!first || !last)throw Error("A boundary price is missing despite active trades on "+session);
    return {...time,value:Math.log(last/first)};
  });
  return {fund,stamps,rows,pages,matches};
}
