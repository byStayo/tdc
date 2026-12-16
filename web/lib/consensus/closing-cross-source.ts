import {createHash} from "node:crypto";
import {lstat,readFile} from "node:fs/promises";
import {join} from "node:path";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {extendedResearchSession} from "./extended-research-calendar.ts";
import {digest} from "./history.ts";
import {acquireAuctionHistory,auctionHistoryUrl,auctionHistoryLimit,type AuctionOriginal} from "./market-history-auctions.ts";
import {freeMarketHistoryBalance} from "./market-history-boundaries.ts";
import {archiveDates} from "./prelaunch-bar-history.ts";
import {RANGE_FUNDS,rangeInstant,type RangeFund} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

const hash=(data:string|Buffer)=>createHash("sha256").update(data).digest("hex");
export const crossHome=".consensus/private-research/closing-cross-v1";
export const method="closing-cross-history-v1";
export const protocol="24a5cf855b32b3109b27fc3ddfaf3200d1d542cdd4e3d83d5c84802344b34bd9";
export const prices="bda889deee6d70226c5965e4edb461628fd4b194b0af65812c12ed5d61784d35";
export const omissionPlan="ffa2e3c14882dcd4e4bb9ef3382247baa67b62858da58a748d0a696adf3231e6";
const deliveries="695acae8ac42caa86a03826dacefee88880e460783197c85ce2f9e0eacab9f72";
const asOf=()=>new Date().toISOString();
const headers=["date","content-type","x-row-count","x-bars-charged","x-bars-paid-remaining",
  "x-bars-remaining","x-cap-remaining","x-data-through","x-format"];

export async function crossDirectory(root:string,write:boolean) {
  const dir=join(root,crossHome);
  if(hash(await readFile(join(root,"docs/CLOSING_CROSS_STUDY.md")))!==protocol ||
     hash(await readFile(join(root,"docs/CLOSING_CROSS_GAPS.md")))!==omissionPlan ||
     digest(await readResearchReceipt(join(root,".consensus/private-research/fund-price-check-v1/sources.json")))!==prices ||
     archiveDates.length!==1213 || archiveDates[0]!=="2022-01-03" || archiveDates.at(-1)!=="2026-11-02")
    throw Error("Unexpected auction test protocol or original price manifest");
  if(write)await durableDirectory(dir,0o700);
  const info=await lstat(dir);
  if(!info.isDirectory() || info.mode&0o077 || (process.getuid && info.uid!==process.getuid()))
    throw Error("Closing auction history requires an owner-only directory");
  return dir;
}

export type Execution={session:string;price:number;shares:number};
export type CrossSeries={fund:RangeFund;hash:string;coverage:"complete"|"sensitivity";unavailable:string[];rows:(Execution|null)[]};

export function checkCrossHistory(fund:RangeFund,receipt:AuctionOriginal,cutoff:string):CrossSeries {
  return inspect(fund,receipt,cutoff,false);
}

function inspect(fund:RangeFund,receipt:AuctionOriginal,cutoff:string,sensitivity:boolean):CrossSeries {
  const omitted=sensitivity?"2026-08-20":null;
  const expectedLength=archiveDates.length-Number(sensitivity);
  const {source,status,headers:h,raw,receivedAt,sha256}=receipt;
  const sent=Date.parse(h.date);
  const end=Date.parse(extendedResearchSession(archiveDates.at(-1)!)!.closeAt);
  if(source!==auctionHistoryUrl(fund) || status!==200 ||
     Object.keys(receipt).sort().join()!=="headers,raw,receivedAt,sha256,source,status" ||
     !rangeInstant(cutoff)||!rangeInstant(receivedAt)||receivedAt>cutoff||Date.parse(cutoff)>Date.now() ||
     !(end<sent && sent<=Date.parse(receivedAt))||new Date(sent).toUTCString()!==h.date ||
     typeof raw!=="string"||Buffer.byteLength(raw)>auctionHistoryLimit||hash(raw)!==sha256 ||
     Object.entries(h).some(([k,v])=>!headers.includes(k)||typeof v!=="string"||/[\r\n]/.test(v)) ||
     h["content-type"]?.split(";")[0].trim()!=="application/x-ndjson" ||
     ("x-format" in h && h["x-format"]!=="jsonl")||h["x-row-count"]!==String(expectedLength) ||
     ("x-data-through" in h && !(end<=Date.parse(h["x-data-through"])&&Date.parse(h["x-data-through"])<=sent)) ||
     h["x-bars-charged"]!=="1300" || freeMarketHistoryBalance(new Headers(h))<10_000)
    throw Error("Incomplete or invalid historical auction receipt for "+fund);
  const lines=raw.replace(/\r?\n$/,"").split(/\r?\n/);
  if(lines.length!==expectedLength)throw Error("Incomplete auction series for "+fund);
  const expected=fund==="QQQ"||fund==="TLT"?"Nasdaq":"NYSE Arca";
  const unavailable:string[]=[];
  let index=0;
  const rows=archiveDates.map(session=>{
    if(session===omitted){unavailable.push(session);return null;}
    const row=JSON.parse(lines[index++]);
    const closeAt=Date.parse(extendedResearchSession(session)!.closeAt);
    const utc=typeof row.printed_at==="string"&&/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/.exec(row.printed_at);
    const at=utc?Date.parse(utc[1]+"."+(utc[2]??"").padEnd(3,"0").slice(0,3)+"Z"):NaN;
    if(Object.keys(row).sort().join()!=="condition,day,price,printed_at,size,symbol,venue" ||
       row.symbol!==fund||row.day!==session||row.venue!==expected||
       !["closing_print","official_close","corrected_close"].includes(row.condition) ||
       !Number.isFinite(row.price)||row.price<=0||!Number.isSafeInteger(row.size)||row.size<0||
       !utc||!(at>=closeAt&&at<closeAt+900_000&&at<=sent)||new Date(at).toISOString().slice(0,19)!==utc[1])
      throw Error("Unverified auction row for "+fund+" on "+session);
    if(row.condition!=="closing_print"){unavailable.push(session);return null;}
    if(row.size<100)throw Error("Small execution for "+fund+" on "+session);
    return {session,price:row.price as number,shares:row.size as number};
  });
  if(sensitivity&&unavailable.length!==1)throw Error("Unexpected additional price-only reports");
  return {fund,hash:digest(receipt),coverage:sensitivity?"sensitivity":"complete",unavailable,rows};
}

export async function historicalCrosses(root:string,live=false) {
  const dir=await crossDirectory(root,live),originals:AuctionOriginal[]=[];
  for(const fund of RANGE_FUNDS){
    const file=join(dir,fund+".json");
    let original=await readResearchReceipt<AuctionOriginal>(file);
    if(!original){
      if(!live)throw Error("Missing auction source for "+fund);
      original=await acquireAuctionHistory(root,fund,{live:true});
      // An interrupted validation must not spend the account's allowance again.
      await durableJSON(file,original,true);
    }
    originals.push(original);
  }
  return reviewCrossOriginals(originals,asOf());
}

export function reviewCrossOriginals(originals:AuctionOriginal[],cutoff:string){
  if(digest(originals.map(item=>digest(item)))!==deliveries)throw Error("Changed original closing auction deliveries");
  return RANGE_FUNDS.map((fund,i)=>{
    if(fund==="TLT"||fund==="QQQ")return inspect(fund,originals[i],cutoff,true);
    return checkCrossHistory(fund,originals[i],cutoff);
  });
}
