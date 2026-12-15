import {join} from "node:path";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {freeMarketHistoryBalance} from "./market-history-boundaries.ts";
import {authenticatedFreeMarketHistoryResponse} from "./market-history-hourly-access.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {sourceChunk,sourceResponse} from "./source-failure.ts";
import {iexClock,iexHash,iexRequest,parseIex,type IexPacket,type IexFund} from "./iex-hours.ts";
import {RANGE_FUNDS} from "./regular-session-range.ts";

const now=()=>new Date().toISOString();
const dir=(root:string,day:string)=>join(root,".consensus/private-market-history/iex-session-v1",day);
const location=(root:string,day:string,fund:IexFund)=>join(dir(root,day),fund+".json");
export const originalIex=(root:string,day:string,fund:IexFund)=>readResearchReceipt<IexPacket>(location(root,day,fund));

async function body(response:Response,max:number){
  const reader=response.body?.getReader();
  if(!reader) throw Error("Missing IEX body");
  const chunks:Uint8Array[]=[];let n=0;
  try{
    for(;;){
      const part=await sourceChunk(reader);
      if(part.done)break;
      n+=part.value.length;
      if(n>max)throw Error("IEX input too large");
      chunks.push(part.value);
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return new TextDecoder("utf8",{fatal:true}).decode(Buffer.concat(chunks));
}
export function eligibleVenue(meta:unknown,fund:IexFund,through:string,asOf:string) {
  const doc=meta as {dataset?:string;ticker?:string;bars?:{timeframes?:{timeframe:string;feed:string;venue:string;last:string;updated:string}[]}};
  const matches=doc?.bars?.timeframes?.filter(d=>d.timeframe==="1s"&&d.feed==="iex"&&d.venue==="IEX");
  if(doc?.dataset!=="stocks/us"||doc?.ticker!==fund||matches?.length!==1) return false;
  const {last,updated}=matches[0],clock=iexClock(through);
  const trade=Date.parse(last),released=Date.parse(updated);
  return trade>=clock.close-3600000 && trade<=released && released>=clock.close && released<=Date.parse(asOf);
}

export async function captureIex(root:string,day:string,options:{live:boolean;signal?:AbortSignal;fetcher?:typeof fetch}){
  const {live,signal,fetcher=fetch}=options,asOf=now();
  const request=iexRequest("SPY",day);
  if(live&&!request.history&&day!==priorRegularDay(asOf)) throw Error("Only the previous completed session is eligible");
  const rows=[];
  let key:string|undefined,remaining:number|undefined,charged=0;
  for(const fund of RANGE_FUNDS){
    signal?.throwIfAborted();
    const {source,through,limit}=iexRequest(fund,day);
    let doc=await originalIex(root,day,fund);
    if (!doc&&live){
      if(!request.history) {
        const response=await sourceResponse(fetcher,"https://getmarkethistory.com/api/v1/stocks/us/"+fund,
          {credentials:"omit",redirect:"error",signal:AbortSignal.any([AbortSignal.timeout(12000),...(signal?[signal]:[])])});
        if(!eligibleVenue(JSON.parse(await body(response,350000)),fund,through,now())){
          rows.push({fund,status:"waiting_catalogue" as const});continue;
        }
      }
      if(!key){
        key=process.env.MARKET_HISTORY_KEY||(await readResearchReceipt<{apiKey:string}>(
          join(root,".consensus/private-market-history/credentials.json")))?.apiKey;
        if(!key) return {day,status:"no_free_account" as const,charged,rows};
        const check=await authenticatedFreeMarketHistoryResponse(
          "https://getmarkethistory.com/query/v1/fee-rules?dataset=stocks%2Fus&scheme=regulatory_levy&at="+through,
          key,fetcher,signal);
        try{remaining=freeMarketHistoryBalance(check.headers);}finally{await check.body?.cancel();}
      }
      if(remaining===undefined||remaining<limit) return {day,status:"free_limit" as const,charged,rows};
      const response=await authenticatedFreeMarketHistoryResponse(source,key,fetcher,signal);
      const text=await body(response,request.history?1_500_000:100_000);
      const headers=Object.fromEntries(["x-hours","content-type","date","x-feed","x-session","x-row-count","x-data-through",
        "x-bars-charged","x-bars-remaining","x-bars-paid-remaining","x-cap-remaining","x-next-cursor","x-limit-clamped","link"]
        .filter(k=>response.headers.has(k)).map(k=>[k,response.headers.get(k)!]));
      doc={source,receivedAt:now(),status:response.status,headers,sha256:iexHash(text),text};
      // Preserve the first response even when review finds a gap. Never re-buy the same packet.
      await durableDirectory(dir(root,day),0o700);
      await durableJSON(location(root,day,fund),doc,true);
      remaining=freeMarketHistoryBalance(response.headers);
      charged+=Number(headers["x-bars-charged"]);
    }
    if(!doc){rows.push({fund,status:"absent" as const});continue;}
    const checked=parseIex(doc,fund,day,now());
    const missing=checked.sessions.reduce((n,x)=>n+x.missing,0),invalid=checked.sessions.reduce((n,x)=>n+x.invalid,0);
    const last=checked.sessions.filter(x=>x.value!==null).length;
    rows.push({fund,status:last===checked.sessions.length?"checked" as const:"gap" as const,
      dated:checked.sessions.length,missing,invalid,last});
  }
  return {day,status:rows.every(r=>r.status==="checked")?"checked" as const:"incomplete" as const,charged,rows};
}
