import {isDeepStrictEqual} from "node:util";
import {rangeInstant} from "./regular-session-range.ts";
import type {Signal,Snapshot} from "./types.ts";

export const JGB_ID="japan-20-30-year-yields";
export const JGB_URL="https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/jgbcme.csv";
export const JGB_JA_URL="https://www.mof.go.jp/jgbs/reference/interest_rate/jgbcm.csv";
const day=86_400_000;
const holidays=new Set([
  "2026-11-03","2026-11-23","2026-12-31",
  "2027-01-01","2027-01-02","2027-01-03","2027-01-11","2027-02-11","2027-02-23","2027-03-21","2027-03-22",
  "2027-04-29","2027-05-03","2027-05-04","2027-05-05","2027-07-19","2027-08-11","2027-09-20","2027-09-23",
  "2027-10-11","2027-11-03","2027-11-23","2027-12-31",
]);
export function tokyoBusiness(d:string) {
  if(!/^\d{4}-\d\d-\d\d$/.test(d) || d<"2026-11-01" || d>"2027-12-31" ||
      !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0,10)!==d)
    throw Error("Date is outside the checked Bank of Japan calendar");
  return ![0,6].includes(new Date(d).getUTCDay()) && !holidays.has(d);
}
const add=(d:string,n:number)=>new Date(Date.parse(d)+n*day).toISOString().slice(0,10);
export function adjacentTokyo(date:string,step:-1|1){
  for(let n=1;n<=10;n++){
    const target=add(date,n*step);
    if(tokyoBusiness(target))return target;
  }
  throw Error("Missing Japanese trading day");
}

// The 15:00 Tokyo close is normally released around 09:30 on the following
// Tokyo business day. The publisher must also have both originals in hand.
export function dueJapan(at:string) {
  if(!rangeInstant(at))throw Error("Unknown Japan collection time");
  let release=at.slice(0,10);
  if(!tokyoBusiness(release) || at<release+"T00:30:00.000Z")release=adjacentTokyo(release,-1);
  const latest=adjacentTokyo(release,-1);
  return {latest,prior:adjacentTokyo(latest,-1),scheduled:release+"T00:30:00.000Z",
    next:adjacentTokyo(release,1)+"T00:30:00.000Z"};
}

type Term={date:string;twenty:number;thirty:number};
const bp=(n:number)=>Number((n*100).toFixed(2)) || 0;
const fixed=(n:number)=>n.toFixed(3)+"%";
const yieldValue=(n:number)=>Number.isFinite(n)&&n>=-10&&n<=25&&Number(n.toFixed(3))===n;
export function japanLongBonds(a:Term,b:Term,stamp:{retrievedAt:string;sha256:string},cutoff:string):Signal{
  const {latest,prior,scheduled,next}=dueJapan(cutoff);
  if(a.date!==prior || b.date!==latest || ![a.twenty,a.thirty,b.twenty,b.thirty].every(yieldValue) ||
      !rangeInstant(stamp.retrievedAt) || stamp.retrievedAt>cutoff || stamp.retrievedAt<scheduled ||
      !/^[0-9a-f]{64}$/.test(stamp.sha256))throw Error("Inconsistent long-end Japan release");
  const values=(r:Term)=>[
    {label:"20-year yield",value:r.twenty,unit:"%",date:r.date},
    {label:"30-year yield",value:r.thirty,unit:"%",date:r.date},
  ];
  const spread=bp(b.thirty-b.twenty);
  const move=bp((b.twenty+b.thirty-a.twenty-a.thirty)/2);
  const observedAt=latest+"T06:00:00.000Z";
  return {id:JGB_ID,family:"international",title:"Japan · Long-term government yields",shortLabel:"Japan long yields",
    instruments:["TLT"],directionalInstruments:[],status:"available",scores:{daily:null,weekly:null,monthly:null},
    unit:"bp",series:[{date:latest,value:move}],
    metrics:[...values(a),...values(b),{label:"30-year minus 20-year yield",value:spread,unit:"bp",date:latest}],
    staleAfterDays:(Date.parse(next)-Date.parse(observedAt)-1)/day,
    summary:"From "+prior+" to "+latest+", Japan’s 20-year yield moved from "+fixed(a.twenty)+" to "+fixed(b.twenty)+
      " and the 30-year yield from "+fixed(a.thirty)+" to "+fixed(b.thirty)+".",
    methodology:"Match the Ministry of Finance’s English and Japanese tables. Average changes in the two constant-maturity yields, in basis points. The reference time is 3 p.m. in Tokyo. The next business day’s release and the actual capture must both precede use.",
    limitation:"These are Japanese government yields. They measure overseas rate conditions at long maturities. TLT holds U.S. Treasuries. Currency costs, market hours and monetary policy differ.",
    source:{name:"Japan Ministry of Finance · Government bond yields",url:JGB_URL,observedAt,releasedAt:null,
      ...stamp,frequency:"Tokyo business days",
      attribution:"Ministry of Finance, Japan. The Daily Consensus selected maturities and computed changes and spreads.",
      usage:"Numerical tables under Japan’s Public Data License 1.0. https://www.digital.go.jp/en/resources/open_data/public_data_license_v1.0"},
  };
}
export function validateJapanLongBonds(signals:Signal[],cutoff:string){
  const rows=signals.filter(s=>s.id===JGB_ID || s.source.url===JGB_URL || s.source.url===JGB_JA_URL);
  if(!rows.length)return;
  const row=rows[0];
  if(rows.length!==1 || row.metrics.length!==5)throw Error("Incomplete or repeated long-bond reference");
  const at=(i:number)=>({date:row.metrics[i].date,twenty:row.metrics[i].value,thirty:row.metrics[i+1].value});
  if(!isDeepStrictEqual(row,japanLongBonds(at(0),at(2),
    {retrievedAt:row.source.retrievedAt,sha256:row.source.sha256!},cutoff)))throw Error("Different government bond reference");
}
export function replaceJapanLongBonds(snapshot:Snapshot,row:Signal|null){
  if(row && row.id!==JGB_ID)throw Error("Unexpected Japan rate measure");
  const signals=[...snapshot.signals.filter(s=>s.id!==JGB_ID),...(row?[row]:[])];
  validateJapanLongBonds(signals,snapshot.cutoff);
  return {...snapshot,signals,sourcesAttempted:snapshot.sourcesAttempted+1};
}
