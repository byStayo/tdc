import {createHash} from "node:crypto";
import {join} from "node:path";
import {authenticatedFreeMarketHistoryResponse} from "./market-history-hourly-access.ts";
import {freeMarketHistoryBalance} from "./market-history-boundaries.ts";
import {barLimit,checkPreview,fifteenHome,freeAccountRoute,keepHeaders,originalFile,originalPath,
  reserve,type Preview} from "./fifteen-history.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import type {RangeFund} from "./regular-session-range.ts";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {sourceChunk} from "./source-failure.ts";

type Send=(url:string)=>Promise<Response>;
// Always verify an unmixed free balance before each bounded request.
// Never follow redirects, send a query key or advance a cursor.
export async function earlierPage(fund:RangeFund,key:string,send:Send,now=()=>new Date().toISOString()):Promise<Preview>{
  if(!freeAccountRoute(key))throw Error("Only the earlier bar pages need an allowance check");
  const url=originalPath(fund,key);
  const fee="https://getmarkethistory.com/query/v1/fee-rules?dataset=stocks%2Fus&scheme=regulatory_levy&at=2024-12-31";
  const status=await send(fee);
  let before:number;
  try{
    if(status.status!==200||status.redirected||status.url!==fee||(status.headers.get("x-bars-charged")??"0")!=="0")
      throw Error("Unconfirmed free balance");
    before=freeMarketHistoryBalance(status.headers);
    if(before<reserve+barLimit)throw Error("Retain the free balance for ordinary publication");
  }finally{await status.body?.cancel();}
  const response=await send(url);
  const received=freeMarketHistoryBalance(response.headers);
  if(response.status!==200||response.redirected||response.url!==url||received<reserve||
     before-received!==Number(response.headers.get("x-bars-charged"))){
    await response.body?.cancel();
    throw Error("The complete free delivery was not established");
  }
  const reader=response.body!.getReader();
  const parts:Uint8Array[]=[];
  let size=0;
  try{
    for(;;){
      const chunk=await sourceChunk(reader);
      if(chunk.done)break;
      size+=chunk.value.byteLength;
      if(size>500_000)throw Error("Unexpected history size");
      parts.push(chunk.value);
    }
  }catch(e){await reader.cancel().catch(()=>{});throw e;}
  finally{reader.releaseLock();}
  const text=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts));
  const headers=Object.fromEntries([...response.headers].filter(([k])=>keepHeaders.includes(k)));
  const doc={path:url,text,sha256:createHash("sha256").update(text).digest("hex"),
    headers,retrievedAt:now()};
  checkPreview(doc,fund,key);
  return doc;
}

export async function fetchEarlier(root:string,fund:RangeFund,key:string){
  const token=process.env.MARKET_HISTORY_KEY??
    (await readResearchReceipt<{apiKey:string}>(join(root,".consensus/private-market-history/credentials.json")))?.apiKey;
  if(!token)throw Error("Missing verified free account");
  const doc=await earlierPage(fund,key,url=>authenticatedFreeMarketHistoryResponse(url,token));
  await durableDirectory(join(root,fifteenHome,"sources"),0o700);
  await durableJSON(originalFile(root,fund,key),doc,true);
}
