import {createHash} from "node:crypto";
import {join} from "node:path";
import {lstat} from "node:fs/promises";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {loadFreeRegularDaily,type RegularDirection} from "./free-regular-daily.ts";
import {MARKET_HISTORY_ETF_IDS} from "./market-history-boundaries.ts";
import {fetchDailyPreview,parseDailyPreview,priorRegularDay,type DailyDelivery} from "./regular-daily-delivery.ts";
import {RANGE_FUNDS,type RangeFund} from "./regular-session-range.ts";
import {exchangeSession} from "./exchange-calendar.ts";

type Doc=DailyDelivery<RangeFund>;
type Original={method:typeof method;session:string;delivery:Doc;sha256:string};
const method="regular-directions-v1";
const now=()=>new Date().toISOString();
const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const base=(root:string)=>join(root,".consensus/private-market-history");
const folder=(root:string,session:string)=>join(base(root),method,session);
const full=(root:string,session:string)=>join(base(root),"free-regular-daily-v1",session+".json");
const seen=async(path:string)=>lstat(path).then(()=>true,(e:NodeJS.ErrnoException)=>{
  if(e.code==="ENOENT")return false;
  throw e;
});

function original(delivery:Doc,session:string):Original {
  return {method,session,delivery,sha256:digest({method,session,delivery})};
}
function direction(item:Original,fund:RangeFund,session:string,at:string):RegularDirection {
  const d=item.delivery;
  if(item.method!==method||item.session!==session||item.sha256!==original(d,session).sha256)
    throw Error("Invalid regular direction receipt");
  const bar=parseDailyPreview(d,fund,MARKET_HISTORY_ETF_IDS[fund],session,at).at(-1);
  if(!bar||bar.session!==session)throw Error("Missing regular session");
  return {session,fund,observedAt:exchangeSession(session)!.closeAt,retrievedAt:d.retrievedAt,
    receiptSha256:item.sha256,direction:Math.sign(bar.close-bar.open) as -1|0|1};
}
async function saved(root:string,session:string,fund:RangeFund) {
  const file=join(folder(root,session),fund+".json");
  if(!await seen(file))return null;
  const item=await readResearchReceipt<Original>(file);
  if(!item)throw Error("Missing saved daily delivery");
  return item;
}

// A single delayed symbol must not discard independent directions. The
// all-fund close, chart and morning-hour readers never see these fragments.
export async function readSessionDirections(root:string,at:string) {
  const session=priorRegularDay(at),file=full(root,session);
  if(await seen(file)){
    const payload=await readResearchReceipt<{packet:{deliveries:Doc[]}}>(file);
    const latest=payload!.packet.deliveries.map(d=>d.retrievedAt).sort().at(-1)!;
    if(!latest||priorRegularDay(latest)!==session)throw Error("Wrong session for complete receipt");
    if(latest<=at)return loadFreeRegularDaily(root,at);
    // A later visit sealed the five. Validate that packet, but replay a
    // previous issue exclusively from originals that existed at its cutoff.
    await loadFreeRegularDaily(root,latest);
  }
  const rows:RegularDirection[]=[];
  const items=await Promise.all(RANGE_FUNDS.map(fund=>saved(root,session,fund)));
  for(const [i,item] of items.entries()) {
    if(item&&item.delivery.retrievedAt<=at)rows.push(direction(item,RANGE_FUNDS[i],session,at));
  }
  return {session,rows};
}

// The caller holds the publisher lock. Reuse each verified first delivery,
// even when the remaining requests complete during a second preparation.
export async function collectSessionDirections(root:string,request:typeof fetch=fetch) {
  const start=now(),session=priorRegularDay(start),file=full(root,session);
  if(await seen(file))return loadFreeRegularDaily(root,start);
  const existing=await Promise.all(RANGE_FUNDS.map(f=>saved(root,session,f)));
  existing.forEach((item,i)=>{if(item)direction(item,RANGE_FUNDS[i],session,start);});
  const fetched=await Promise.all(RANGE_FUNDS.map(async(fund,i)=>{
    if(existing[i])return existing[i];
    try{
      const item=original(await fetchDailyPreview(fund,request),session);
      direction(item,fund,session,now());
      return item;
    }catch{return null;}
  }));
  const end=now();
  if(end<start||priorRegularDay(end)!==session)throw Error("Regular observation window changed");
  const complete=fetched.filter(item=>item!==null);
  if(complete.length===RANGE_FUNDS.length){
    // Strict v1 ordering and bytes. The pinned morning-hour and pricing readers
    // require a canonical full packet and independently verify every original.
    complete.forEach((item,i)=>direction(item,RANGE_FUNDS[i],session,end));
    const packet={method:"keyless-regular-us-equity-daily-v1",session,deliveries:complete.map(item=>item.delivery)};
    await durableDirectory(join(base(root),"free-regular-daily-v1"),0o700);
    await durableJSON(file,{packet,sha256:digest(packet)},true);
    return loadFreeRegularDaily(root,end);
  }
  for(const [i,item] of fetched.entries()){
    if(!item||existing[i])continue;
    const dir=folder(root,session);
    await durableDirectory(dir,0o700);
    await durableJSON(join(dir,RANGE_FUNDS[i]+".json"),item,true);
  }
  return readSessionDirections(root,end);
}
