import { execFile } from "node:child_process";
import { join } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { ORDER_MIX_ID, orderMixSignal, type OrderMix, WHOLESALE_ID, eligibleMonths, wholesaleSignal, type WholesaleActivity } from "./wholesale-activity.ts";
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

const pairFile = (root: string, month: string) =>
  join(root, ".consensus/private-rule605/size-v1", month + ".json");

async function checkPair(root: string, primary: Signal, cutoff?: string) {
  const code = primary.source.observedAt!.replaceAll("-", "").slice(0, 6);
  const mode = cutoff ? ["--replay", code, "--cutoff", cutoff] : ["--capture", code];
  const {stdout} = await invoke("python3", ["-B", "scripts/order_size_605.py", ...mode], {
    cwd: root, timeout: cutoff ? 300_000 : 240_000, maxBuffer: 16_384,
  });
  const pair = JSON.parse(stdout) as { primary: WholesaleActivity; mix: OrderMix };
  const at = cutoff ?? new Date().toISOString();
  if (!isDeepStrictEqual(primary, wholesaleSignal(pair.primary, at)))
    throw Error("Order-size sources differ from the HRTF original");
  return { record: pair.mix, signal: orderMixSignal(pair.mix, primary, at) };
}

async function collectMix(root: string, primary: Signal) {
  const path = pairFile(root, primary.source.observedAt!);
  const saved = await readResearchReceipt<OrderMix>(path);
  if (saved) {
    // A completed month is immutable. The publication path checks all
    // originals again, even when the weekday collection uses a saved receipt.
    orderMixSignal(saved, primary, new Date().toISOString());
    return {status:"retained", matchedGroups:saved.groups};
  }
  const {record} = await checkPair(root, primary);
  await durableDirectory(join(root, ".consensus/private-rule605/size-v1"), 0o700);
  await durableJSON(path, record, true);
  return {status:"captured", matchedGroups:record.groups};
}

export async function loadOrderMix(root: string, primary: Signal, cutoff: string) {
  if (primary.id !== WHOLESALE_ID || !primary.source.observedAt ||
      !eligibleMonths(cutoff).includes(primary.source.observedAt)) throw Error("Missing wholesale reporting month");
  const stored = await readResearchReceipt<OrderMix>(pairFile(root, primary.source.observedAt));
  return !stored || stored.retrievedAt > cutoff ? null : orderMixSignal(stored, primary, cutoff);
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
  const orderMix = await collectMix(root, verified).catch(() => ({status: "awaiting_matching_reports"}));
  return {status:saved?"verified":"captured",session:verified.source.observedAt, orderMix,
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
  const mixes=signals.filter(row=>row.id===ORDER_MIX_ID);
  if (mixes.length>1 || (mixes.length && !s)) throw Error("Order-size comparison missing its primary");
  if (!s) return;
  const actual=await loadWholesale(root,cutoff);
  if (!actual?.source.observedAt || !isDeepStrictEqual(s,actual))
    throw Error("Unmatched Rule 605 comparison");
  if (mixes.length) {
    const saved=await loadOrderMix(root,actual,cutoff);
    if (!saved || !isDeepStrictEqual(saved,mixes[0]) ||
        !isDeepStrictEqual(saved,(await checkPair(root,actual,cutoff)).signal))
      throw Error("Matched order sizes failed the original report replay");
    return;
  }
  const code=actual.source.observedAt.replaceAll("-","").slice(0,6);
  const replay=await run(root,["--replay",code,"--cutoff",cutoff]);
  if (!isDeepStrictEqual(s,wholesaleSignal(replay,cutoff))) throw Error("Rule 605 report failed original replay");
}
