import { execFile } from "node:child_process";
import { join } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { WHOLESALE_ID, eligibleMonths, wholesaleSignal, type WholesaleActivity } from "./wholesale-activity.ts";
import type { Signal } from "./types.ts";

const folder=(root:string)=>join(root,".consensus/private-rule605/hrtf-v1");
const filename=(root:string,month:string)=>join(folder(root),month+".json");
const invoke=promisify(execFile);
async function run(root:string,args:string[]) {
  const {stdout}=await invoke("python3",["-B","scripts/hrtf_605.py",...args],{
    // Offline replay reads both compressed native months again. Leave room
    // for a busy publication host without extending the live request budget.
    cwd:root,timeout:args[0]==="--capture"?120000:240000,maxBuffer:8192,
  });
  return JSON.parse(stdout) as WholesaleActivity;
}

export async function collectWholesale(root:string) {
  const row=await run(root,["--capture"]);
  const verified=wholesaleSignal(row,new Date().toISOString());
  const path=filename(root,row.session);
  const saved=await readResearchReceipt<WholesaleActivity>(path);
  if (saved) {
    if (!isDeepStrictEqual(row,saved)) throw Error("Changed Rule 605 monthly report requires review");
  } else {
    await durableDirectory(folder(root),0o700);
    await durableJSON(path,row,true);
  }
  return {status:saved?"verified":"captured",session:verified.source.observedAt,
    funds:5,checkedGroups:row.rows+row.priorRows};
}

export async function loadWholesale(root:string,cutoff:string) {
  for (const end of eligibleMonths(cutoff)) {
    const sample=await readResearchReceipt<WholesaleActivity>(filename(root,end));
    if (!sample || sample.retrievedAt>cutoff) continue;
    if (end!==sample.session) throw Error("Rule 605 months differ");
    return wholesaleSignal(sample,cutoff);
  }
  return null;
}

export async function verifyWholesale(root:string, signals:Signal[], cutoff:string) {
  const s=signals.find(x=>x.id===WHOLESALE_ID);
  if (!s) return;
  const actual=await loadWholesale(root,cutoff);
  if (!actual?.source.observedAt || !isDeepStrictEqual(s,actual))
    throw Error("Unmatched Rule 605 comparison");
  const code=actual.source.observedAt.replaceAll("-","").slice(0,6);
  const replay=await run(root,["--replay",code,"--cutoff",cutoff]);
  if (!isDeepStrictEqual(s,wholesaleSignal(replay,cutoff))) throw Error("Rule 605 report failed original replay");
}
