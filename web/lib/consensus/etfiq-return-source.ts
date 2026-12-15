import {createHash} from "node:crypto";
import {join} from "node:path";
import {setTimeout as pause} from "node:timers/promises";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {digest} from "./history.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {etfiqLicenseSha,etfiqPolicyText,issuerPairs,pairPolicy,rulesHash} from "./paired-flow-source.ts";
import {comparePath,earlierChart,monthDates,monthlyPath,validReturns,type ReturnSeries} from "./etfiq-return-review.ts";
import {readChartEvidence,type ChartEvidence} from "./regular-chart-source.ts";
import {regularChartExpiry} from "./regular-chart.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {RANGE_FUNDS,rangeInstant,type RangeFund} from "./regular-session-range.ts";

export const returnFeed="https://etfiq.com/data/leverage.json";
export const leverageMethod="https://etfiq.com/methodology/leverage";
export const returnCredit="ETFIQ (etfiq.com) · Leveraged and inverse ETFs";
export const computedNotice="Only the numbers in etfiq_fields are ETFIQ's, free to use with attribution: ETFIQ (etfiq.com). Every other number stays under its owner's terms: issuer_fields as the issuer published them, vendor_fields from an end-of-day data vendor.";
const method="etfiq-reset-check-v1";
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const now=()=>new Date().toISOString();
const stamp=(s:string)=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
const folder=(root:string)=>join(root,".consensus/private-research",method);
const sources=[pairPolicy.license,leverageMethod,returnFeed];
const receipt=(root:string,day:string)=>join(folder(root),day+".json");

export function projectMonth(body:string,through:string):ReturnSeries{
  const d=JSON.parse(body);
  const c=d?.cite, from=monthDates(through)[0];
  if(d?.asOf!==through||c?.publisher!=="ETFIQ"||c.as_of!==through||c.page!=="https://etfiq.com/leverage/"||
     c.class!=="mixed"||c.license!==pairPolicy.license||c.methodology!==leverageMethod||c.license_text!==computedNotice||
     !Array.isArray(c.etfiq_fields)||!c.etfiq_fields.includes("windows")||
     ![c.issuer_fields,c.vendor_fields].every(x=>Array.isArray(x)&&!x.includes("windows"))||
     !Array.isArray(d.funds)||d.funds.length>5000)throw Error("Check ETFIQ date, identity or licence");
  const rows=RANGE_FUNDS.map((fund,i)=>{
    const pair=pairPolicy.pairs[i];
    if(pair.fund!==fund)throw Error("Fund order differs from the SEC comparison");
    const [positive,negative]=[pair.long,pair.inverse].map((leg,j)=>{
      const candidates=d.funds.filter((r:{ticker:string})=>r?.ticker===leg.ticker);
      const r=candidates[0], v=r?.windows?.["1M"], factor=j===0?2:-2;
      if(candidates.length!==1||r.seriesId!==leg.series||r.asOf!==through||r.issuer!=="ProShares"||
        r.factor!==factor||r.direction!==(j?"inverse":"long")||r.under!==fund||r.wrapper!=="fund"||
        r.group!==fund+(j?"|-2":"|+2")||r.quoted!=="exchange"||
        v?.from!==from||v.to!==through||v.days!==30||!Number.isFinite(v.statedRaw)||
        !Number.isFinite(v.bench)||!Number.isFinite(v.ideal)||Math.abs(factor*v.bench-v.statedRaw)>0.00000002)
        throw Error("Review objective, calendar and computed return for "+leg.ticker);
      return {benchmark:v.bench as number,ideal:v.ideal as number};
    });
    const row={fund,benchmark:positive.benchmark,long:positive.ideal,inverse:negative.ideal};
    if(positive.benchmark!==negative.benchmark||!validReturns(row))throw Error("Different benchmark histories for "+fund);
    return row;
  });
  // Do not retain price, lastDistribution or the full mixed-licence files.
  return {from,through,rows};
}

type Source={url:string;sha256:string;at:string};
type Inputs={method:string;rules:string;issuers:string;license:string;sources:Source[];series:ReturnSeries};
export type ReturnReceipt={data:Inputs;sha256:string};
export function checkMonthReceipt(record:ReturnReceipt,through:string,asOf:string,issuers:string){
  const d=record.data;
  if(!rangeInstant(asOf)||digest(d)!==record.sha256||d?.method!==method||d.rules!==rulesHash||
    !stamp(issuers)||d.issuers!==issuers||d.license!==etfiqLicenseSha||
    d.series?.from!==monthDates(through)[0]||d.series.through!==through||
    !Array.isArray(d.series.rows)||d.series.rows.length!==5||
    d.series.rows.some((r,i)=>!validReturns(r)||r.fund!==RANGE_FUNDS[i])||
    !Array.isArray(d.sources)||d.sources.length!==3||
    !d.sources.every((s,i)=>s.url===sources[i]&&stamp(s.sha256)&&rangeInstant(s.at)&&
      priorRegularDay(s.at)===through&&s.at<regularChartExpiry(through)&&s.at<=asOf&&(!i||s.at>=d.sources[i-1].at))||
    Date.parse(d.sources[2].at)-Date.parse(d.sources[0].at)>90_000)
    throw Error("Recheck the ETFIQ return receipt");
  return record;
}

export async function readMonth(root:string,through:string,cutoff:string) {
  monthDates(through);
  const data=await readResearchReceipt<ReturnReceipt>(receipt(root,through));
  return data?checkMonthReceipt(data,through,cutoff,await issuerPairs(root,cutoff)):null;
}

// Must be called under the existing publication lock. No account, retry,
// quote endpoint, second receipt or network fallback during offline replay.
export async function collectMonth(root:string,fetcher:Fetcher=fetch){
  const start=now(), day=priorRegularDay(start);
  const prior=await readMonth(root,day,start);
  if(prior)return prior;
  if(start>=regularChartExpiry(day))throw Error("Review the previous session before the next close");
  const issuers=await issuerPairs(root,start);
  const signal=AbortSignal.timeout(30_000), proof:Source[]=[];
  async function load(url:string,limit:number){
    if(proof.length)await pause(600,undefined,{signal});
    const response=await publicBytes(url,(u,o)=>fetcher(u,{...o,signal}),limit);
    const text=new TextDecoder("utf-8",{fatal:true}).decode(response.bytes);
    if(hash(text)!==response.sha256)throw Error("File encoding changed");
    proof.push({url,sha256:response.sha256,at:response.retrievedAt});
    return text;
  }
  if(hash(etfiqPolicyText(await load(sources[0],500_000)))!==etfiqLicenseSha)throw Error("Review ETFIQ licence");
  const methodText=etfiqPolicyText(await load(sources[1],650_000));
  for(const statement of ["Tiingo end-of-day Split and distribution adjusted closes for the fund and for its underlying",
    "Total return with distributions reinvested, from adjusted closes",
    "The stated multiple applied to each day’s move in the underlying and compounded over the window"])
    if(!methodText.includes(statement))throw Error("Check ETFIQ daily reset method");
  const series=projectMonth(await load(returnFeed,4_000_000),day);
  const data={method,rules:rulesHash,issuers,license:etfiqLicenseSha,sources:proof,series};
  const record=checkMonthReceipt({data,sha256:digest(data)},day,now(),issuers);
  await durableDirectory(folder(root),0o700);
  await durableJSON(receipt(root,day),record,true);
  return record;
}

function byFund(rows:ChartEvidence[],fund:RangeFund) {
  const matches=rows.filter(r=>r.signal.instruments.length===1&&r.signal.instruments[0]===fund);
  if(matches.length>1)throw Error("Duplicate chart for "+fund);
  return matches[0];
}

// Use a fixed cutoff for prior slices, including during a later offline replay.
// No extrapolation from a newer chart, no baseline or forecast outcomes.
export async function reviewMonth(root:string,day:string,at:string) {
  const record=await readMonth(root,day,at);
  if(!record)return null;
  const {from,through,rows}=record.data.series;
  const previous=earlierChart(monthDates(through));
  const cutoff=(d:string)=>new Date(Math.min(Date.parse(at),Date.parse(regularChartExpiry(d))-1)).toISOString();
  if(priorRegularDay(cutoff(day))!==through)throw Error("Unexpected monthly replay cutoff");
  const current=await readChartEvidence(root,cutoff(day));
  const prior=previous?await readChartEvidence(root,cutoff(previous)):[];
  const checks=rows.map(row=>{
    const latest=byFund(current,row.fund), old=byFund(prior,row.fund);
    if(!latest)return {fund:row.fund,missing:"latest chart" as const};
    const path=monthlyPath(day,latest,old);
    if(!path)return {fund:row.fund,missing:"earlier chart" as const};
    return {...comparePath(row,path),charts:[latest,...(old?[old]:[])].map(c=>c.signal.source.sha256)};
  });
  return {provider:returnCredit,reference:record.sha256,at:record.data.sources[2].at,from,through,
    reviewed:checks.filter(c=>!c.missing).length,matched:checks.filter(c=>!c.missing&&c.all).length,checks};
}

export async function prepareReturnCheck(root:string,day:string|null){
  if(!day||day!==priorRegularDay(now()))return {status:"awaiting_verified_charts"};
  try{
    const file=await collectMonth(root);
    if(file.data.series.through!==day)return {status:"changed_session"};
  }catch{return {status:"check_etfiq_file_or_terms"};}
  try{
    const r=await reviewMonth(root,day,now());
    return r?{status:r.reviewed<5?"incomplete":r.matched===5?"matched":"differences",
      source:r.provider,through:r.through,reviewed:r.reviewed,matched:r.matched,reference:r.reference}
      : {status:"missing_receipt"};
  }catch{return {status:"check_original_charts"};}
}
