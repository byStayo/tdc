import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { selectFinanceBatch, validateNewsWindow, type GdeltReceipt } from "./news.ts";
import type { Snapshot } from "./types.ts";

const digest=(data:GdeltReceipt)=>createHash("sha256").update(JSON.stringify(data)).digest("hex");

async function location(root:string,hash:string,create=false) {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw Error("Invalid news receipt");
  const folder=join(root,".consensus/private-gdelt/finance-v1");
  if (create) await durableDirectory(folder,0o700);
  const info=await lstat(folder);
  if (!info.isDirectory() || info.mode & 0o077) throw Error("News receipts must be private");
  return join(folder,hash+".json");
}

async function original(path:string,hash:string):Promise<GdeltReceipt> {
  const file=await open(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat=await file.stat();
    if (!stat.isFile() || stat.mode & 0o077 || stat.size>32_100_000 || !stat.size)
      throw Error("Invalid private news file");
    const receipt=JSON.parse(await file.readFile("utf8"));
    if (digest(receipt)!==hash || typeof receipt.index!=="string" || Buffer.byteLength(receipt.index)>16_384 ||
        !Array.isArray(receipt.responses) || receipt.responses.length<2 || receipt.responses.length>8)
      throw Error("Changed news evidence");
    return receipt;
  } finally { await file.close(); }
}

// Only a selection past a verified empty batch needs this additional local evidence.
export async function retainGdeltWindow(root:string,hash:string,data:GdeltReceipt) {
  if (digest(data)!==hash) throw Error("News capture changed before retention");
  const path=await location(root,hash,true);
  try { await durableJSON(path,data,true); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code!=="EEXIST") throw err;
    await original(path,hash);
  }
}

export async function verifyGdeltWindow(root:string,snapshot:Pick<Snapshot,"signals"|"news"|"cutoff">) {
  const {news}=snapshot, window=news?.lookback;
  if (!news || !window) return;
  const signal=snapshot.signals.find(s=>s.id==="gdelt-finance-news");
  if (!signal || signal.status!=="available" || signal.source.sha256!==news.sourceHash ||
      signal.source.observedAt!==news.batchAt || signal.source.retrievedAt>snapshot.cutoff)
    throw Error("Missing GDELT observation");
  validateNewsWindow(news, signal);
  const saved=await original(await location(root,window.sha256),window.sha256);
  let n=0;
  const {pulse}=await selectFinanceBatch(saved.index,saved.startedAt,async(_url,size)=>{
    const item=saved.responses[n++];
    if (item===null) return null; // An announced file had not yet been served.
    if (typeof item!=="string") throw Error("Incomplete news sample");
    const zip=Buffer.from(item,"base64");
    if (zip.length!==size || zip.toString("base64")!==item) throw Error("Changed news archive");
    return zip;
  });
  if (n!==saved.responses.length || !isDeepStrictEqual(pulse,news) ||
      !isDeepStrictEqual(signal.metrics.map(m=>[m.label,m.value,m.date]),[
        ["Distinct sampled stories",pulse.storyCount,pulse.batchAt],
        ["Publishers represented",pulse.publishers,pulse.batchAt],
        ["Publisher-balanced tone",pulse.meanTone,pulse.batchAt],
      ]))
    throw Error("GDELT sample differs from its original archives");
}
