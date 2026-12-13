import {createHash} from "node:crypto";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {
  adjacentTokyo,dueJapan,japanLongBonds,JGB_ID,JGB_JA_URL,JGB_URL,tokyoBusiness,
} from "./japan-long-bonds.ts";
import {publicBytes,type Fetcher} from "./public-source.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import type {Signal} from "./types.ts";

export const japanArchive=[
  "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/historical/jgbcme_all.csv",
  "https://www.mof.go.jp/jgbs/reference/interest_rate/data/jgbcm_all.csv",
] as const;
const directory=(root:string)=>join(root,".consensus/private-japan-long-bonds/v1");
const sha=(s:string|Buffer)=>createHash("sha256").update(s).digest("hex");
const urls=(history:boolean)=>history?japanArchive:[JGB_URL,JGB_JA_URL];
const maturities=[1,2,3,4,5,6,7,8,9,10,15,20,25,30,40];
export type JapanFile={url:string;raw:string;sha256:string;retrievedAt:string};
const instant=()=>new Date().toISOString();
const stamp=(files:JapanFile[])=>({sha256:sha(JSON.stringify(files)),
  retrievedAt:files.map(r=>r.retrievedAt).sort().at(-1)!});
const two=(n:number)=>String(n).padStart(2,"0");
const months="January February March April May June July August September October November December".split(" ");

function lines(file:JapanFile,language:number,history:boolean,cutoff:string){
  if(!rangeInstant(cutoff) || !file || file.url!==urls(history)[language] ||
      !rangeInstant(file.retrievedAt) || file.retrievedAt>cutoff || typeof file.raw!=="string" ||
      file.raw.length>(history?2_000_000:24_000)) throw Error("Wrong Japanese yield source or date");
  const bytes=Buffer.from(file.raw,"base64");
  if(file.sha256!==sha(bytes) || bytes.toString("base64")!==file.raw)throw Error("Japanese yield original was changed");
  const rows=new TextDecoder("shift_jis",{fatal:true}).decode(bytes).trim().split(/\r?\n/);
  const title=rows.shift(),header=rows.shift(),jp=language===1;
  if(header!==[jp?"基準日":"Date",...maturities.map(m=>m+(jp?"年":"Y"))].join(","))
    throw Error("Unexpected Japanese maturity columns");
  if(!history){
    if(!rows.pop()?.includes(jp?"※最新のcsv":"※If you cannot download") || rows.pop()!==",".repeat(15))
      throw Error("Missing Japanese monthly footer");
  }
  if(!rows.length || rows.length>(history?18_000:23))throw Error("Unexpected yield table length");
  return {title,rows};
}

export function readJapanPair(files:JapanFile[],history:boolean,cutoff:string) {
  if(files.length!==2) throw Error("Both Ministry publications are required");
  const [en,ja]=files.map((f,i)=>lines(f,i,history,cutoff));
  if(en.rows.length!==ja.rows.length) throw Error("Inconsistent Japanese source vintages");
  let prior="";
  const output=[];
  for(const [i,line] of en.rows.entries()){
    const [s,...fields]=line.split(",");
    const [local,...reference]=ja.rows[i].split(",");
    const [y,m,d]=s.split("/").map(Number),date=y+"-"+two(m)+"-"+two(d);
    const era=date<"1989-01-08"?"S"+(y-1925):date<"2019-05-01"?"H"+(y-1988):"R"+(y-2018);
    if(s!==y+"/"+m+"/"+d || local!==era+"."+m+"."+d || !Number.isFinite(Date.parse(date)) ||
       new Date(date).toISOString().slice(0,10)!==date || date<=prior || fields.length!==15 ||
       fields.join(",")!==reference.join(",") || fields.some(v=>
         !(v==="-" && date<"2022-01-01") && (!/^-?\d{1,2}(?:\.\d{1,3})?$/.test(v) || +v< -10 || +v>25)))
      throw Error("Japanese source dates or yields do not reconcile");
    if(!i) {
      const suffix=history?"":" ("+months[m-1]+" "+y+")";
      const localSuffix=history?"":" (令和"+(y-2018)+"年"+m+"月)";
      if(en.title!=="Interest Rate"+suffix+",".repeat(15)+"(Unit : %)" ||
          ja.title!=="国債金利情報"+localSuffix+",".repeat(15)+"(単位 : %)")
        throw Error("Different monthly government rate table");
    }
    if(!history && (!tokyoBusiness(date) || (prior ? adjacentTokyo(prior,1)!==date ||
        prior.slice(0,7)!==date.slice(0,7) : adjacentTokyo(date,-1).slice(0,7)===date.slice(0,7))))
      throw Error("Skipped or extra Tokyo session");
    prior=date;
    if(date>="2022-01-01")output.push({date,twenty:Number(fields[11]),thirty:Number(fields[13])});
  }
  if(!output.length) throw Error("No complete long-maturity observations");
  const last=output.at(-1)!.date;
  const earliest=history?last+"T06:00:00.000Z":adjacentTokyo(last,1)+"T00:30:00.000Z";
  if(files.some(f=>f.retrievedAt<earliest))throw Error("Yield table arrived before its release");
  return output;
}

function location(root:string,day:string,history:boolean){
  if(!/^\d{4}-\d\d-\d\d$/.test(day))throw Error("Invalid yield vintage");
  return join(directory(root),(history?"history-":"current-")+day+".json");
}
export async function retainJapanPair(root:string,files:JapanFile[],history:boolean,cutoff:string){
  const rows=readJapanPair(files,history,cutoff);
  const target=location(root,rows.at(-1)!.date,history);
  const existing=await readResearchReceipt<JapanFile[]>(target);
  if(existing){
    if(!isDeepStrictEqual(existing,files))throw Error("A different Ministry observation was already retained");
    return;
  }
  await durableDirectory(directory(root),0o700);
  await durableJSON(target,files,true);
}
export async function loadJapanHistory(root:string,end:string,cutoff:string){
  const pair=await readResearchReceipt<JapanFile[]>(location(root,end,true));
  if(!pair)throw Error("Missing long-end yield archive");
  const rows=readJapanPair(pair,true,cutoff);
  if(rows.at(-1)!.date!==end)throw Error("Historical Japanese yields end on another session");
  return {rows,files:pair};
}

export async function loadJapanLongBonds(root:string,cutoff:string) {
  const {prior,latest}=dueJapan(cutoff);
  const saved=await readResearchReceipt<JapanFile[]>(location(root,latest,false));
  if(!saved) return null;
  const rows=readJapanPair(saved,false,cutoff);
  if(rows.at(-1)!.date!==latest)throw Error("Previous Japanese yield publication");
  if(rows.length>1)return japanLongBonds(rows.at(-2)!,rows.at(-1)!,stamp(saved),cutoff);
  // The first observation of each month needs the preceding month's final close.
  const archived=await loadJapanHistory(root,prior,cutoff);
  return japanLongBonds(archived.rows.at(-1)!,rows[0],stamp([...archived.files,...saved]),cutoff);
}
export async function collectJapanLongBonds(root:string,fetcher:Fetcher=fetch,clock=instant){
  const at=clock(),plan=dueJapan(at);
  let requests=0;
  async function collect(end:string,history:boolean){
    if(await readResearchReceipt(location(root,end,history)))return;
    const files=[];
    for(const url of urls(history)){
      requests++;
      const {bytes,sha256,retrievedAt}=await publicBytes(url,fetcher,history?1_500_000:18_000,"text/csv");
      files.push({url,raw:bytes.toString("base64"),sha256,retrievedAt});
    }
    const rows=readJapanPair(files,history,clock());
    if(rows.at(-1)!.date!==end || dueJapan(clock()).latest!==plan.latest)
      throw Error("The Ministry has not supplied the expected yields");
    await retainJapanPair(root,files,history,clock());
  }
  await collect(plan.latest,false);
  if(plan.latest.slice(0,7)!==plan.prior.slice(0,7))await collect(plan.prior,true);
  const ready=await loadJapanLongBonds(root,clock());
  if(!ready) throw Error("No new Japanese yield evidence");
  return {requests,through:plan.latest,status:"checked",summary:ready.summary};
}
export async function verifyJapanOriginals(root:string,signals:Signal[],cutoff:string) {
  const rows=signals.filter(s=>s.id===JGB_ID);
  if(!rows.length)return;
  if(rows.length!==1 || !isDeepStrictEqual(rows[0],await loadJapanLongBonds(root,cutoff)))
    throw Error("Japanese long yields differ from original tables");
}
