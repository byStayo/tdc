import {createHash} from "node:crypto";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {acquirePublicationLock,finishPublicationLock} from "../publication-lock.ts";
import {durableJSON} from "../publication-storage.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {MINIMUM_PARTICIPANTS} from "./bluesky.ts";
import {identities} from "./etf-evidence-reader.ts";
import {rangeInstant,RANGE_FUNDS,type RangeFund} from "./regular-session-range.ts";
import {sentisenseResponse} from "./sentisense.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {coverageWindow,continuityWindow,readSourceCoverage,readSocialContinuity,tradingCoverageWindow} from "./sentisense-social.ts";

// Private sample of ticker-level analytics. No post text, source locations,
// account names, identifiers or per-post classifications leave the request.
const priorMethod="sentisense-x-etf-breadth-v1";
const method="sentisense-x-etf-breadth-v2";
const outputs="x-entity-tone-current.json",reservation="x-entity-tone-attempt.json";
const maximum=20, budgetMs=180_000, dayMs=86_400_000;
const hash=(obj:unknown)=>createHash("sha256").update(JSON.stringify(obj)).digest("hex");
const day=(ms:number)=>new Date(ms).toISOString().slice(0,10);
const now=()=>new Date().toISOString();
const keys=(row:unknown,fields:string)=>!!row && typeof row==="object" && !Array.isArray(row) &&
  Object.keys(row).sort().join(",")===fields;
const safeTime=(s:unknown):s is string=>typeof s==="string" && rangeInstant(s);
type Classification="POSITIVE"|"NEUTRAL"|"NEGATIVE";
type Mention={entityId:string;ticker:string|null;entityType:string|null;sentiment:Classification};
type Post={id:string;source:string;url:string;published:number;sentiment:Mention[]};
type Item={who:string;stamp:number;key:string;ref:string;tone:Classification;fund:RangeFund};
type Counts={attributions:number;positive:number;negative:number;neutral:number;balance:number};
type Sample={fund:RangeFund;state:"checked"|"limited"|"invalid"|"unavailable"|"skipped";daily:Counts|null;fortnight:Counts|null};
type Options={receive?:typeof sentisenseResponse;clock?:()=>string;pause?:()=>Promise<void>;maxRequests?:number};

const lookup=new Set<string>(RANGE_FUNDS.map(f=>identities[f][0]));
const reserved=new Set(["web","i","intent","share","search","home","explore","messages","settings","hashtag"]);

// X's public Snowflake layout assigns 22 low bits to node and sequence.
// This checks the document clock. An attribution is not a permanent account ID.
function reference(raw:string){
  const link=/^https:\/\/(?:www\.)?(?:x|twitter)\.com\/([a-zA-Z0-9_]{1,15})\/status\/([1-9]\d{17,19})$/.exec(raw);
  if(!link || reserved.has(link[1].toLowerCase()))return null;
  const stamp=Number(BigInt(link[2])>>22n)+1288834974657;
  return {who:link[1].toLowerCase(),stamp,key:link[2]};
}

function parse(body:Buffer,fund:RangeFund,from:string,to:string,received:string){
  if(!Buffer.isBuffer(body)||!body.length||body.length>2_000_000||!safeTime(received))throw Error("response");
  const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(body));
  if(!keys(data,"documents,endDate,searchTicker,source,startDate,totalCount") || data.searchTicker!==fund ||
     data.source!=="X" || data.startDate!==from || data.endDate!==to || !Array.isArray(data.documents) ||
     !Number.isSafeInteger(data.totalCount) || data.totalCount<data.documents.length ||
     data.documents.length>200)throw Error("response");
  if(data.documents.length===200 || data.totalCount>=200)return null; // Split complete UTC days. Never treat a cap as complete.
  if(data.totalCount!==data.documents.length)throw Error("incomplete");
  const picked:Item[]=[];
  for(const row of data.documents as Post[]){
    if(!keys(row,"averageSentiment,id,published,reliability,sentiment,source,sourceName,url") || row.source!=="X" ||
       typeof row.url!=="string" || typeof row.id!=="string" || !/^[0-9a-f]{64}$/.test(row.id) ||
       !Number.isSafeInteger(row.published) || row.published*1000>Date.parse(received) ||
       !Array.isArray(row.sentiment) || !row.sentiment.every(m=>keys(m,"entityId,entityType,name,sentiment,ticker")))
      throw Error("schema");
    const post=reference(row.url);
    if(!post)continue;
    if(Math.floor(post.stamp/1000)!==row.published || post.stamp>Date.parse(received))throw Error("clock");
    if(day(post.stamp)<from || day(post.stamp)>to)continue;
    const matches=row.sentiment.filter(m=>lookup.has(m.entityId)||RANGE_FUNDS.some(f=>m.ticker===f));
    if(matches.length!==1)continue;
    const [entity]=matches;
    if(entity.entityId!==identities[fund][0] || (entity.ticker!==null && entity.ticker!==fund) ||
       (entity.entityType!==null && entity.entityType!=="ETF") ||
       !["POSITIVE","NEGATIVE","NEUTRAL"].includes(entity.sentiment))throw Error("entity");
    picked.push({...post,ref:row.id,tone:entity.sentiment,fund});
  }
  return picked;
}

function breadth(rows:Item[],from:number,end:number):Counts|null{
  const latest=new Map<string,Item>();
  for(const item of rows){
    if(item.stamp<from || item.stamp>end)continue;
    const other=latest.get(item.who);
    if(!other || BigInt(item.key)>BigInt(other.key))latest.set(item.who,item);
  }
  if(latest.size<MINIMUM_PARTICIPANTS)return null;
  const group=[...latest.values()];
  const positive=group.filter(r=>r.tone==="POSITIVE").length;
  const negative=group.filter(r=>r.tone==="NEGATIVE").length;
  return {attributions:group.length,positive,negative,neutral:group.length-positive-negative,
    balance:Math.round(1000*(positive-negative)/group.length)/10};
}

function checked(totals:Counts|null) {
  if(totals===null)return true;
  if(!keys(totals,"attributions,balance,negative,neutral,positive"))return false;
  const {attributions:n,positive:p,negative:m,neutral:a,balance:b}=totals;
  return [n,p,m,a].every(i=>Number.isSafeInteger(i)&&i>=0)&&n>=MINIMUM_PARTICIPANTS&&n<=maximum*199&&
    n===p+m+a && b===Math.round(1000*(p-m)/n)/10;
}

export async function requestXTone(key:string,{receive=sentisenseResponse,clock=now,pause=async()=>{await wait(6500);},maxRequests=maximum}:Options={}){
  if(!Number.isSafeInteger(maxRequests)||maxRequests<RANGE_FUNDS.length||maxRequests>maximum)
    throw Error("Invalid X request allowance");
  const cutoff=clock(),current=coverageWindow(cutoff),band=continuityWindow(cutoff).periods[0];
  const first=Date.parse(day(band.start)),last=Date.parse(day(band.end));
  const deadline=Date.parse(cutoff)+budgetMs;
  let requests=0,stop=false;
  const data=new Map<RangeFund,Item[]>();
  const states=new Map<RangeFund,Sample["state"]>();
  const queue=RANGE_FUNDS.map(fund=>({fund,left:first,right:last}));
  // First give each fund a request. Split capped responses breadth first so
  // active funds cannot monopolize the budget before the other streams run.
  while(queue.length && !stop && requests<maxRequests){
    const {fund,left,right}=queue.shift()!;
    if(states.has(fund))continue;
    const from=day(left),to=day(right);
    const route="documents/ticker/"+fund+"/range?startDate="+from+"&endDate="+to+"&source=X&limit=200";
    if(requests)await pause();
    const started=clock();
    if(!safeTime(started) || started<cutoff || Date.parse(started)+15_000>=deadline ||
       Date.parse(started)+15_000>=Date.parse(current.expiresAt))break;
    requests++;
    const response=await receive(route,key).catch(()=>null);
    if(!response){states.set(fund,"unavailable");stop=true;break;}
    try{
      if(!safeTime(response.retrievedAt) || response.retrievedAt<started || response.retrievedAt>clock())throw Error("time");
      const records=parse(response.body,fund,from,to,response.retrievedAt);
      if(records===null){
        if(left===right)states.set(fund,"limited");
        else {
          const mid=left+Math.floor((right-left)/(2*dayMs))*dayMs;
          queue.push({fund,left,right:mid},{fund,left:mid+dayMs,right});
        }
      } else data.set(fund,[...data.get(fund)??[],...records]);
    }catch{states.set(fund,"invalid");}
  }
  for(const fund of RANGE_FUNDS){
    if(states.has(fund))continue;
    if(!data.has(fund) || queue.some(q=>q.fund===fund))states.set(fund,stop?"skipped":"limited");
    else states.set(fund,"checked");
  }
  // Enforce a one-to-one document / status mapping across windows and funds.
  const ids=new Map<string,Item>();
  for(const [fund,group] of data){
    for(const item of group){
      for(const id of ["record/"+item.ref,"post/"+item.key]){
        const seen=ids.get(id);
        if(seen && (seen.fund!==fund || seen.who!==item.who || seen.tone!==item.tone ||
           seen.key!==item.key || seen.ref!==item.ref)){
          states.set(fund,"invalid");states.set(seen.fund,"invalid");
        }
        ids.set(id,item);
      }
    }
  }
  const rows:Sample[]=RANGE_FUNDS.map(fund=>{
    const state=states.get(fund)!;
    const group=state==="checked"?data.get(fund)!:[];
    return {fund,state,daily:breadth(group,current.start,current.end),fortnight:breadth(group,band.start,band.end)};
  });
  // Same documents, earlier completed trading date when yesterday was a
  // holiday or weekend. A share can trade for fewer than 390 minutes.
  const date=tradingCoverageWindow(cutoff);
  const session=exchangeSession(date.day)!;
  if (date.start<band.start || date.end>band.end) throw Error("X trading date outside the checked range");
  const trading={day:date.day,openAt:session.openAt,closeAt:session.closeAt,
    rows:rows.map(({fund,state})=>{
      const group=state==="checked"?data.get(fund)!:[];
      return {fund,allDay:breadth(group,date.start,date.end),
        regular:breadth(group,Date.parse(session.openAt),Date.parse(session.closeAt)-1)};
    })};
  const checkedAt=clock();
  if(!safeTime(checkedAt)||checkedAt<cutoff||Date.parse(checkedAt)>deadline||checkedAt>=current.expiresAt)
    throw Error("Source check exceeded its window");
  return {method,privateOnly:true,cutoff,day:current.day,expiresAt:current.expiresAt,checkedAt,requests,rows,trading};
}

type Current=Awaited<ReturnType<typeof requestXTone>>;
type Review=Omit<Current,"trading"> & {trading?: Current["trading"]};
export async function readXTone(root:string,at:string){
  const saved=await readResearchReceipt<{data:Review;sha256:string}>(join(root,".editorial",outputs));
  if(!saved || !safeTime(at))return null;
  const v=saved.data;
  const base="checkedAt,cutoff,day,expiresAt,method,privateOnly,requests,rows";
  if(!v || !(v.method===priorMethod && keys(v,base) || v.method===method && keys(v,base+",trading")) || v.privateOnly!==true||
     !safeTime(v.cutoff)||!safeTime(v.checkedAt)||v.checkedAt<v.cutoff||v.checkedAt>at||at>=v.expiresAt||
     Date.parse(v.checkedAt)-Date.parse(v.cutoff)>budgetMs||!Number.isInteger(v.requests)||v.requests<1||
     v.requests>maximum||saved.sha256!==hash(v))return null;
  const period=coverageWindow(v.cutoff);
  if(v.day!==period.day||v.expiresAt!==period.expiresAt||!Array.isArray(v.rows)||v.rows.length!==RANGE_FUNDS.length||
     v.rows.some((r,i)=>!keys(r,"daily,fortnight,fund,state")||r.fund!==RANGE_FUNDS[i]||
       !["checked","limited","invalid","unavailable","skipped"].includes(r.state)||
       (r.state!=="checked"&&(r.daily!==null||r.fortnight!==null))||!checked(r.daily)||!checked(r.fortnight)||
       (r.daily?.attributions??0)>(r.fortnight?.attributions??0)))return null;
  if(v.method===method){
    const prior=tradingCoverageWindow(v.cutoff);
    const session=exchangeSession(prior.day)!;
    const t=v.trading;
    if(!t || !keys(t,"closeAt,day,openAt,rows")||t.day!==prior.day||t.closeAt!==session.closeAt||
       t.openAt!==session.openAt||!Array.isArray(t.rows)||t.rows.length!==v.rows.length||
       t.rows.some((r,i)=>{
         const base=v.rows[i];
         return !keys(r,"allDay,fund,regular")||r.fund!==base.fund||!checked(r.allDay)||!checked(r.regular)||
           (r.regular?.attributions??0)>(r.allDay?.attributions??0)||
           (r.allDay?.attributions??0)>(base.fortnight?.attributions??0)||
           (v.day===t.day && hash(r.allDay)!==hash(base.daily));
       }))return null;
  }
  return v;
}

export async function captureXTone(root:string,key:string,options:Options={}){
  const release=await acquirePublicationLock(root,"x-entity-tone","following-digest.lock");
  let error;
  try{
    const at=(options.clock??now)(),{day}=coverageWindow(at),dir=join(root,".editorial");
    const prior=await readResearchReceipt<{at:string;day:string}>(join(dir,reservation));
    if(prior&&(!safeTime(prior.at)||coverageWindow(prior.at).day!==prior.day))throw Error("Invalid X source reservation");
    if(prior&&prior.day>=day)return {status:"already_checked",day};
    for(const check of [await readSourceCoverage(root,at),await readSourceCoverage(root,at,"session"),await readSocialContinuity(root,at)]){
      if(check?.rows.some(s=>s.status==="access"||s.status==="rate_limit"))return {status:"unavailable",day};
    }
    if(Date.parse(coverageWindow(at).expiresAt)-Date.parse(at)<budgetMs)return {status:"closing",day};
    await durableJSON(join(dir,reservation),{at,day});
    const data=await requestXTone(key,options);
    if(data.day!==day || data.requests<1)throw Error("X check missed its reserved day");
    await durableJSON(join(dir,outputs),{data,sha256:hash(data)});
    const completed=data.rows.filter(r=>r.state==="checked").length;
    return {day,status:completed===RANGE_FUNDS.length?"checked":completed?"partial":"unavailable",completed,
      daily:data.rows.filter(r=>r.daily).length,fortnight:data.rows.filter(r=>r.fortnight).length};
  }catch(e){error={error:e};throw e;}
  finally{await finishPublicationLock(release,error);}
}

// Persist only current delivery flags in the digest and private study board.
// The separate read command validates the full record and expiry on every use.
export async function xToneDelivery(root:string,asOf:string){
  const result=await readXTone(root,asOf);
  if(!result)return null;
  const period=continuityWindow(result.cutoff);
  const trading=result.trading;
  return {method:result.method,from:period.recent,through:period.day,checkedAt:result.checkedAt,expiresAt:period.expiresAt,
    trading:trading && {day:trading.day,openAt:trading.openAt,closeAt:trading.closeAt,
      rows:trading.rows.map(({fund,allDay,regular})=>({fund,allDay:!!allDay,regular:!!regular}))},
    rows:result.rows.map(({fund,state,daily,fortnight})=>({fund,state,daily:!!daily,fortnight:!!fortnight}))};
}
