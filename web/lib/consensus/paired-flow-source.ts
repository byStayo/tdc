import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import conditions from "../../scripts/pair-flow-plan.json" with {type:"json"};
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { extendedResearchSession } from "./extended-research-calendar.ts";
import { digest } from "./history.ts";
import { flowWindow } from "./etf-flow-window.ts";
import { publicBytes, type Fetcher } from "./public-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";

export const pairPolicy=conditions;
export const rulesHash="bb0dbb308fcfcc63b464701fd092608d2c28efc0fbe17204e83bbde5e4b07ed7";
const licenseSha="ea6b301f55bee7cef002f6170d1672f626d10a1f84e162c403ae43fc3bbe3066";
const convention="ProShares prints a count that already holds its own day’s orders. Each change is valued at that count’s net asset value and dated the next trading day.";
const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
const fingerprint=(s:string)=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
const moment=(s:string)=>typeof s==="string"&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const date=(s:string)=>typeof s==="string"&&/^\d{4}-\d\d-\d\d$/.test(s)&&moment(s+"T00:00:00.000Z");
export const pairFolder=(root:string)=>join(root,".consensus/private-research/pair-flows-v1");
export const securities=pairPolicy.pairs.flatMap(p=>[
  {ticker:p.fund,issuer:p.issuer,series:p.series,category:p.fund==="TLT"?"Bonds":"Stocks",desk:"core"},
  ...[p.long,p.inverse].map(leg=>({ticker:leg.ticker,issuer:"ProShares",series:leg.series,category:null,desk:"leverage"}))
]);
type Company=(typeof securities)[number];
if(digest(pairPolicy)!==rulesHash)throw Error("Unrecognized paired flow definition");

const issuerPins:Record<string,string>={
  "DDM": "2607a15898a651e3351b3c887023d304da910402f3eda59d2ed170dd9852306a",
  "DXD": "86ffc4628e8b9c111a3406f839fd14b90ed13ba2b1ab3086f8ce9a75134db429",
  "QID": "b73a80b4ae62c18f56ccf1a14ff726aa3a2161b801c3d1d59a13bab492636e14",
  "QLD": "c492de11d5571c84613beca1e0dce4b1e657a68560b93a3e7d9fa46dd9b510f1",
  "SDS": "4c8ac9ec391404a59558c19768b05a098b8dfdb66d6d602b908e99064e55e43d",
  "SSO": "301f25d01fc1a2c9f975f40ea1e61d99d1c43a18e0954b2011d02ff1265d340b",
  "TBT": "a59bfbddc75a47e74b90c4398ebcce7fc3d3f7347427a9af8ae7f0b4296affea",
  "TWM": "7ca96deb09fc4ccba1d8ad95d94533e633ff884a30d3e85b362233183386ac2f",
  "UBT": "88feae7e9ab1e72c423f7a0f092325bc6188d62265713f50973f6ca36a6423c2",
  "UWM": "a8236bb788f083c44a09cc0c03fbfb46cbd7696b202e0eb1c966c8822f58aa29",
  "issuer-reports": "5d491f4c5d52dc41bb2a0b7e4afd77b193651e794b6fdff5f8db208d858ce3b4",
  "mapping": "b07f07401b8c732da8bac68acbfbadfb7dbdd14694640f05f2ac03d483b9b86a"
};
const filing=(leg:(typeof conditions.pairs)[number]["long"])=>
  "https://www.sec.gov/Archives/edgar/data/1174610/"+leg.accession.replaceAll("-","")+"/"+leg.doc;

// The ten approved 497K filings are immutable. Do not rediscover a pair from
// the ranking, symbol similarity or the sign of the observed results.
export async function issuerPairs(root:string,at:string){
  async function original(name:string,url:string) {
    const v=await readResearchReceipt<{url:string;record:string;sha256:string;capturedAt:string}>(
      join(pairFolder(root),"issuer",name+".json"));
    if(!v||v.url!==url||v.sha256!==issuerPins[name]||sha(v.record)!==v.sha256||!moment(v.capturedAt)||
        v.capturedAt<conditions.issuerFilingDay||v.capturedAt>at)throw Error("Recheck SEC source for "+name);
    return v.record;
  }
  const index=JSON.parse(await original("mapping","https://www.sec.gov/files/company_tickers_mf.json"));
  const filings=JSON.parse(await original("issuer-reports","https://data.sec.gov/submissions/CIK0001174610.json"));
  const recent=filings.filings.recent;
  if(!moment(at)||Number(filings.cik)!==1174610||index.fields.join()!=="cik,seriesId,classId,symbol")
    throw Error("Unverified ProShares filing directory");
  for(const row of conditions.pairs)for(const [i,leg] of [row.long,row.inverse].entries()){
    const j=recent.accessionNumber.indexOf(leg.accession);
    const matches=index.data.filter((r:unknown[])=>r[3]===leg.ticker);
    if(!isDeepStrictEqual(matches,[[1174610,leg.series,leg.shareClass,leg.ticker]])||j<0||
        recent.form[j]!=="497K"||recent.primaryDocument[j]!==leg.doc||recent.filingDate[j]!==conditions.issuerFilingDay)
      throw Error("Incorrect SEC identity for "+leg.ticker);
    const text=(await original(leg.ticker,filing(leg))).replace(/<[^>]+>/g," ").replace(/&amp;|&#38;/g,"&")
      .replace(/&#(?:160|174);|&nbsp;|&reg;|®/g," ").replace(/\s+/g," ");
    const objective="seeks daily investment results, before fees and expenses, that correspond to two times "+
      (i===0?"(2x)":"the inverse (-2x) of")+" the daily performance of the "+row.benchmark+" ";
    if(!text.includes(objective)||!new RegExp("\\b"+leg.ticker+"\\b").test(text))
      throw Error("The SEC daily objective did not reproduce for "+leg.ticker);
  }
  return digest(issuerPins);
}

type Row={d:string;flow:number|null;house:string;navDate:string|null;src:string;countDate?:string;
  held?:boolean|"base"|"unconfirmed";spanDays?:number;status?:string;spans?:boolean;spansSessions?:boolean;why?:string|null;
  split?:unknown;heartbeat?:unknown};
const keys=new Set(["d","flow","house","navDate","src","countDate","held","spanDays","status","spans","spansSessions","why","split","heartbeat"]);
export type PairSeries=Company&{asOf:string;url:string;at:string;sha256:string;daily:Row[]};
const address=(ticker:string)=>pairPolicy.source+ticker.toLowerCase()+".json";

function verifySeries(s:PairSeries,owner:Company,cutoff:string){
  if(!date(s.asOf)||!moment(s.at)||s.at>cutoff||!fingerprint(s.sha256)||s.url!==address(owner.ticker)||
      s.asOf>newYorkDate(s.at)||!extendedResearchSession(s.asOf)||extendedResearchSession(s.asOf)!.closeAt>=s.at||
      !isDeepStrictEqual({ticker:s.ticker,issuer:s.issuer,series:s.series,desk:s.desk,category:s.category},owner)||
      !Array.isArray(s.daily)||s.daily.length<1||s.daily.length>5000||s.daily.at(-1)?.d!==s.asOf)
    throw Error("Incomplete flow history for "+owner.ticker);
  let prior="";
  for(const v of s.daily){
    if(!v||Object.keys(v).some(k=>!keys.has(k))||!date(v.d)||v.d<=prior||v.d>s.asOf||
        (v.why!=null&&(typeof v.why!=="string"||v.why.length>300))||
        ("status" in v&&(typeof v.status!=="string"||!["ok","held","spans-sessions"].includes(v.status)))||
        ("spanDays" in v&&(!Number.isInteger(v.spanDays)||Number(v.spanDays)<=0))||
        ("held" in v&&typeof v.held!=="boolean"&&
          !((v.held==="base"||v.held==="unconfirmed")&&v.flow===null&&!!v.why))||
        (["spans","spansSessions"] as const).some(k=>k in v&&typeof v[k]!=="boolean")||
        ("heartbeat" in v&&typeof v.heartbeat!=="boolean")||
        ("split" in v&&(typeof v.split!=="number"||!Number.isFinite(v.split)||v.split<=0||v.split===1))||
        v.house!==owner.issuer||!["history","capture"].includes(v.src)||
        (v.navDate!==null&&(!date(v.navDate)||v.navDate>=v.d))||
        (owner.desk==="leverage"?v.countDate!==v.navDate:"countDate" in v)||
        (v.flow!==null&&!Number.isSafeInteger(v.flow)))
      throw Error("Check dated ETFIQ fields for "+owner.ticker+" on "+(v?.d??"unknown"));
    prior=v.d;
  }
}

export function flowProjection(owner:Company,body:string,at:string):PairSeries{
  const d=JSON.parse(body);
  if(d?.ticker!==owner.ticker||d.seriesId!==owner.series||d.schemaVersion!==3||d.coverage!=="daily"||
      d.issuer!==owner.issuer||d.desk!==owner.desk||d.category!==owner.category||
      d.cite?.publisher!=="ETFIQ"||d.cite.class!=="ETFIQ-computed"||d.cite.license!==conditions.license||
      d.cite.license_text!==conditions.citation||d.cite.page!==conditions.page+owner.ticker.toLowerCase()||
      d.cite.methodology!==conditions.methodology||d.cite.as_of!==d.asOf)
    throw Error("Check ETFIQ identity or attribution for "+owner.ticker);
  // The enclosing response can include issuer net assets. Keep only the
  // labelled computed rows and their provenance. No NAV levels or holdings.
  const series={...owner,at,url:address(owner.ticker),sha256:sha(body),asOf:d.asOf,daily:d.daily as Row[]};
  verifySeries(series,owner,at);
  return series;
}

export function oneDay(series:PairSeries,day:string,nav:string){
  const row=series.daily.find(r=>r.d===day);
  if(!row||row.navDate!==nav||series.daily.filter(r=>r.navDate===nav).length!==1||
      (series.desk==="leverage"&&row.countDate!==nav)||row.house!==series.issuer||
      !Number.isSafeInteger(row.flow)||"split" in row||"heartbeat" in row||
      ["held","spans","spansSessions"].some(k=>k in row&&row[k as keyof Row]!==false)||
      ("status" in row&&row.status!=="ok")||("spanDays" in row&&row.spanDays!==1)||
      (row.why!=null&&row.why!==""))return null;
  return row.flow as number;
}

function policyText(html:string){
  const main=html.match(/<main[^>]*>([\s\S]*?)<\/main>/)?.[1];
  if(!main)throw Error("Missing published terms");
  return main.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().split(" Copy and cite ")[0];
}
export { licenseSha as etfiqLicenseSha, policyText as etfiqPolicyText };
type Permit={license:string;at:string;methodology:string;through:string};
type Delivery={version:string;issuers:string;grant:Permit;series:PairSeries[]};
export type FlowPacket={data:Delivery;sha256:string};
function verify(packet:FlowPacket,issuers:string,cutoff:string) {
  const {data:v,sha256}=packet;
  if(!v||v.version!==rulesHash||v.issuers!==issuers||!moment(cutoff)||digest(v)!==sha256||
     !moment(v.grant.at)||!moment(v.grant.through)||v.grant.at>v.grant.through||
     v.grant.license!==licenseSha||!fingerprint(v.grant.methodology)||v.series.length!==securities.length)
    throw Error("Unverified paired flow packet");
  let last=v.grant.through;
  for(const [i,s] of v.series.entries()){
    verifySeries(s,securities[i],cutoff);
    if(s.at<last||s.at>cutoff||Date.parse(s.at)-Date.parse(v.grant.at)>180_000||
        newYorkDate(v.grant.at)!==newYorkDate(s.at))throw Error("Inconsistent paired flow timing");
    last=s.at;
  }
  return packet;
}

function receipt(root:string,key:string) {
  if(key!=="prelaunch"&&!date(key))throw Error("Invalid capture day");
  return join(pairFolder(root),"captures",key+".json");
}

export async function readPairs(root:string,key:string,cutoff:string) {
  const v=await readResearchReceipt<FlowPacket>(receipt(root,key));
  if(!v)return null;
  if(key!=="prelaunch"&&newYorkDate(v.data.grant.at)!==key)throw Error("Mixed ETFIQ capture dates");
  return verify(v,await issuerPairs(root,cutoff),cutoff);
}

/** Only run under the host publication lock. First complete delivery wins. */
export async function collectPairs(root:string,key:string,fetcher:Fetcher=fetch) {
  const start=new Date().toISOString();
  const saved=await readPairs(root,key,start);
  if(saved)return saved;
  if(key!==pairWindow(start)?.target)throw Error("Cannot collect a past or sealed flow window");
  const issuers=await issuerPairs(root,start);
  const deadline=AbortSignal.timeout(65_000);
  let count=0;
  async function get(url:string){
    if(count++>0)await pause(525,undefined,{signal:deadline});
    const {bytes,sha256,retrievedAt}=await publicBytes(url,(u,opts)=>fetcher(u,{...opts,signal:deadline}),900_000);
    return {body:new TextDecoder("utf-8",{fatal:true}).decode(bytes),at:retrievedAt,sha256};
  }
  const a=await get(conditions.license);
  if(sha(policyText(a.body))!==licenseSha)throw Error("Review the updated ETFIQ terms");
  const b=await get(conditions.methodology);
  if(!policyText(b.body).includes(convention))throw Error("Review ETFIQ timing rules");
  const grant={license:licenseSha,at:a.at,methodology:b.sha256,through:b.at};
  const series:PairSeries[]=[];
  for(const s of securities){
    const r=await get(address(s.ticker));
    const chosen=flowProjection(s,r.body,r.at);
    if(chosen.sha256!==r.sha256)throw Error("Recheck flow file encoding");
    series.push(chosen);
  }
  const data={version:rulesHash,issuers,grant,series};
  const record=verify({data,sha256:digest(data)},issuers,new Date().toISOString());
  pairAvailability(record,new Date().toISOString());
  const path=receipt(root,key);
  await durableDirectory(join(pairFolder(root),"captures"),0o700);
  await durableJSON(path,record,true);
  return record;
}

/** Isolate next-opening coverage from the historical study. There is no
 * alternative lag, daily predictor, score or dependency in the live engine. */
export function pairWindow(cutoff:string){
  const key=newYorkDate(cutoff);
  const match=flowWindow(cutoff);
  if(!match||match.target!==key||match.closed>=cutoff)return null;
  for(const date of [match.nav,match.count,match.update,match.target]){
    const c=extendedResearchSession(date);
    if(!c||Date.parse(c.closeAt)-Date.parse(c.openAt)!==390*60_000)return null;
  }
  return match;
}

export function pairAvailability(record:FlowPacket,asOf:string){
  const match=pairWindow(asOf);
  if(!match||record.data.grant.at<match.closed||record.data.series.some(s=>s.at>asOf)||
      newYorkDate(record.data.grant.at)!==match.target)
    throw Error("The fund delivery does not belong to this opening");
  const {series}=record.data;
  const status=conditions.pairs.map((pair,i)=>{
    const legs=series.slice(3*i,3*i+3);
    if(legs.length!==3||legs.map(s=>s.ticker).join()!==[pair.fund,pair.long.ticker,pair.inverse.ticker].join())
      throw Error("Unmatched flow instruments");
    const ok=legs.map(s=>oneDay(s,match.count,match.nav)!==null);
    return {fund:pair.fund,direct:ok[0],long:ok[1],inverse:ok[2]};
  });
  const pairs=status.filter(f=>f.long&&f.inverse).length;
  const complete=status.filter(f=>f.direct&&f.long&&f.inverse).length;
  return {day:match.target,effective:match.count,orders:match.nav,pairs,complete,status};
}
