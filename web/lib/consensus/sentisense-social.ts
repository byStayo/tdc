import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { acquirePublicationLock, finishPublicationLock } from "../publication-lock.ts";
import { durableJSON } from "../publication-storage.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";

// A source check only. No mention count establishes distinct contributors.
// No polarity, account identifiers, news, text, URLs or individual data retained.
const funds = ["SPY","QQQ","IWM","DIA","TLT"] as const;
const channels = ["X","Reddit","YouTube","Instagram","Substack","Stocktwits"] as const;
const states = ["checked","no_activity","no_social_pair","unavailable","invalid","access","rate_limit","skipped","timeout"] as const;
type Fund = typeof funds[number];
type State = typeof states[number];
type Channel = typeof channels[number];
type Row = {fund:Fund; status:State; sources:Channel[]};
type Options = {fetcher?:typeof fetch; clock?:()=>string; pause?:()=>Promise<void>};
const version="sentisense-source-coverage-v1";
const current="sentisense-social-current.json",attempt="sentisense-social-check.json";
const time=()=>new Date().toISOString();
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const iso=(s:string)=>typeof s==="string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s;
const midnight=(date:string)=>Date.parse(newYorkTimestamp(date.replaceAll("-","")+"T000000")!);
const invalid=()=>{throw new Error("invalid");};

export function coverageWindow(cutoff:string){
  if (!iso(cutoff)) throw Error("Expected an ISO coverage cutoff");
  const today=newYorkDate(cutoff);
  const end=midnight(today)-1;
  const day=newYorkDate(new Date(end).toISOString());
  const tomorrow=new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
  return {day,start:midnight(day),end,
    expiresAt:new Date(Math.min(end+1+86400000,midnight(tomorrow))).toISOString()};
}

type Point = {timestamp:number; metricType:string; value:number};
type Breakdown = {metricType:string; timestamp:number; dimension:string;
  distribution:Record<string,number>; valueType:string};
function checkedSources(v:Breakdown, kind:"sentiment"|"mentions", started:number, received:number){
  const share=kind==="mentions";
  if(!v || v.metricType!==kind || v.dimension!=="source" || v.valueType!==(share?"SHARE_PERCENT":"MEAN") ||
    !Number.isSafeInteger(v.timestamp) || v.timestamp<started-300000 || v.timestamp>received+5000 ||
    !v.distribution || typeof v.distribution!=="object" || Array.isArray(v.distribution)) return invalid();
  const entries=Object.entries(v.distribution);
  if(entries.length>64 || entries.some(([,n])=>!Number.isFinite(n) || (share ? n<0 || n>100 : Math.abs(n)>1))) return invalid();
  if(share && entries.length && Math.abs(entries.reduce((n,[,x])=>n+x,0)-100)>1) return invalid();
  return channels.filter(ch=>Object.hasOwn(v.distribution,ch) && (!share || v.distribution[ch]>0));
}

/** Three bounded reads per fund. Start and end are actual local midnights.
 * The time of computation in a distribution is not the data's observation day. */
export async function requestSourceCoverage(key:string,{fetcher=fetch,clock=time,pause=async()=>{await wait(6500);}}:Options={}){
  if(!/^ss_live_[a-zA-Z0-9_-]+$/.test(key)) throw Error("SentiSense access unavailable");
  const cutoff=clock(), window=coverageWindow(cutoff), deadline=AbortSignal.timeout(145000);
  const rows:Row[]=[];
  let stop=false, attempts=0;
  async function request(fund:Fund,endpoint:"metric/mentions"|"distribution/mentions"|"distribution/sentiment"){
    if(attempts) await pause();
    if(deadline.aborted) throw Error("timeout");
    const url=new URL("https://app.sentisense.ai/api/v2/metrics/entity/"+fund+"/"+endpoint);
    if(endpoint.startsWith("distribution")) url.searchParams.set("dimension","source");
    url.searchParams.set("startTime",String(window.start));
    url.searchParams.set("endTime",String(window.end));
    const signal=AbortSignal.any([deadline,AbortSignal.timeout(15000)]);
    attempts++;
    const response=await fetcher(url,{signal,headers:{"X-SentiSense-API-Key":key,Accept:"application/json"},
      redirect:"error",credentials:"omit",cache:"no-store"}).catch(()=>{throw Error(signal.aborted?"timeout":"unavailable");});
    const http=response.status;
    if(http!==200 || response.redirected || response.url && response.url!==url.href ||
        response.headers.get("content-type")?.split(";")[0].trim()!=="application/json" || !response.body){
      await response.body?.cancel().catch(()=>undefined);
      throw Error(http===403||http===401?"access":http===429?"rate_limit":"unavailable");
    }
    const reader=response.body.getReader(), parts:Uint8Array[]=[];
    let total=0;
    try{
      for(;;){
        const part=await reader.read();
        if(part.done) break;
        total+=part.value.length;
        if(total>64000 || signal.aborted) return invalid();
        parts.push(part.value);
      }
      if(signal.aborted) throw Error("timeout");
      return JSON.parse(new TextDecoder("utf8",{fatal:true}).decode(Buffer.concat(parts))) as unknown;
    }finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
  }
  for(const fund of funds){
    if(stop || deadline.aborted){rows.push({fund,status:"skipped",sources:[]});continue;}
    try{
      const daily=await request(fund,"metric/mentions") as Point[];
      if(Array.isArray(daily) && daily.length===0){
        rows.push({fund,status:"no_activity",sources:[]});
        continue;
      }
      if(!Array.isArray(daily) || daily.length!==1 || daily[0]?.metricType!=="MENTIONS" ||
          daily[0].timestamp!==window.start || !Number.isSafeInteger(daily[0].value) || daily[0].value<0) invalid();
      if(!daily[0].value){
        rows.push({fund,status:"no_activity",sources:[]});
        continue;
      }
      const shares=checkedSources(await request(fund,"distribution/mentions") as Breakdown,"mentions",Date.parse(cutoff),Date.parse(clock()));
      const means=checkedSources(await request(fund,"distribution/sentiment") as Breakdown,"sentiment",Date.parse(cutoff),Date.parse(clock()));
      const sources=shares.filter(ch=>means.includes(ch));
      rows.push({fund,sources,status:sources.length?"checked":"no_social_pair"});
    }catch(e){
      const message=e instanceof Error?e.message:"";
      const status:State=message==="access"||message==="rate_limit"||message==="timeout"||message==="unavailable"?message:"invalid";
      stop=status==="access"||status==="rate_limit";
      rows.push({fund,status,sources:[]});
    }
  }
  const checkedAt=clock();
  if(!iso(checkedAt) || checkedAt<cutoff || checkedAt>=window.expiresAt) throw Error("SentiSense day changed during check");
  return {method:version,privateOnly:true as const,day:window.day,cutoff,checkedAt,expiresAt:window.expiresAt,rows};
}

type Review = Awaited<ReturnType<typeof requestSourceCoverage>>;
export async function readSourceCoverage(root:string,asOf:string){
  const record=await readResearchReceipt<{data:Review;sha256:string}>(join(root,".editorial",current));
  if(!record || !iso(asOf))return null;
  const v=record.data;
  if(v?.method!==version || v.privateOnly!==true || !iso(v.cutoff) || !iso(v.checkedAt) ||
     v.checkedAt<v.cutoff || v.checkedAt>asOf || hash(v)!==record.sha256)return null;
  const w=coverageWindow(v.cutoff);
  if(v.day!==w.day || v.expiresAt!==w.expiresAt || asOf>=v.expiresAt ||
    !Array.isArray(v.rows) || v.rows.length!==funds.length ||
    v.rows.some((r,i)=>r?.fund!==funds[i] || !states.includes(r.status) || !Array.isArray(r.sources) ||
      (r.status==="checked")!==!!r.sources.length ||
      JSON.stringify(r.sources)!==JSON.stringify(channels.filter(ch=>r.sources.includes(ch)))))return null;
  return {day:v.day,checkedAt:v.checkedAt,expiresAt:v.expiresAt,
    rows:v.rows.map(({fund,status,sources})=>({fund,status,sources}))};
}

/** One reservation per completed day even after a partial or failed check. */
export async function captureSourceCoverage(root:string,key:string,options:Options={}){
  const release=await acquirePublicationLock(root,"social-source-availability","following-digest.lock");
  let failure;
  try{
    const clock=options.clock??time, now=clock(), {day}=coverageWindow(now);
    const dir=join(root,".editorial");
    const last=await readResearchReceipt<{day:string;at:string}>(join(dir,attempt));
    if(last && (!iso(last.at)||last.day!==coverageWindow(last.at).day))throw Error("Invalid provider reservation");
    if(last && last.day>=day)return {status:"already_checked",day};
    await durableJSON(join(dir,attempt),{day,at:now});
    const data=await requestSourceCoverage(key,options);
    if(data.day!==day)throw Error("Social source day changed");
    await durableJSON(join(dir,current),{data,sha256:hash(data)});
    const checked=data.rows.filter(r=>r.status==="checked").length;
    return {status:checked===5?"checked":checked?"partial":"unavailable",day,checked};
  }catch(error){failure={error};throw error;}
  finally{await finishPublicationLock(release,failure);}
}
