/** Reconstruction of Diercks, Katz and Wright's FOMC releases. Research only.
 * Never import in the publisher or treat a later vintage as a morning receipt. */
import {createHash} from "node:crypto";
import {publicDate} from "../public-normalization.ts";
import {extendedResearchSessions} from "./extended-research-calendar.ts";
import type {NominalCurve} from "./treasury-rate-risk.ts";

const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const base="https://kalshi-and-the-rise-of-macro-markets.s3.amazonaws.com/";
const originals=[
  ["daily_distribution_data/wide/daily_distributions_fed_levels.csv","2026-12-15T05:09:14.000Z",
    "748f728d0d4733b0dfacfc3a75178ddc48b3f87183c1e2d4936b972b97c3ad05"],
  ["daily_moments_data/daily_moments_fed_levels.csv","2026-12-15T05:09:17.000Z",
    "dd26d4a471a8250269249dac4a1679e97edce99682e4dc7f98fa37f2f6950d9e"]
] as const;
const strikes=[...Array.from({length:27},(_,i)=>i/4),-.25];
const monthCodes="JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
const headers=[
  "date,contract_preamble,volume,"+strikes.join(","),
  "date,contract_preamble,expiry_date,daily_volume,mean,median,mode,skewness,kurtosis,variance"
];
export const fedDesign="a1b48b3e7671105429311de711e6c4ae6f99556ae382ffc1fb994db1ad401c53";
export const selectionHash="7198ddb9c7b8016caa62f7bd6f87b1348d7e655ddf1ee4a0db635524fc98fda9";
export const researchDays=Object.freeze(extendedResearchSessions("2022-01-03","2026-11-02"));
export type FedRelease={url:string;modified:string;retrievedAt:string;sha256:string;text:string};
type Reading={contract:string;month:string;volume:number;mean:number};
type Panel=Map<string,Reading[]>;
export type FedCase={i:number;target:string;contract:string;earlier:string;later:string;yieldChange:number;easing:number};

function decimal(v:string) {
  if(!/^-?\d+(?:\.\d+)?$/.test(v) || !Number.isFinite(Number(v)))throw Error("Unexpected research number");
  return Number(v);
}
export function fedObservation(row:string[],moments:string[]){
  const [date,contract,volume,...fields]=row;
  const label=/^(?:KX)?FED-(\d\d)([A-Z]{3})$/.exec(contract);
  const index=label?monthCodes.indexOf(label[2]):-1;
  if(!label || index<0 || fields.length!==strikes.length || publicDate(date)!==date || date.length!==10 ||
    moments.length!==10 || moments[0]!==date || moments[1]!==contract ||
    decimal(volume)<0 || decimal(volume)!==decimal(moments[3])) throw Error("Unmatched dated Fed market");
  // Missing pivot slots are absent from the support. A blank field is a source error.
  let total=0,numerator=0;
  for(const [i,field] of fields.entries()){
    if(field==="NA")continue;
    const weight=decimal(field);
    if(weight<0 || weight>100)throw Error("Invalid probability weight");
    total+=weight;
    numerator+=weight*strikes[i];
  }
  if(Math.abs(total-100)>1e-6)throw Error("Wrong mass in Fed market");
  const mean=numerator/total+.125;
  if(Math.abs(mean-decimal(moments[4]))>1e-7)throw Error("Fed mean differs from distribution");
  // moments[2] is derived using the final trade and is intentionally ignored.
  return {contract,month:"20"+label[1]+"-"+String(index+1).padStart(2,"0"),volume:decimal(volume),mean};
}

export function fedPanel(files:FedRelease[]):Panel{
  if(files.length!==2)throw Error("Two research originals required");
  const [prices,moments]=files.map(({url,modified,retrievedAt,sha256,text},i)=>{
    const [path,stamp,pin]=originals[i];
    if(url!==base+path || modified!==stamp || retrievedAt<modified || !retrievedAt.startsWith("2026-12-15T") ||
      new Date(retrievedAt).toISOString()!==retrievedAt || retrievedAt>new Date().toISOString() ||
      sha256!==pin || hash(text)!==pin)throw Error("Unrecognized research original");
    const [header,...rows]=text.trimEnd().split("\n");
    if(header!==headers[i] || rows.length!==7238)throw Error("Wrong release layout");
    return rows.map(s=>s.split(","));
  });
  const panel:Panel=new Map();
  for(const [i,r] of prices.entries()){
    const reading=fedObservation(r,moments[i]),date=r[0],bucket=panel.get(date)??[];
    if(bucket.some(p=>p.contract===reading.contract)||i>0&&prices[i-1][0]>date)throw Error("Repeated or unsorted market");
    bucket.push(reading);
    panel.set(date,bucket);
  }
  return panel;
}

/** Choose the earlier listing first. A later missing quote cannot change the question. */
export function policyPair(target:string,first:readonly Reading[],second:readonly Reading[]){
  const possible=first.filter(p=>p.month>target.slice(0,7)).sort((a,b)=>a.month.localeCompare(b.month));
  const before=possible[0];
  if(!before || possible[1]?.month===before.month || !(before.volume>0))return null;
  const matches=second.filter(p=>p.contract===before.contract && p.month===before.month);
  if(matches.length!==1 || !(matches[0].volume>0))return null;
  return {contract:before.contract,easing:100*(before.mean-matches[0].mean)};
}

export function fedCases(files:FedRelease[],levels:NominalCurve[]){
  const panel=fedPanel(files);
  if(levels.length!==1208 || hash(JSON.stringify(levels))!=="a79c7d0ad71a5840f8ac5726a593be5c903939051ada6f8cf5422b9697f797b5" ||
      researchDays.length!==1213)throw Error("Different curve or exchange calendar");
  const yields=new Map(levels.map(([d,two])=>[d,two]));
  const rows=researchDays.flatMap((target,i)=>{
    if(i<21)return [];
    const earlier=researchDays[i-3],later=researchDays[i-2];
    const y0=yields.get(earlier),y1=yields.get(later);
    if(y0===undefined||y1===undefined)return [];
    const pair=policyPair(target,panel.get(earlier)??[],panel.get(later)??[]);
    if(!pair)return [];
    return [{i,target,earlier,later,yieldChange:y1-y0,...pair}];
  });
  if(rows.length!==1085 || rows[425].target!=="2023-11-02" ||
    hash(JSON.stringify(rows.map(r=>[r.target,r.contract])))!==selectionHash)throw Error("Different Fed selection");
  return rows;
}
