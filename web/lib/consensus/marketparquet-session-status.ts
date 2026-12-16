/** Private display receipts. No quote, return, classification or forecast crosses into this module. */
import {createHash} from "node:crypto";
import {lstat} from "node:fs/promises";
import {dirname,join} from "node:path";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {readClosingTask} from "./closing-inputs.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {digest} from "./history.ts";
import {ETF_SYMBOLS} from "./marketparquet.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

type Fund = typeof ETF_SYMBOLS[number];
type Lists = {matched:Fund[];eligible:Fund[];exDates:Fund[];adjusted:Fund[]};
export type SampleCheck = Lists & {checkedAt:string};
type Inputs = {run:string;reportSha256:string;sampleSha256:string;closingSha256:string};
type Receipt = SampleCheck & Inputs & {schema:1;session:string;edition:string;archiveSha256:string;inventory:string};

export const sampleRunName=/^sample-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/;
const pathFor=(root:string,day:string)=>join(root,".consensus/private-research/sample-checks",day+".json");
function check(ok:unknown):asserts ok{
  if(!ok)throw Error("Check the private MarketParquet replay");
}

// Invalidate a display if the frozen originals move. Reading or evaluating any
// prices still requires a full replay under the publication lock.
async function inventory(root:string,run:string,sampleSha256:string){
  const dir=join(root,".consensus/private-marketparquet"), stamps=[];
  for(const [folder,file] of [["runs",run],["sample-history",sampleSha256+".json"]]){
    const parent=await lstat(join(dir,folder));
    const info=await lstat(join(dir,folder,file),{bigint:true});
    check(parent.isDirectory()&&!(parent.mode & 0o077)&&info.isFile()&&!(info.mode & 0o077n)&&
      info.size>0n&&info.size<=4_000_000n&&(!process.getuid||BigInt(process.getuid())===info.uid));
    stamps.push([file,info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].map(String));
  }
  return digest(stamps);
}

async function project(root:string,session:string,edition:string,archive:Buffer,asOf:string,
  inputs:Inputs, data:SampleCheck){
  const {run,reportSha256,sampleSha256,closingSha256}=inputs;
  const {checkedAt,matched,eligible,exDates,adjusted}=data;
  const task=await readClosingTask(root,session);
  const archiveSha256=createHash("sha256").update(archive).digest("hex");
  check(task&&task.body.edition===edition&&task.body.archiveSha256===archiveSha256&&task.sha256===closingSha256&&
    rangeInstant(checkedAt)&&rangeInstant(asOf)&&task.body.checkedAt<=checkedAt&&checkedAt<=asOf&&
    asOf<=new Date().toISOString()&&typeof run==="string"&&sampleRunName.test(run)&&
    [reportSha256,sampleSha256].every(v=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v)));
  const ordered=(items:Fund[],all:Fund[])=>Array.isArray(items)&&digest(items)===digest(all.filter(f=>items.includes(f)));
  check(ordered(matched,ETF_SYMBOLS)&&ordered(eligible,ETF_SYMBOLS)&&ordered(exDates,ETF_SYMBOLS)&&
    digest(exDates)===digest(task.body.funds.filter(f=>f.cash).map(f=>f.fund))&&
    ordered(adjusted,exDates.filter(f=>matched.includes(f))));
  const clean={checkedAt,matched,eligible,exDates,adjusted};
  const receipt:Receipt={schema:1,session,edition,archiveSha256,closingSha256,run,reportSha256,sampleSha256,
    inventory:await inventory(root,run,sampleSha256),...clean};
  return {clean,receipt};
}

export async function saveSampleCheck(root:string,session:string,edition:string,archive:Buffer,inputs:Inputs,lists:Lists){
  const checkedAt=new Date().toISOString();
  const {clean,receipt}=await project(root,session,edition,archive,checkedAt,inputs,{...lists,checkedAt});
  const path=pathFor(root,session);
  await durableDirectory(dirname(path),0o700);
  await durableJSON(path,{receipt,sha256:digest(receipt)},true);
  return clean;
}

export async function readSampleCheck(root:string,session:string,edition:string,archive:Buffer,asOf:string):
  Promise<SampleCheck|"review"|undefined>{
  try {
    check(exchangeSession(session));
    const path=pathFor(root,session);
    const saved=await readResearchReceipt<{receipt:Receipt;sha256:string}>(path);
    if(!saved){
      check(await lstat(path).then(()=>false,e=>e.code==="ENOENT"));
      return;
    }
    check(saved.sha256===digest(saved.receipt));
    const {clean,receipt}=await project(root,session,edition,archive,asOf,saved.receipt,saved.receipt);
    check(saved.sha256===digest(receipt));
    return clean;
  }catch{return "review";}
}
