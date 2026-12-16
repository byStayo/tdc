import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { marketHistoryPreview } from "./market-history-preview.ts";
import { volatilityWindow } from "./market-history-volatility.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { sourceChunk, sourceResponse } from "./source-failure.ts";
import { exactTime, firstRateCloses, tenors, volatilityPairs, type Reading, type Tenor } from "./volatility-pairs.ts";

const storage=(root:string)=>join(root,".consensus","private-paired-indices-v1");
const link=(index:Tenor)=>"https://x01.frd-data.com/frd_sample_index_"+index+".zip";
const now=()=>new Date().toISOString();
const sha=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
type Receipt={received:string;index:Tenor} & (
  {feed:"FirstRate";document:{url:string;modified:string;zip:string}} |
  {feed:"Market History";document:Parameters<typeof volatilityWindow>[1]}
);
type Fetcher=(url:string,init?:RequestInit)=>Promise<Response>;

async function directory(root:string,write:boolean) {
  const dir=storage(root);
  if(write)await durableDirectory(dir,0o700);
  const stat=await lstat(dir).catch((e:NodeJS.ErrnoException)=>{
    if(!write&&e.code==="ENOENT")return null;
    throw e;
  });
  if(stat&&(!stat.isDirectory()||stat.mode&0o077))throw Error("Volatility evidence needs a private directory");
  return stat?dir:null;
}

function verify(packet:Receipt,asOf:string):Reading {
  const {index,feed,received}=packet;
  if(!tenors.includes(index)||!exactTime(received)||received>asOf)throw Error("Invalid index capture time or identity");
  if(packet.feed==="FirstRate"){
    const {url,modified,zip}=packet.document;
    const bytes=Buffer.from(zip,"base64");
    if(url!==link(index)||bytes.toString("base64")!==zip)throw Error("Unexpected FirstRate document");
    return {index,feed,rows:firstRateCloses(index,bytes,modified,received)};
  }
  if(packet.feed!=="Market History")throw Error("Unknown index data provider");
  const source=volatilityWindow(index,packet.document,received);
  return {index,feed,rows:source.dates.map((date,i)=>({date,close:source.closes[i]}))};
}

async function sample(index:Tenor,fetcher:Fetcher):Promise<Receipt> {
  const url=link(index);
  const res=await sourceResponse(fetcher,url,{credentials:"omit",redirect:"error",cache:"no-store",
    signal:AbortSignal.timeout(15_000)});
  const reader=res.body!.getReader();
  const chunks:Uint8Array[]=[];
  try {
    const size=Number(res.headers.get("content-length"));
    const modified=res.headers.get("last-modified")??"";
    const sent=res.headers.get("date")??"";
    if(res.status!==200||res.url!==url||res.redirected||res.headers.get("content-type")!=="application/x-zip-compressed"||
       !Number.isSafeInteger(size)||size<64||size>500_000||new Date(modified).toUTCString()!==modified||
       !Number.isFinite(Date.parse(sent))||new Date(sent).toUTCString()!==sent||Date.parse(modified)>Date.parse(sent)||
       Math.abs(Date.now()-Date.parse(sent))>120_000)throw Error("Unexpected FirstRate index delivery");
    let total=0;
    for(;;){
      const part=await sourceChunk(reader);
      if(part.done)break;
      total+=part.value.byteLength;
      if(total>size)throw Error("Index delivery exceeds stated length");
      chunks.push(part.value);
    }
    if(total!==size)throw Error("Incomplete ZIP");
    return {index,feed:"FirstRate",received:now(),
      document:{url,modified:new Date(modified).toISOString(),zip:Buffer.concat(chunks).toString("base64")}};
  }catch(error){await reader.cancel().catch(()=>{});throw error;}
  finally{reader.releaseLock();}
}

async function preview(index:Tenor,fetcher:Fetcher):Promise<Receipt> {
  const checked:Fetcher=async(url,init)=>{
    const response=await fetcher(url,init);
    if(response.status!==200||response.url!==url||response.redirected){
      await response.body?.cancel().catch(()=>{});
      throw Error("Expected original Market History delivery");
    }
    return response;
  };
  const parts=await Promise.allSettled([marketHistoryPreview("volatility/us/"+index,checked),
    marketHistoryPreview("bars/volatility/us/"+index+"/1d",checked)]);
  if(parts[0].status!=="fulfilled"||parts[1].status!=="fulfilled")throw Error("Missing Market History index data");
  const bars=parts[1].value,h=bars.headers;
  return {index,feed:"Market History",received:now(),document:{
    catalog:parts[0].value.text,bars:bars.text,rowCount:h.get("x-row-count"),through:h.get("x-data-through"),
    session:h.get("x-session"),format:h.get("x-format"),limit:h.get("x-preview-limit")}};
}

// Compare every version. A disagreement cannot disappear because a later
// packet happens to agree, or because an unchanged download was retried.
const filename=(p:Receipt)=>p.index+"-"+(p.feed==="FirstRate"?"fr":"mh")+"-"+sha(p)+".json";
const key=(p:Receipt)=>sha([p.index,p.feed,p.document]);
async function saved(dir:string|null,asOf:string) {
  if(!exactTime(asOf))throw Error("Invalid volatility review clock");
  const entries:Reading[]=[],seen=new Set<string>();
  if(!dir)return {entries,seen};
  for(const name of (await readdir(dir)).sort()){
    if(!name.endsWith(".json"))continue;
    const packet=await readResearchReceipt<Receipt>(join(dir,name));
    if(!packet||filename(packet)!==name||!exactTime(packet.received)||packet.received>now())
      throw Error("Invalid saved volatility delivery");
    if(packet.received>asOf)continue;
    entries.push(verify(packet,asOf));
    seen.add(key(packet));
  }
  return {entries,seen};
}

export async function readVolatilityPairs(root:string,asOf:string){
  const dir=await directory(root,false);
  const {entries}=await saved(dir,asOf);
  return entries.length?volatilityPairs(entries,asOf):null;
}

// The caller owns the existing publication lock. Never request the exchange
// website or a metered endpoint. Retain a good leg if its partner is late.
export async function collectVolatilityPairs(root:string,fetcher:Fetcher=fetch){
  const dir=(await directory(root,true))!;
  const {entries,seen}=await saved(dir,now());
  const failed:string[]=[];
  let added=0;
  const pending=tenors.flatMap(index=>[sample(index,fetcher),preview(index,fetcher)]);
  const results=await Promise.allSettled(pending);
  for(const [i,r] of results.entries()){
    const id=tenors[Math.floor(i/2)]+(i%2?" Market History":" FirstRate");
    if(r.status==="rejected"){failed.push(id);continue;}
    const packet=r.value;
    let reading:Reading;
    try{reading=verify(packet,now());}catch{failed.push(id);continue;}
    if(seen.has(key(packet)))continue;
    await durableJSON(join(dir,filename(packet)),packet,true);
    entries.push(reading);
    added++;
  }
  return {...volatilityPairs(entries,now()),added,failed};
}
