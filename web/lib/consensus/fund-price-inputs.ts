import {lstat,readFile} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {sha} from "./confluence-inputs.ts";
import {studyHome,attachPrices,individualInputs,type FundCalendar} from "./fund-calendar-data.ts";
import type {FundPredictions} from "./fund-calendar-fit.ts";
import {calendarOutcomes} from "./fund-calendar-score.ts";
import {digest} from "./history.ts";
import {readArchive,type FetchOptions} from "./prelaunch-bar-history.ts";
import {prelaunchPrices} from "./prelaunch-domestic-prices.ts";
import {RANGE_FUNDS,type RangeFund} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

export const plan="9180af809035d9865889ed4ea1639755750d86f7dc81201614deb433f51330db";
export const frozen="ee056ffb09f87ab7f32149818fa1e353c42b9e7bdac05d673e4b3caf514a4d29";
export const home=".consensus/private-research/fund-price-check-v1";

export async function seal<T>(root:string,name:string,value:T,write:boolean){
  if(!/^[a-zA-Z0-9-]+$/.test(name)||Buffer.byteLength(JSON.stringify(value,null,2))>=4_000_000)
    throw Error("Invalid private sensitivity output");
  const path=join(root,home,name+".json");
  if(write&&!(await readResearchReceipt(path)))await durableJSON(path,value,true);
  const saved=await readResearchReceipt<T>(path);
  if(!saved||!isDeepStrictEqual(saved,value))throw Error("Missing or different sensitivity record: "+name);
  return digest(saved);
}

/** Authenticate the original predictions and their dates before touching the second source. */
export async function originals(root:string){
  const prev=join(root,studyHome);
  if(sha(await readFile(join(root,"docs/FUND_CALENDAR_PRICE_CHECK.md")))!==plan)
    throw Error("Unexpected second-source comparison plan");
  const index=await readResearchReceipt<{records:string[];code:string[];identity:unknown}>(join(prev,"forecasts.json"));
  const calendar=await readResearchReceipt<FundCalendar>(join(prev,"calendar.json"));
  if(!index||digest(index)!==frozen||!calendar)throw Error("Missing original forecasts or calendar");
  const code=await Promise.all(["fund-calendar-fit","fund-calendar-data","fifteen-walk","learning","model"]
    .map(async name=>sha(await readFile(join(root,"lib/consensus/"+name+".ts")))));
  const inputs=await individualInputs(root);
  const {identity,group}=await attachPrices(root,inputs,calendar);
  if(!isDeepStrictEqual(identity,index.identity)||!isDeepStrictEqual(code,index.code)||
      !isDeepStrictEqual(await readResearchReceipt(join(prev,"prices.json")),identity))
    throw Error("Different domestic cohort or model code");
  const domestic=await prelaunchPrices(root);
  return Promise.all(group.map(async (g,k)=>{
    const record=await readResearchReceipt<{prediction:FundPredictions}>(join(prev,"predictions-"+g.fund+".json"));
    if(!record||index.records[k]!==digest(record)||g.fund!==RANGE_FUNDS[k]||g.fund!==domestic[k].fund)
      throw Error("Changed prediction file or price source");
    const prior=inputs.funds[k].rows.map(r=>r.previous);
    return {g,prior,prices:domestic[k].prices,days:calendarOutcomes(g,record.prediction)};
  }));
}

export type Bar={session:string;open:number;close:number};
export function confirmBasis(raw:Bar[],splits:Bar[]){
  if(!isDeepStrictEqual(raw,splits))throw Error("Raw and split-only price bases differ");
}

export async function secondSource(root:string,fund:RangeFund,options:FetchOptions={}){
  if(!RANGE_FUNDS.includes(fund))throw Error("Unknown fund");
  const directory=join(root,home);
  if(options.live)await durableDirectory(directory,0o700);
  const info=await lstat(directory);
  if(!info.isDirectory()||info.mode&0o077||process.getuid&&info.uid!==process.getuid())
    throw Error("Expected a private price comparison folder");
  const read=(basis:"raw"|"splits")=>readArchive(root,fund,basis,join(directory,fund+"-"+basis+".json"),options);
  const raw=await read("raw"),splits=await read("splits");
  confirmBasis(raw.bars,splits.bars);
  return {bars:raw.bars,raw:raw.digest,splits:splits.digest};
}

export async function priceInputs(root:string,live=false){
  const first=await originals(root);
  const inputs=[];
  for(const row of first){
    const {bars,raw,splits}=await secondSource(root,row.g.fund,{live});
    inputs.push({...row,bars,evidence:{fund:row.g.fund,raw,splits}});
  }
  const identity={plan,frozen,second:inputs.map(r=>r.evidence)};
  const sources=await seal(root,"sources",identity,live);
  return {inputs,sources};
}

export type ComparisonInput=Awaited<ReturnType<typeof priceInputs>>["inputs"][number];
