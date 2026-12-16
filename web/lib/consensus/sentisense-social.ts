import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { acquirePublicationLock, finishPublicationLock } from "../publication-lock.ts";
import { durableJSON } from "../publication-storage.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";

// A source check only. No mention count establishes distinct contributors.
// No polarity, account identifiers, news, text, URLs or individual data retained.
const funds = ["SPY","QQQ","IWM","DIA","TLT"] as const;
const channels = ["X","Reddit","YouTube","Instagram","Substack","Stocktwits"] as const;
const states = ["checked","no_activity","no_social_pair","unavailable","invalid","access","rate_limit","skipped","timeout"] as const;
type Fund = typeof funds[number];
type State = typeof states[number];
type Channel = typeof channels[number];
const checks = ["mentions","day","share","mean"] as const;
type Check = typeof checks[number];
type Row = {fund:Fund; status:State; sources:Channel[]; failedCheck?:Check};
type Options = {fetcher?:typeof fetch; clock?:()=>string; pause?:()=>Promise<void>};
type Scope="daily"|"session";
const version="sentisense-source-coverage-v1";
const sessionVersion="sentisense-trading-date-delivery-v1";
const sessionFile="sentisense-trading-date-current.json",sessionAttempt="sentisense-trading-date-attempt.json";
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

// The diagnostic checks the entire New York calendar date with trading,
// not just exchange hours. Retain only which sources supplied both metrics.
// A delivery check expires with today's coverage report. It cannot extend
// the life of any underlying post, social reading or earlier digest.
export function tradingCoverageWindow(cutoff:string) {
  const window=coverageWindow(cutoff);
  for (let n=0;n<=7;n++) {
    const day=new Date(Date.parse(window.day)-n*86_400_000).toISOString().slice(0,10);
    if (!hasReviewedCalendar(day)) throw Error("Missing exchange calendar for the source check");
    if (exchangeSession(day)) {
      const after=new Date(Date.parse(day)+86_400_000).toISOString().slice(0,10);
      return {day,start:midnight(day),end:midnight(after)-1,expiresAt:window.expiresAt};
    }
  }
  throw Error("No recent trading date for the source check");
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

async function socialData(url: URL, key: string, fetcher: typeof fetch, deadline: AbortSignal) {
  const signal=AbortSignal.any([deadline,AbortSignal.timeout(15000)]);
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

/** Three bounded reads per fund. Start and end are actual local midnights.
 * The time of computation in a distribution is not the data's observation day. */
export async function requestSourceCoverage(key:string,{fetcher=fetch,clock=time,pause=async()=>{await wait(6500);}}:Options={},scope:Scope="daily"){
  if(!/^ss_live_[a-zA-Z0-9_-]+$/.test(key)) throw Error("SentiSense access unavailable");
  const cutoff=clock(), window=scope==="session"?tradingCoverageWindow(cutoff):coverageWindow(cutoff), deadline=AbortSignal.timeout(145000);
  const rows:Row[]=[];
  let stop=false, attempts=0;
  async function request(fund:Fund,endpoint:"metric/mentions"|"distribution/mentions"|"distribution/sentiment"){
    if(attempts) await pause();
    if(deadline.aborted) throw Error("timeout");
    const url=new URL("https://app.sentisense.ai/api/v2/metrics/entity/"+fund+"/"+endpoint);
    if(endpoint.startsWith("distribution")) url.searchParams.set("dimension","source");
    url.searchParams.set("startTime",String(window.start));
    url.searchParams.set("endTime",String(window.end));
    attempts++;
    return socialData(url, key, fetcher, deadline);
  }
  for(const fund of funds){
    if(stop || deadline.aborted){rows.push({fund,status:"skipped",sources:[]});continue;}
    let failedCheck:Check="mentions";
    try{
      const daily=await request(fund,"metric/mentions") as Point[];
      if(Array.isArray(daily) && daily.length===0){
        rows.push({fund,status:"no_activity",sources:[]});
        continue;
      }
      if(!Array.isArray(daily) || daily.length!==1 || daily[0]?.metricType!=="MENTIONS" ||
          !Number.isSafeInteger(daily[0].value) || daily[0].value<0) invalid();
      failedCheck="day";
      if(daily[0].timestamp!==window.start) invalid();
      if(!daily[0].value){
        rows.push({fund,status:"no_activity",sources:[]});
        continue;
      }
      failedCheck="share";
      const shares=checkedSources(await request(fund,"distribution/mentions") as Breakdown,"mentions",Date.parse(cutoff),Date.parse(clock()));
      // The result is an intersection. With no positive social share,
      // no sentiment response can make this a matched platform.
      if(!shares.length){
        rows.push({fund,status:"no_social_pair",sources:[]});
        continue;
      }
      failedCheck="mean";
      const means=checkedSources(await request(fund,"distribution/sentiment") as Breakdown,"sentiment",Date.parse(cutoff),Date.parse(clock()));
      const sources=shares.filter(ch=>means.includes(ch));
      rows.push({fund,sources,status:sources.length?"checked":"no_social_pair"});
    }catch(e){
      const message=e instanceof Error?e.message:"";
      const status:State=message==="access"||message==="rate_limit"||message==="timeout"||message==="unavailable"?message:"invalid";
      stop=status==="access"||status==="rate_limit";
      rows.push({fund,status,sources:[],failedCheck});
    }
  }
  const checkedAt=clock();
  if(!iso(checkedAt) || checkedAt<cutoff || checkedAt>=window.expiresAt) throw Error("SentiSense day changed during check");
  return {method:scope==="session"?sessionVersion:version,privateOnly:true as const,day:window.day,cutoff,checkedAt,expiresAt:window.expiresAt,rows};
}

type Review = Awaited<ReturnType<typeof requestSourceCoverage>>;
export async function readSourceCoverage(root:string,asOf:string,scope:Scope="daily"){
  const record=await readResearchReceipt<{data:Review;sha256:string}>(join(root,".editorial",scope==="session"?sessionFile:current));
  if(!record || !iso(asOf))return null;
  const v=record.data;
  if(v?.method!==(scope==="session"?sessionVersion:version) || v.privateOnly!==true || !iso(v.cutoff) || !iso(v.checkedAt) ||
     v.checkedAt<v.cutoff || v.checkedAt>asOf || hash(v)!==record.sha256)return null;
  const w=scope==="session"?tradingCoverageWindow(v.cutoff):coverageWindow(v.cutoff);
  if(scope==="session" && w.day===coverageWindow(v.cutoff).day)return null;
  if(v.day!==w.day || v.expiresAt!==w.expiresAt || asOf>=v.expiresAt ||
    !Array.isArray(v.rows) || v.rows.length!==funds.length ||
    v.rows.some((r,i)=>r?.fund!==funds[i] || !states.includes(r.status) || !Array.isArray(r.sources) ||
      (r.status==="checked")!==!!r.sources.length ||
      (r.failedCheck!==undefined && (!checks.includes(r.failedCheck) ||
        !["access","rate_limit","timeout","invalid","unavailable"].includes(r.status))) ||
      JSON.stringify(r.sources)!==JSON.stringify(channels.filter(ch=>r.sources.includes(ch)))))return null;
  return {day:v.day,checkedAt:v.checkedAt,expiresAt:v.expiresAt,
    rows:v.rows.map(({fund,status,sources,failedCheck})=>({fund,status,sources,...(failedCheck && {failedCheck})}))};
}

/** One reservation per completed day even after a partial or failed check. */
export async function captureSourceCoverage(root:string,key:string,options:Options={},scope:Scope="daily"){
  const release=await acquirePublicationLock(root,"social-source-availability","following-digest.lock");
  let failure;
  try{
    const clock=options.clock??time, now=clock(), daily=coverageWindow(now), session=scope==="session";
    const {day}=daily;
    const observed=session ? tradingCoverageWindow(now).day : day;
    if(session && observed===day)return {status:"same_trading_date",day};
    const dir=join(root,".editorial"), path=join(dir,session?sessionAttempt:attempt);
    const last=await readResearchReceipt<{day:string;at:string}>(path);
    if(last && (!iso(last.at)||last.day!==coverageWindow(last.at).day))throw Error("Invalid provider reservation");
    if(last && last.day>=day)return {status:"already_checked",day:observed};
    if(session){
      const prior=await readSourceCoverage(root,now);
      const continuity=await readSocialContinuity(root,now);
      if(!prior || prior.day!==day || [prior,continuity].some(c=>c?.rows.some(r=>r.status==="access"||r.status==="rate_limit")))
        return {status:"unavailable",day:observed};
    }
    if(Date.parse(daily.expiresAt)-Date.parse(now)<=145000)return {status:"closing",day:observed};
    await durableJSON(path,{day,at:now});
    const data=await requestSourceCoverage(key,options,scope);
    if(data.day!==observed || data.expiresAt!==daily.expiresAt)throw Error("Social source day changed");
    await durableJSON(join(dir,session?sessionFile:current),{data,sha256:hash(data)});
    const checked=data.rows.filter(r=>r.status==="checked").length;
    return {status:checked===5?"checked":checked?"partial":"unavailable",day:observed,checked,
      ...(session && {scope:"trading-date-delivery"}),
      ...(checked!==5 && {gaps:data.rows.filter(r=>r.status!=="checked").map(({fund,status,failedCheck})=>({fund,status,failedCheck}))})};
  }catch(error){failure={error};throw error;}
  finally{await finishPublicationLock(release,failure);}
}

/** Longer-term availability is a separate check. A platform that clears
 * the supplier's ten-mention minimum can still be a single person. */
const continuityMethod="sentisense-social-continuity-v1";
const receipt="sentisense-social-continuity.json", reservation="sentisense-continuity-check.json";
const addDays=(s:string,n:number)=>new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10);
export function continuityWindow(cutoff:string){
  const {day,expiresAt,end}=coverageWindow(cutoff);
  const recent=addDays(day,-13), prior=addDays(day,-27);
  return {prior,recent,day,expiresAt,periods:[
    {start:midnight(recent),end},
    {start:midnight(prior),end:midnight(recent)-1},
  ]};
}
type ContinuityRow={fund:Fund;status:State;recent:Channel[];prior:Channel[]};
const listed=(v:unknown):v is Channel[]=>Array.isArray(v)&&
  JSON.stringify(v)===JSON.stringify(channels.filter(k=>v.includes(k)));

export async function requestSocialContinuity(key:string,{fetcher=fetch,clock=time,pause=async()=>{await wait(6500);}}:Options={}){
  if(!/^ss_live_[a-zA-Z0-9_-]+$/.test(key))throw Error("SentiSense access unavailable");
  const cutoff=clock(), {periods,...period}=continuityWindow(cutoff);
  const rows:ContinuityRow[]=[];
  const deadline=AbortSignal.timeout(135_000);
  let stop=false, calls=0;
  const request=async (fund:Fund,i:0|1)=>{
    if(calls++)await pause();
    if(deadline.aborted)throw Error("timeout");
    const url=new URL("https://app.sentisense.ai/api/v2/metrics/entity/"+fund+"/metric/sentiment/mean-by/source");
    url.searchParams.set("weighting","mentions");
    url.searchParams.set("startTime",String(periods[i].start));
    url.searchParams.set("endTime",String(periods[i].end));
    const data=await socialData(url,key,fetcher,deadline);
    if(!data || typeof data!=="object" || Array.isArray(data))return invalid();
    const values=Object.values(data);
    if(values.length>64 || values.some(n=>typeof n!=="number" || !Number.isFinite(n) || Math.abs(n)>1))return invalid();
    // Only provider names. The individual sentiment readings never leave this function.
    return channels.filter(ch=>Object.hasOwn(data,ch));
  };
  for(const fund of funds){
    let recent:Channel[]=[],prior:Channel[]=[];
    let status:State="skipped";
    if(!stop && !deadline.aborted){
      try{
        recent=await request(fund,0);
        prior=await request(fund,1);
        status=recent.length || prior.length?"checked":"no_social_pair";
      }catch(e){
        recent=[];prior=[];
        const why=e instanceof Error?e.message:"";
        status=why==="access"||why==="rate_limit"||why==="timeout"||why==="unavailable"?why:"invalid";
        stop=status==="access"||status==="rate_limit";
      }
    }
    rows.push({fund,status,recent,prior});
  }
  const checkedAt=clock();
  if(!iso(checkedAt)||checkedAt<cutoff||checkedAt>=period.expiresAt)throw Error("SentiSense date changed during source check");
  return {method:continuityMethod,privateOnly:true as const,cutoff,checkedAt,...period,rows};
}

type Continuity=Awaited<ReturnType<typeof requestSocialContinuity>>;
export async function readSocialContinuity(root:string,asOf:string) {
  const saved=await readResearchReceipt<{data:Continuity;sha256:string}>(join(root,".editorial",receipt));
  const s=saved?.data;
  if(!s || !iso(asOf) || s.method!==continuityMethod || s.privateOnly!==true || !iso(s.cutoff) ||
    !iso(s.checkedAt) || s.cutoff>s.checkedAt || s.checkedAt>asOf || hash(s)!==saved.sha256)return null;
  const w=continuityWindow(s.cutoff);
  if(w.prior!==s.prior || w.recent!==s.recent || w.day!==s.day || w.expiresAt!==s.expiresAt || asOf>=s.expiresAt ||
     !Array.isArray(s.rows) || s.rows.length!==funds.length || s.rows.some((r,i)=>
       r?.fund!==funds[i] || !states.includes(r.status) || !listed(r.recent) || !listed(r.prior) ||
       (r.status==="checked")!==(r.recent.length+r.prior.length>0)))return null;
  return {prior:s.prior,recent:s.recent,through:s.day,checkedAt:s.checkedAt,expiresAt:s.expiresAt,
    rows:s.rows.map(({fund,status,recent,prior})=>({fund,status,recent,prior,both:recent.filter(c=>prior.includes(c))}))};
}

export async function captureSocialContinuity(root:string,key:string,options:Options={}) {
  const release=await acquirePublicationLock(root,"social-continuity","following-digest.lock");
  let failure;
  try{
    const now=(options.clock??time)(), {day}=continuityWindow(now), dir=join(root,".editorial");
    const last=await readResearchReceipt<{at:string;day:string}>(join(dir,reservation));
    if(last && (!iso(last.at) || continuityWindow(last.at).day!==last.day))throw Error("Invalid continuity reservation");
    if(last && last.day>=day)return {status:"already_checked",day};
    for(const today of [await readSourceCoverage(root,now),await readSourceCoverage(root,now,"session")])
      if(today?.rows.some(r=>r.status==="access"||r.status==="rate_limit"))
        return {status:"unavailable",day};
    await durableJSON(join(dir,reservation),{day,at:now});
    const data=await requestSocialContinuity(key,options);
    if(data.day!==day)throw Error("Date changed during source check");
    await durableJSON(join(dir,receipt),{data,sha256:hash(data)});
    const completed=data.rows.filter(r=>r.status==="checked" || r.status==="no_social_pair").length;
    return {status:completed===funds.length?"checked":completed?"partial":"unavailable",day,completed,
      recent:data.rows.filter(r=>r.recent.length).length, both:data.rows.filter(r=>r.recent.some(k=>r.prior.includes(k))).length};
  }catch(error){failure={error};throw error;}
  finally{await finishPublicationLock(release,failure);}
}
