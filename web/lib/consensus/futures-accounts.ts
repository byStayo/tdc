import {STUDY_CONTRACTS,STUDY_ETFS,releaseRow,verifyOriginalReport,type StudyEtf} from "./cftc-release-clocks.ts";
import {originalInstant} from "./public-original-receipt.ts";

export const accountNames=["Dealers","Asset managers","Leveraged funds","Other reportables","Nonreportable"] as const;
export const termNames={
  SPY:["E-MINI S&P 500 - CHICAGO MERCANTILE EXCHANGE","($50 X S&P 500 INDEX)"],
  QQQ:["NASDAQ MINI - CHICAGO MERCANTILE EXCHANGE","(NASDAQ 100 STOCK INDEX X $20)"],
  IWM:["RUSSELL E-MINI - CHICAGO MERCANTILE EXCHANGE","(RUSSEL 2000 INDEX X $50)"],
  DIA:["DJIA x $5 - CHICAGO BOARD OF TRADE","($5 X DJIA INDEX)"],
  TLT:["UST BOND - CHICAGO BOARD OF TRADE","(CONTRACTS OF $100,000 FACE VALUE)"],
} as const;
// The PRE renamed all five markets together after February 1, 2022.
const historicalNames={
  SPY:"E-MINI S&P 500 STOCK INDEX - CHICAGO MERCANTILE EXCHANGE",
  QQQ:"NASDAQ-100 STOCK INDEX (MINI) - CHICAGO MERCANTILE EXCHANGE",
  IWM:"E-MINI RUSSELL 2000 INDEX - CHICAGO MERCANTILE EXCHANGE",
  DIA:"DOW JONES INDUSTRIAL AVG- x $5 - CHICAGO BOARD OF TRADE",
  TLT:"U.S. TREASURY BONDS - CHICAGO BOARD OF TRADE",
} as const;
const contractTitle=(fund:StudyEtf,date:string)=>date<="2022-02-01"?historicalNames[fund]:termNames[fund][0];
const keys=[
  "dealer_positions_long_all","dealer_positions_short_all","dealer_positions_spread_all",
  "asset_mgr_positions_long","asset_mgr_positions_short","asset_mgr_positions_spread",
  "lev_money_positions_long","lev_money_positions_short","lev_money_positions_spread",
  "other_rept_positions_long","other_rept_positions_short","other_rept_positions_spread",
  "nonrept_positions_long_all","nonrept_positions_short_all",
];
const reportDate=(when:string)=>new Date(when+"T12:00:00Z").toLocaleDateString("en-US",{
  month:"long",day:"numeric",year:"numeric",timeZone:"UTC",
});
function count(v:unknown) {
  if(typeof v!=="string"||!/^(?:0|[1-9]\d{0,9})$/.test(v))throw Error("Expected a whole CFTC position count");
  return Number(v);
}

export function futuresPanelURL(from:string,through:string){
  const source=new URL("https://publicreporting.cftc.gov/resource/gpe5-46if.json");
  const codes=Object.values(STUDY_CONTRACTS).map(c=>"'"+c+"'").join(",");
  source.searchParams.set("$select",["id","cftc_contract_market_code","report_date_as_yyyy_mm_dd",
    "market_and_exchange_names","contract_units","futonly_or_combined","open_interest_all",...keys,
    "tot_rept_positions_long_all","tot_rept_positions_short",":created_at",":updated_at"].join(","));
  source.searchParams.set("$where","cftc_contract_market_code in ("+codes+") AND report_date_as_yyyy_mm_dd between '"+
    from+"T00:00:00' and '"+through+"T00:00:00'");
  source.searchParams.set("$order","report_date_as_yyyy_mm_dd,cftc_contract_market_code");
  source.searchParams.set("$limit","1400");
  return source.href;
}

/** Spreads contribute to both sides. Each side, including the residual, must
 * reconstruct the same total. Nonreportables cannot identify any trader type. */
export function reconcileAccounts(total:number,values:number[]) {
  if (!Number.isSafeInteger(total)||total<=0||total>1e10||!Array.isArray(values)||values.length!==14||
      Array.from(values).some(v=>!Number.isSafeInteger(v)||v<0||v>total))
    throw Error("Invalid number of positions in CFTC report");
  const net:number[]=[];
  let longs=0,shorts=0;
  for(let i=0;i<14;i+=3) {
    const spread=i===12?0:values[i+2];
    longs+=values[i]+spread;
    shorts+=values[i+1]+spread;
    net.push(values[i]-values[i+1]);
  }
  if(longs!==total||shorts!==total||net.reduce((a,b)=>a+b,0)!==0)
    throw Error("Long and short positions do not reproduce open interest");
  return net;
}

export function accountRow(obj:unknown,receivedAt:string){
  const row=releaseRow(obj),raw=obj as Record<string,unknown>;
  const fund=STUDY_ETFS.find(f=>STUDY_CONTRACTS[f]===row.contract);
  if (!fund || !originalInstant(receivedAt) || row.updatedAt>receivedAt ||
      raw.market_and_exchange_names!==contractTitle(fund,row.date) || raw.contract_units!==termNames[fund][1])
    throw Error("Unverified CFTC market, unit or publication clock on "+row.date+" "+row.contract);
  const values=keys.map(k=>count(raw[k]));
  const total=count(raw.open_interest_all), net=reconcileAccounts(total,values);
  if(total!==row.interest || count(raw.tot_rept_positions_long_all)+values[12]!==total ||
      count(raw.tot_rept_positions_short)+values[13]!==total)
    throw Error("The CFTC reported and residual positions disagree");
  return {...row,fund,values,net};
}
export type AccountRow=ReturnType<typeof accountRow>;

export type FuturesWeek={
  date:string;createdAt:string;updatedAt:string;
  accounts:AccountRow[];
};
export function accountWeeks(raw:unknown,received:string):FuturesWeek[] {
  if(!Array.isArray(raw)||!raw.length||raw.length>=1400)throw Error("Missing or truncated CFTC source");
  const byDay=new Map<string,Map<StudyEtf,AccountRow>>();
  for(const item of raw){
    const row=accountRow(item,received);
    const week=byDay.get(row.date)??new Map<StudyEtf,AccountRow>();
    if(week.has(row.fund))throw Error("Duplicate weekly position");
    week.set(row.fund,row);
    byDay.set(row.date,week);
  }
  return [...byDay.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([date,week],i,all)=>{
    if(i) {
      const gap=(Date.parse(date)-Date.parse(all[i-1][0]))/86_400_000;
      if(gap<5||gap>9)throw Error("Missing or extra CFTC report week");
    }
    const accounts=STUDY_ETFS.map(f=>{
      const row=week.get(f);
      if(!row)throw Error("Incomplete weekly position panel");
      return row;
    });
    const latest=(key:"createdAt"|"updatedAt")=>accounts.map(a=>a[key]).sort().at(-1)!;
    return {date,accounts,createdAt:latest("createdAt"),updatedAt:latest("updatedAt")};
  });
}
function printed(n:string){
  if(!/^-?(?:0|[1-9]\d{0,2}(?:,\d{3})*)$/.test(n)||n==="-0")throw Error("Malformed count in original CFTC document");
  return Number(n.replaceAll(",",""));
}
export function extractPrinted(html:string,day:string,contract:string){
  if(typeof html!=="string"||!html.length||html.length>2_000_000)throw Error("Missing financial futures report");
  const blocks=html.split(/Traders in Financial Futures - Futures Only Positions as of /);
  const selected=blocks.filter(b=>b.includes("CFTC Code #"+contract));
  if(selected.length!==1||!selected[0].startsWith(reportDate(day)))throw Error("Missing or duplicated printed contract");
  const block=selected[0].replaceAll("\r\n","\n");
  const parts=block.split("CFTC Code #");
  const fund=STUDY_ETFS.find(f=>STUDY_CONTRACTS[f]===contract);
  if(!fund||parts.length!==2||parts[0].trim().split("\n").at(-1)?.trim().replace(/\s+/g," ")!==
      contractTitle(fund,day)+" "+termNames[fund][1])throw Error("Unexpected CFTC contract or units");
  const m=/^([0-9A-Z]{6}) +Open Interest is +([\d,]+) *\nPositions *\n([^\n]+)\n\s*Changes from: +([A-Za-z]+ \d{1,2}, \d{4}) +Total Change is: +(-?[\d,]+) *\n([^\n]+)\n/.exec(parts[1]);
  if(!m||m[1]!==contract)throw Error("Cannot read printed weekly positions");
  const total=printed(m[2]),values=m[3].trim().split(/\s+/).map(printed);
  const previous=m[4],totalChange=printed(m[5]),changes=m[6].trim().split(/\s+/).map(printed);
  const net=reconcileAccounts(total,values);
  if(changes.length!==14)throw Error("Missing changes in CFTC positions");
  reconcileAccounts(total-totalChange,values.map((v,i)=>v-changes[i]));
  return {fund,total,values,net,previous,totalChange,changes};
}

export function comparePrintedWeeks(now:ReturnType<typeof extractPrinted>,before:ReturnType<typeof extractPrinted>,day:string){
  if(now.fund!==before.fund||now.previous!==reportDate(day)||now.total-before.total!==now.totalChange ||
      now.values.some((v,i)=>v-before.values[i]!==now.changes[i]))throw Error("Reported weekly changes disagree with prior publication");
}

export function comparePrintedHistory(html:string,week:FuturesWeek){
  verifyOriginalReport(html,week.date,week.accounts);
  return week.accounts.map(row=>{
    const source=extractPrinted(html,week.date,row.contract);
    if(source.total!==row.interest||source.values.some((v,i)=>v!==row.values[i]))throw Error("Futures table and dated report differ");
    return source;
  });
}
