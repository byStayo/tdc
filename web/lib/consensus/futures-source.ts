import { isDeepStrictEqual } from "node:util";
import { reportFrequency } from "./cftc-cadence.ts";
import { positioningURL } from "./cftc-originals.ts";
import { originalReportUrl, releaseRow, verifyOriginalReport } from "./cftc-release-clocks.ts";
import { comparePrintedWeeks, extractPrinted, termNames } from "./futures-accounts.ts";
import { asBps, futuresSignals, validateFuturesAccounts, type FuturesPrint } from "./futures-evidence.ts";
import { replayPublicOriginal, retainPublicOriginal } from "./public-original-receipt.ts";
import { publicText, type Fetcher } from "./public-source.ts";
import type { Signal } from "./types.ts";

type Source=ReturnType<typeof futuresSignals>;
type Printed=FuturesPrint&{text:string};
const fields=[
  ["dealer_positions_long_all",0],["dealer_positions_short_all",1],
  ["asset_mgr_positions_long",3],["asset_mgr_positions_short",4],
  ["lev_money_positions_long",6],["lev_money_positions_short",7],
] as const;

function nativePanel(rows:unknown,source:Source) {
  if(!Array.isArray(rows)||rows.length<10||rows.length>300)throw Error("Invalid CFTC public delivery");
  return source.rows.map(({asset,leveraged,code,fund})=>{
    const market=rows.filter(x=>x?.cftc_contract_market_code===code)
      .map(raw=>({raw,row:releaseRow(raw)})).sort((a,b)=>a.row.date.localeCompare(b.row.date));
    const previous = market.at(-2)?.row, current = market.at(-1)?.row;
    if(!previous || !current || asset.source.frequency !== reportFrequency(previous.date,current.date,
        previous.createdAt,current.createdAt) || market.length!==asset.series.length||market.length!==leveraged.series.length||
        market.at(-1)?.row.createdAt!==asset.source.releasedAt||market.at(-1)?.row.updatedAt!==asset.source.vintageAt||
        market.at(-2)!.row.createdAt>=market.at(-1)!.row.createdAt)
      throw Error("Incomplete futures table, clocks or history");
    for(const [i,{row,raw}] of market.entries()){
      const left=raw.lev_money_positions_long,right=raw.lev_money_positions_short;
      if(row.contract!==code||row.updatedAt>source.receivedAt||(i&&market[i-1].row.date>=row.date)||
          raw.market_and_exchange_names!==termNames[fund][0]||raw.contract_units!==termNames[fund][1]||
          ![left,right].every(n=>typeof n==="string"&&/^(0|[1-9]\d{0,9})$/.test(n)&&Number(n)<=row.interest)||
          row.date!==asset.series[i].date||row.date!==leveraged.series[i].date||
          row.sharePercent!==asset.series[i].value||((Number(left)-Number(right))/row.interest)*100!==leveraged.series[i].value)
        throw Error("CFTC delivery and issued position series differ");
    }
    return market.slice(-2);
  });
}

async function originalPanel(root:string,source:Source){
  const text=await replayPublicOriginal(root,"cftc-managers",positioningURL(),source);
  return nativePanel(JSON.parse(text),source);
}

function checkedShares(source:Source,panel:ReturnType<typeof nativePanel>,earlier:Printed,later:Printed){
  const shares=(doc:Printed,i:number)=>{
    const {text,...receipt}=doc;
    verifyOriginalReport(text,doc.date,panel.map(m=>m[i].row));
    return source.rows.map(({code},j)=>{
      const printed=extractPrinted(text,doc.date,code);
      const {raw}=panel[j][i];
      if(raw.open_interest_all!==String(printed.total)||
          fields.some(([name,col])=>raw[name]!==String(printed.values[col])))
        throw Error("Published futures positions disagree with the public table");
      return {printed,share:{...receipt,netBps:printed.net.map(v=>asBps((v/printed.total)*100))}};
    });
  };
  const previous=shares(earlier,0),current=shares(later,1);
  return current.map(({printed,share},i)=>{
    comparePrintedWeeks(printed,previous[i].printed,earlier.date);
    return {previous:previous[i].share,current:share};
  });
}

/** This is the only path that requests the two official printed reports. */
export async function attachFuturesAccounts(root:string,signals:Signal[],fetcher:Fetcher){
  const source=futuresSignals(signals,new Date().toISOString(),false);
  const panel=await originalPanel(root,source);
  const docs:Printed[]=[];
  for(const date of [source.previous,source.current]){
    const url=originalReportUrl(date);
    const doc=await publicText(url,fetcher);
    await retainPublicOriginal(root,"cftc-print",url,doc);
    docs.push({date,...doc});
  }
  const comparison=checkedShares(source,panel,docs[0],docs[1]);
  return signals.map(s=>{
    const index=source.rows.findIndex(r=>r.asset===s);
    return index<0?s:{...s,futuresAccounts:comparison[index]};
  });
}

/** Preflight and release replay the issued table plus both timestamped
 * printed receipts. Neither code path can backfill or replace an original. */
export async function verifyFuturesAccounts(root:string,signals:Signal[],cutoff:string){
  validateFuturesAccounts(signals,cutoff);
  const anchor=signals.find(s=>s.futuresAccounts)?.futuresAccounts;
  if(!anchor)return;
  const source=futuresSignals(signals,cutoff);
  const panel=await originalPanel(root,source);
  const load=async({date,sha256,retrievedAt}:FuturesPrint):Promise<Printed>=>({
    date,sha256,retrievedAt,text:await replayPublicOriginal(root,"cftc-print",originalReportUrl(date),
      {receivedAt:retrievedAt,sourceHash:sha256}),
  });
  const matched=checkedShares(source,panel,await load(anchor.previous),await load(anchor.current));
  if(!isDeepStrictEqual(matched,source.rows.map(r=>r.asset.futuresAccounts)))
    throw Error("Published futures evidence differs from the retained originals");
}
