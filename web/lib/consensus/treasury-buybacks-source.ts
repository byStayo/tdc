import {createHash} from "node:crypto";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {publicDate} from "../public-normalization.ts";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {newYorkTimestamp} from "./time.ts";
import {BUYBACK_ID,buybackChange,type Buyback} from "./treasury-buybacks.ts";
import type {Signal} from "./types.ts";

const api="https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/buybacks_";
const xml="https://fiscaldata.treasury.gov/static-data/published-reports/buybacks/";
const folder=(root:string)=>join(root,".consensus/private-treasury-buybacks/v1");
const sha=(text:string)=>createHash("sha256").update(text,"utf8").digest("hex");
const now=()=>new Date().toISOString();
type Data=Record<string,string>;
export type BuybackFile={url:string;sha256:string;retrievedAt:string;text:string};
const day=(s:string)=>typeof s==="string" && /^\d{4}-\d\d-\d\d$/.test(s) && publicDate(s)===s;

export function buybackIndex(through:string){
  if(!day(through))throw Error("Invalid buyback end date");
  return api+"operations?"+new URLSearchParams({
    filter:"operation_date:lte:"+through+",operation_type:eq:Liquidity Support,security_type:eq:Nominal Coupons,maturity_bucket:eq:20Y to 30Y",
    sort:"-operation_date","page[size]":"2",
  });
}
function contents(file:BuybackFile,url:string,cutoff:string) {
  if(!file || !rangeInstant(cutoff) || !rangeInstant(file.retrievedAt) || file.retrievedAt>cutoff ||
     file.url!==url || typeof file.text!=="string" || !file.text || Buffer.byteLength(file.text)>100_000 ||
     file.sha256!==sha(file.text))throw Error("Missing, changed or late Treasury file");
  return file.text;
}
function parseAPI(raw:string,limit:number){
  const {data,meta}=JSON.parse(raw) as {data:Data[];meta:Record<string,number>};
  if(!Array.isArray(data) || !data.length || data.length>limit || data.some(r=>!r || typeof r!=="object" ||
     Array.isArray(r)||Object.values(r).some(v=>typeof v!=="string")) ||
     meta?.count!==data.length || !Number.isSafeInteger(meta["total-count"]) || meta["total-count"]<meta.count ||
     Math.ceil(meta["total-count"]/limit)!==meta["total-pages"] || (limit>2 && meta["total-count"]!==data.length))
    throw Error("Incomplete Treasury operation list or security page");
  return data;
}
function operationTime(date:string,hhmmss:string) {
  const value=newYorkTimestamp(date.replaceAll("-","")+"T"+hhmmss);
  if(!value)throw Error("Unknown Treasury clock");
  return value;
}
function clock(date:string,at:string,hhmmss:string){
  return typeof at==="string" && at.startsWith(date+"T") && /^.{11}\d\d:\d\d:00-0[45]:00$/.test(at) &&
         Date.parse(at)===Date.parse(operationTime(date,hhmmss));
}
export function buybackPlan(index:BuybackFile,cutoff:string) {
  const through=priorRegularDay(cutoff);
  const rows=parseAPI(contents(index,buybackIndex(through),cutoff),2);
  if(priorRegularDay(index.retrievedAt)!==through || rows.length!==2 || rows[0].operation_date<=rows[1].operation_date)
    throw Error("Wrong Treasury vintage or pair");
  const reports=rows.flatMap(r=>{
    if(!day(r.operation_date)||r.operation_date>through||!day(r.settlement_date)||
       r.operation_type!=="Liquidity Support" || r.security_type!=="Nominal Coupons" || r.maturity_bucket!=="20Y to 30Y" ||
       r.operation_start_time_est!=="01:40 PM" || r.operation_close_time_est!=="02:00 PM" ||
       r.par_amt_per_offer!=="1000000.00" || r.special_ann_pdf!=="null")
      throw Error("Unrecognized long Treasury operation");
    const key=operationTime(r.operation_date,"134000").slice(0,19).replace(/[-T:]/g,"");
    if(r.final_ann_xml!=="BBA_"+key+".xml" || r.results_xml!=="BBR_"+key+".xml")
      throw Error("Mismatched buyback filenames or time zone");
    return [xml+"announcement/"+r.final_ann_xml,xml+"result/"+r.results_xml];
  });
  const dates=rows[1].operation_date+","+rows[0].operation_date;
  return {rows,urls:[api+"security_details?filter=operation_date:in:("+dates+")&sort=-operation_date&page%5Bsize%5D=100",...reports]};
}

// Treasury publishes a flat root followed by a bounded list of flat issues.
// Accept the complete document, without entity expansion, attributes or nested data.
function readXml(raw:string){
  const lines=raw.trim().split(/\r?\n/).map(l=>l.trim());
  if(lines.shift()!=="<buyback>" || lines.pop()!=="</buyback>")throw Error("Incomplete Treasury XML");
  const main:Data=Object.create(null),securities:Data[]=[];
  let current=main;
  for(const line of lines){
    if(line==="<securityDetails>" && current===main && securities.length<100) {
      current=Object.create(null);
      securities.push(current);
      continue;
    }
    if(line==="</securityDetails>" && current!==main) {current=main;continue;}
    const field=/^<([A-Za-z][A-Za-z0-9]{1,60})(?:\/>|>([^<>&]{1,256})<\/\1>)$/.exec(line);
    if(!field || (current===main && securities.length>0) || Object.hasOwn(current,field[1]))
      throw Error("Unrecognized or repeated Treasury XML field");
    current[field[1]]=field[2]??"";
  }
  if(current!==main || !securities.length)throw Error("Incomplete Treasury issue list");
  return {main,securities};
}
function integer(s:string){
  if(!/^(?:0|[1-9]\d{0,13})$/.test(s))throw Error("Unexpected unit in Treasury totals");
  return Number(s);
}
function check(r:Data,details:Data[],final:string,results:string):Buyback{
  const {main:a,securities:eligible}=readXml(final);
  const {main:b,securities:accepted}=readXml(results);
  const date=r.operation_date;
  if(a.announcementType!=="Final" || a.operationStatus!=="Released" || b.operationStatus!=="Results" ||
     a.resultsXML!=="" || b.resultsXML!==r.results_xml || a.numberIssuesAccepted!=="" ||
     a.totalParAmountOffered!=="" || a.totalParAmountAccepted!=="" ||
     b.numberIssuesAccepted!==r.nbr_issues_accepted || b.totalParAmountOffered+".00"!==r.total_par_amt_offered ||
     b.totalParAmountAccepted+".00"!==r.total_par_amt_accepted || details.length!==eligible.length ||
     eligible.length!==accepted.length || a.maturityDateRangeBegin!==b.maturityDateRangeBegin ||
     a.maturityDateRangeEnd!==b.maturityDateRangeEnd)throw Error("Inconsistent final buyback or totals");
  for(const s of [a,b]){
    if(!clock(date,s.announcementDTM,"110000") || !clock(date,s.operationStartDTM,"134000") ||
       !clock(date,s.operationCloseDTM,"140000") || s.settlementDT!==r.settlement_date ||
       s.finalAnnouncementXML!==r.final_ann_xml || s.numberIssuesEligible!==String(details.length) ||
       s.numberIssuesEligible!==r.nbr_issues_eligible || s.maxParAmountRedeemed!==r.max_par_amt_redeemed ||
       s.minOfferAmountAndMultiples!=="1000000" || !day(s.maturityDateRangeBegin) || !day(s.maturityDateRangeEnd))
      throw Error("Unexpected Treasury announcement or settlement");
  }
  const issues=new Map(details.map(s=>[s.cusip_nbr,s]));
  if(issues.size!==details.length)throw Error("Duplicate buyback issue");
  let par=0,count=0;
  for(const [i,s] of eligible.entries()){
    const t=accepted[i],d=issues.get(s.cusipNumber);
    if(!d || !/^9128[A-Z0-9]{4}\d$/.test(s.cusipNumber) || t.cusipNumber!==s.cusipNumber ||
       d.operation_start_time_est!==r.operation_start_time_est || d.operation_date!==date ||
       !day(s.maturityDate) || s.maturityDate<b.maturityDateRangeBegin || s.maturityDate>b.maturityDateRangeEnd ||
       t.maturityDate!==s.maturityDate || d.maturity_date!==s.maturityDate || s.couponRate!==t.couponRate ||
       !/^\d{1,2}\.\d{3}$/.test(s.couponRate) || s.couponRate!==d.coupon_rate_pct || +s.couponRate<=0 ||
       s.parAmountAccepted!=="" || s.weightedAverageAcceptedPrice!=="" || t.parAmountAccepted+".00"!==d.par_amt_accepted)
      throw Error("Conflicting Treasury issue terms or par");
    const amount=integer(t.parAmountAccepted);
    const weighted=t.weightedAverageAcceptedPrice;
    if(amount%1_000_000!==0 || (amount>0 ?
       !/^\d{1,3}\.\d{3}$/.test(weighted) || +weighted<=0 || weighted!==d.weighted_avg_accepted_price :
       weighted!=="" || d.weighted_avg_accepted_price!=="null"))throw Error("Inconsistent accepted price or amount");
    if(amount>0)count++;
    par+=amount;
    issues.delete(s.cusipNumber);
  }
  if(issues.size!==0 || par!==integer(b.totalParAmountAccepted) || count!==integer(b.numberIssuesAccepted))
    throw Error("Buyback acceptance sums do not reconcile");
  return {date,settled:r.settlement_date,offered:integer(b.totalParAmountOffered),accepted:par,
    cap:integer(b.maxParAmountRedeemed),count,eligible:details.length};
}

export function parseBuybacks(files:BuybackFile[],cutoff:string) {
  const [index,...evidence]=files;
  const {rows,urls}=buybackPlan(index,cutoff);
  if(evidence.length!==urls.length)throw Error("Missing or extra Treasury evidence");
  const [page,...texts]=urls.map((url,i)=>contents(evidence[i],url,cutoff));
  const data=parseAPI(page,100);
  if(data.some(s=>!rows.some(r=>r.operation_date===s.operation_date)))
    throw Error("Unexpected Treasury security date");
  const result=rows.map((r,i)=>{
    const close=operationTime(r.operation_date,"140000");
    if([index,evidence[0],evidence[2*i+2]].some(f=>f.retrievedAt<=close) ||
        evidence[2*i+1].retrievedAt<operationTime(r.operation_date,"110000"))
      throw Error("Buyback evidence arrived before publication");
    return check(r,data.filter(s=>s.operation_date===r.operation_date),texts[2*i],texts[2*i+1]);
  });
  return buybackChange(result[1],result[0],{
    sha256:sha(JSON.stringify(files)),retrievedAt:files.map(s=>s.retrievedAt).sort().at(-1)!,
  },cutoff);
}

const target=(root:string,url:string)=>join(folder(root),sha(url)+".json");
const read=(root:string,url:string)=>readResearchReceipt<BuybackFile>(target(root,url));
export async function loadBuybacks(root:string,cutoff:string){
  const index=await read(root,buybackIndex(priorRegularDay(cutoff)));
  if(!index)return null;
  const {urls}=buybackPlan(index,cutoff);
  const files=await Promise.all(urls.map(u=>read(root,u)));
  if(files.some(s=>!s))throw Error("Missing complete long-bond receipts");
  return parseBuybacks([index,...files as BuybackFile[]],cutoff);
}
export async function collectBuybacks(root:string,fetcher:Fetcher=fetch,clock=now){
  const through=priorRegularDay(clock());
  let requests=0;
  const documents:BuybackFile[]=[];
  async function gather(url:string) {
    let file=await read(root,url);
    if(!file){
      const {bytes,retrievedAt,sha256}=await publicBytes(url,fetcher,100_000,url.endsWith("xml")?"application/xml,text/xml":"application/json");
      file={url,sha256,retrievedAt,text:new TextDecoder("utf-8",{fatal:true}).decode(bytes)};
      requests++;
      documents.push(file);
    }
    return file;
  }
  const index=await gather(buybackIndex(through));
  const {urls}=buybackPlan(index,clock());
  const files=[index];
  for(const url of urls)files.push(await gather(url));
  const signal=parseBuybacks(files,clock());
  if(documents.length)await durableDirectory(folder(root),0o700);
  // Commit the index last. A partial capture cannot masquerade as a ready pair.
  for(const file of documents.reverse())await durableJSON(target(root,file.url),file,true);
  return {status:"checked",through,requests,summary:signal.summary};
}
export async function verifyBuybackOriginals(root:string,signals:Signal[],cutoff:string){
  const rows=signals.filter(s=>s.id===BUYBACK_ID);
  if(!rows.length)return;
  if(rows.length!==1||!isDeepStrictEqual(rows[0],await loadBuybacks(root,cutoff)))
    throw Error("Buyback pair differs from Treasury originals");
}
