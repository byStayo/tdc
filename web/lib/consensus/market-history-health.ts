/** Metadata for diagnosing a late consolidated tape. A green site or a
 * recent daily job does not guarantee the minute bars used by the monitor. */
import type {SessionMonitor} from "./session-monitor.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {nextPremarketOpen} from "./tlt-premarket-signal.ts";
import {RANGE_FUNDS} from "./regular-session-range.ts";
export const deliveryHealthURL="https://getmarkethistory.com/status.json";
type Fetcher=(url:string,init?:RequestInit)=>Promise<Response>;
type State="ok"|"backfilling"|"stale"|"failed"|"unknown";
const states:State[]=["ok","backfilling","stale","failed","unknown"];
function clock(s:unknown){
  if(typeof s!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$/.test(s)||
      !Number.isFinite(Date.parse(s))||new Date(s).toISOString()!==s.replace(/T(\d\d:\d\d)Z$/,"T$1:00Z").replace("Z",".000Z"))
    throw Error("Unexpected delivery clock");
  return Date.parse(s);
}
function unique(items:unknown,predicate:(row:Record<string,unknown>)=>boolean){
  if(!Array.isArray(items)||items.length>1000)throw Error("Invalid provider status");
  const found=items.filter(s=>s&&typeof s==="object"&&predicate(s));
  if(found.length!==1||!states.includes(found[0].state))throw Error("No unique feed status");
  return found[0] as Record<string,unknown>&{state:State};
}
export function minuteDeliveryStatus(data:unknown,now:string) {
  if(!data||typeof data!=="object"||!Number.isFinite(Date.parse(now)))throw Error("Missing provider status");
  const d=data as Record<string,unknown>, checked=clock(d.checked_at), age=Date.parse(now)-checked;
  if(age< -60_000||age>15*60_000)throw Error("Stale provider status");
  const dataset=unique(d.datasets,x=>x.id==="stocks/us");
  const minute=unique(d.feeds,x=>x.source==="stocks/us"&&x.timeframe==="1m");
  const last=clock(minute.last_run), ok=minute.last_ok===null?null:clock(minute.last_ok);
  if(last>checked||ok!==null&&ok>last||minute.state==="ok"&&ok!==last)
    throw Error("Conflicting minute feed clocks");
  const proposed=dataset.next_refresh==null?null:clock(dataset.next_refresh);
  const next=proposed!==null&&proposed>Date.parse(now)&&proposed>checked&&proposed<=checked+48*3600000?proposed:null;
  return {source:deliveryHealthURL,dataset:"stocks/us",timeframe:"1m",state:minute.state,
    checkedAt:new Date(checked).toISOString(),lastRun:new Date(last).toISOString(),
    lastOk:ok===null?null:new Date(ok).toISOString(),nextDatasetRefresh:next===null?null:new Date(next).toISOString()};
}

export async function inspectMinuteDelivery(request:Fetcher=fetch,now=()=>new Date().toISOString()){
  try{
    const r=await request(deliveryHealthURL,{signal:AbortSignal.timeout(8000),cache:"no-store",redirect:"error",
      credentials:"omit",headers:{Accept:"application/json"}});
    if((r.status!==200&&r.status!==503)||r.redirected||!r.body||r.headers.has("content-range")||
       r.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json"||
       (r.headers.has("x-bars-charged")&&r.headers.get("x-bars-charged")!=="0")){
      await r.body?.cancel();
      throw Error("Unexpected provider response");
    }
    const reader=r.body.getReader(), chunks:Uint8Array[]=[];
    let bytes=0;
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      bytes+=value.length;
      if(bytes>250_000){await reader.cancel();throw Error("Oversized status");}
      chunks.push(value);
    }
    return minuteDeliveryStatus(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks))),now());
  }catch{return {source:deliveryHealthURL,state:"unconfirmed" as const};}
}

// Record only missing symbols and diagnostic timestamps in the private
// preparation. A premarket visit that has expired is no longer expected.
export async function sessionDeliveryGap(monitor:SessionMonitor|null,request:Fetcher=fetch,
  now=()=>new Date().toISOString()){
  const at=monitor?.checkedAt??now();
  const session=priorRegularDay(at);
  const missing=(field:"regular"|"premarket")=>RANGE_FUNDS.filter(fund=>
    monitor?.funds.filter(row=>row.fund===fund&&row[field]?.session===session).length!==1);
  const regular=missing("regular"), premarket=at<nextPremarketOpen(session)?missing("premarket"):[];
  if(!regular.length&&!premarket.length)return null;
  return {session,regular,premarket,minuteFeed:await inspectMinuteDelivery(request,now)};
}
