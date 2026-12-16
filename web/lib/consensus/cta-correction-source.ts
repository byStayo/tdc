/** Caller holds the publisher lock. First replies stay private and immutable. */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { once } from "node:events";
import { createGzip, createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { sourceChunk, sourceResponse } from "./source-failure.ts";
import { link, lstat, open, readFile, readdir, statfs, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { durableDirectory, syncDirectory } from "../publication-storage.ts";
import { collectCtaCorrectionReport, CTA_PRIOR_BYTES, correctionUrl, parsePriorArchive, type CtaCorrectionKind } from "./cta-reference.ts";

export async function privateBytes(file: string, limit: number) {
  let stat;
  try { stat = await lstat(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  if (!stat.isFile() || (process.getuid && stat.uid !== process.getuid()) || stat.mode & 0o077 || !stat.size || stat.size > limit) throw new Error("Correction inputs require bounded owner-only files");
  return readFile(file);
}

// Earlier trade dates can predate both price studies. Keep new summary
// originals in the correction review only. Caller holds the publication lock.
export async function correctionListing(root:string, day:string, previous:Buffer|null, request?:typeof fetch) {
  const {exchangeSession}=await import("./exchange-calendar.ts");
  const {ctaReport}=await import("./kibot-session-witnesses.ts");
  const session=/^\d{4}-\d\d-\d\d$/.test(day) && exchangeSession(day);
  if(!session || session.closeAt>=new Date().toISOString())throw Error("Expected a completed CTA session");
  const pinned=previous?JSON.parse(previous.toString("utf8")).summary?.finalReview:null;
  if(previous && (!pinned || typeof pinned.sha256!=="string" || typeof pinned.capturedAt!=="string"))
    throw Error("Invalid final CTA review");
  const review=resolve(root,".consensus/private-cta-corrections/listing",day);
  const reject=async()=>{throw Error("Requires a retained CTA summary");};
  for(const folder of [resolve(root,".consensus/private-kibot/sources",day),
                       resolve(root,".consensus/private-trading-commodity/cta",day),review]){
    const original=await privateBytes(resolve(folder,"cta.json"),8192);
    if(!original)continue;
    // A later price study can bring in another copy with a different
    // capture time. Replay the original binding even when the bytes agree.
    if(pinned){
      const stamp=JSON.parse(original.toString("utf8"));
      if(stamp.sha256!==pinned.sha256 || stamp.capturedAt!==pinned.capturedAt)continue;
    }
    return ctaReport(folder,day,false,reject);
  }
  if(!request || previous)throw Error("Missing dated final CTA source");
  await durableDirectory(review,0o700);
  if((await readdir(review)).length)throw Error("Recheck incomplete CTA listing capture");
  await ctaReport(review,day,true,request);
  return ctaReport(review,day,false,reject);
}

export async function correctionFile(directory: string, date: string, kind: CtaCorrectionKind,
  fetcher?: (url:string, init?:RequestInit)=>Promise<Response>) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !["CXE","PRIORDAY"].includes(kind))
    throw Error("Invalid correction path");
  const info = await lstat(directory);
  if (!info.isDirectory() || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid()))
    throw Error("Correction folder must be private");
  const file = resolve(directory, `${date.replaceAll("-", "")}-${kind}.csv`);
  const cached = await privateBytes(file, 5_000_000);
  if(kind==="PRIORDAY") {
    const gzip=file+".gz";
    const kept=await lstat(gzip).catch(error=>{if(error.code==="ENOENT") return null; throw error;});
    if (kept && cached) throw Error("Conflicting CTA originals");
    const original = await privateBytes(file.slice(0,-4)+".json",4096);
    if (original && !kept && !cached) throw Error("Missing sealed original");
    const prior = kept ? await replayGzip(gzip,date)
      : cached ? (await collectCtaCorrectionReport(date,kind,cached)).report
      : await keepPriorArchive(gzip,date,fetcher ?? fetch);
    if (original && JSON.stringify(JSON.parse(original.toString("utf8"))) !==
        JSON.stringify({source:prior.source,date,sha256:prior.sha256})) throw Error("CTA original changed");
    return prior;
  }
  const { report, bytes } = await collectCtaCorrectionReport(date, kind, cached ?? undefined, fetcher);
  if (!cached) {
    const temporary = `${file}.${randomUUID()}.tmp`;
    const output = await open(temporary, "wx", 0o600);
    try {
      try { await output.writeFile(bytes); await output.sync(); }
      finally { await output.close(); }
      await link(temporary, file);
      await syncDirectory(directory);
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    }
  }
  return report;
}

// Disk limits apply to this small private collection, including any already
// retained compressed originals. Never evict an old file to make room.
const perFile=29_000_000, budget=240_000_000;
async function allowance(dir:string) {
  const space=await statfs(dir);
  if (space.bavail*space.bsize < 8*1024**3) throw Error("Not enough headroom for an archive");
  let left=budget;
  for(const file of await readdir(dir)){
    if (/^\d{8}-PRIORDAY\.csv\.gz$/.test(file)) left-=(await lstat(resolve(dir,file))).size;
  }
  if(left<=0) throw Error("CTA archive storage limit");
  return Math.min(left,perFile);
}

async function replayGzip(file:string, date:string) {
  const info=await lstat(file);
  if (!info.isFile() || (info.mode & 0o077) || (process.getuid && info.uid!==process.getuid()) ||
      !info.size || info.size>perFile) throw Error("Invalid compressed prior-day file");
  const source=createReadStream(file);
  const decoder=createGunzip({chunkSize:65536});
  const task=pipeline(source,decoder);
  try {
    const [report]=await Promise.all([parsePriorArchive(decoder,date),task]);
    return report;
  } finally {
    decoder.destroy(); source.destroy();
  }
}

async function keepPriorArchive(file:string, date:string, fetcher: Parameters<typeof sourceResponse>[0]) {
  const max=await allowance(dirname(file));
  const url=correctionUrl(date,"PRIORDAY");
  const response=await sourceResponse(fetcher,url,{redirect:"error",signal:AbortSignal.timeout(150_000),
    headers:{"User-Agent":"The Daily Consensus public research https://thedailyconsensus.com",
      "Accept-Encoding":"identity",Accept:"text/csv,application/octet-stream"}});
  const reader=response.body!.getReader();
  const length=Number(response.headers.get("content-length"));
  const sha=createHash("sha256");
  let received=0, written=0;
  async function* stream() {
    for (;;) {
      const part=await sourceChunk(reader);
      if (part.done) break;
      received+=part.value.byteLength;
      if(received>length) throw Error("Oversized CTA prior-day response");
      sha.update(part.value);
      yield part.value;
    }
    if(received!==length) throw Error("Incomplete CTA prior-day response");
  }
  async function* cap(input:AsyncIterable<Uint8Array>){
    for await (const chunk of input) {
      written+=chunk.length;
      if (written>max) throw Error("Compressed CTA original exceeds storage limit");
      yield chunk;
    }
  }
  const temp=file+"."+randomUUID()+".tmp";
  let owned=false;
  try {
    if (response.status!==200 || response.headers.has("content-range") ||
        !["identity",null].includes(response.headers.get("content-encoding")) ||
        !Number.isSafeInteger(length) || length<1 || length>CTA_PRIOR_BYTES)
      throw Error("Unbounded or partial prior-day response");
    const output=createWriteStream(temp,{flags:"wx",mode:0o600,flush:true});
    await once(output,"open");
    owned=true;
    await pipeline(stream(),createGzip({level:5}),cap,output);
    const report=await replayGzip(temp,date);
    if(report.sha256!==sha.digest("hex")) throw Error("Saved prior-day bytes changed");
    await link(temp,file);
    await syncDirectory(dirname(file));
    return report;
  } finally {
    await reader.cancel().catch(()=>{});reader.releaseLock();
    if (owned) await unlink(temp);
  }
}
