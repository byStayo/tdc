/** Crash recovery for the two original option receipts. The collector holds
 * the publisher lock. The replay path never obtains credentials or sends
 * requests. Historical screening and registration use the existing reader. */
import { createHash } from "node:crypto";
import { lstat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON, syncDirectory } from "../publication-storage.ts";
import { OCC_VOLUME_SYMBOLS as funds } from "./occ-volume.ts";
import { dailyOptionFile, dailyOptionReport, optionProfiles, profileBands, readDailyOptions,
  retainOptionWindow, verifyDailyOptionFile, type OptionDelivery } from "./option-profile-source.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";

type Compact = NonNullable<Awaited<ReturnType<typeof readDailyOptions>>>;
type Visit = {
  method: "option-visit-v1"; startedAt:string; capturedAt:string; reportDate:string;
  previous:string|null; originals:OptionDelivery[];
};
type Pending = {visit:Visit; sha256:string};
const hash=(x:unknown)=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const path=(root:string,day:string)=>join(root,".consensus/private-sentisense","option-recovery-v1",day+".json");
const exact=(x:object,fields:string)=>x && Object.keys(x).sort().join(",")===fields;
async function present(file:string) {
  const st=await lstat(file).catch((err:NodeJS.ErrnoException)=>{
    if (err.code==="ENOENT") return null;
    throw err;
  });
  if (!st) return false;
  const dir=await lstat(dirname(file));
  if (!dir.isDirectory() || dir.mode&0o077 || (process.getuid && dir.uid!==process.getuid()))
    throw Error("Expected a private options directory");
  if (!st.isFile() || (st.mode&0o077) || st.nlink!==1 || (process.getuid && st.uid!==process.getuid()))
    throw Error("Options recovery file must be private");
  return true;
}

function compact(v:Visit, existing:Compact|null, cutoff:string):Compact {
  if (!exact(v,"capturedAt,method,originals,previous,reportDate,startedAt") || v.method!=="option-visit-v1" ||
      !rangeInstant(v.startedAt) || !rangeInstant(v.capturedAt) || !rangeInstant(cutoff) || v.capturedAt>cutoff ||
      priorRegularDay(v.capturedAt)!==v.reportDate || priorRegularDay(cutoff)!==v.reportDate ||
      newYorkDate(v.startedAt)!==newYorkDate(v.capturedAt) || !Array.isArray(v.originals) ||
      v.originals.length!==funds.length || Date.parse(v.capturedAt)-Date.parse(v.startedAt)>300_000)
    throw Error("Invalid options visit");
  const {reportDate,startedAt,capturedAt}=v;
  const reports=funds.map((symbol,i)=>{
    const doc=v.originals[i];
    if(!exact(doc,"retrievedAt,route,sha256,symbol,text") || doc.retrievedAt<(v.originals[i-1]?.retrievedAt??startedAt))
      throw Error("Options delivery changed or arrived out of sequence");
    const report=dailyOptionReport(doc,symbol,reportDate,capturedAt);
    // Check the entire 65-session history before accepting even the compact half.
    profileBands(JSON.parse(doc.text).data.series,reportDate);
    return report;
  });
  const next={schemaVersion:1,reportDate,startedAt,capturedAt,reports};
  verifyDailyOptionFile(next,reportDate,cutoff);
  if (v.previous===null) {
    if (existing && !isDeepStrictEqual(existing,next)) throw Error("Conflicting daily options receipt");
    return next;
  }
  // A supplemental visit must reproduce the old final session. Retain
  // that original receipt and apply the later time to the new profiles.
  if (!existing || existing.capturedAt>startedAt || v.previous!==hash(existing) ||
      reports.some((r,i)=>!isDeepStrictEqual(r.session,existing.reports[i].session)))
    throw Error("Original options summary is missing or changed");
  return existing;
}

export async function stageOptionVisit(root:string, startedAt:string, originals:OptionDelivery[], capturedAt:string) {
  if (!rangeInstant(capturedAt) || Date.parse(capturedAt)>Date.now()) throw Error("Invalid options observation clock");
  const reportDate=priorRegularDay(capturedAt), file=path(root,reportDate);
  const existing=await readDailyOptions(root,reportDate,capturedAt);
  if ((await optionProfiles(root,capturedAt)).length) throw Error("Options window already verified");
  const visit:Visit={method:"option-visit-v1",reportDate,startedAt,capturedAt,originals,previous:existing?hash(existing):null};
  compact(visit,existing,capturedAt);
  const pending={visit,sha256:hash(visit)};
  if (Buffer.byteLength(JSON.stringify(pending,null,2))+1>4_000_000) throw Error("Oversized option receipt");
  await durableDirectory(dirname(file),0o700);
  const dir=await lstat(dirname(file));
  if (!dir.isDirectory() || dir.mode&0o077 || (process.getuid && dir.uid!==process.getuid()))
    throw Error("Expected a private options directory");
  await durableJSON(file,pending,true);
}

/** Replay only a completed visit. Do not use the restart time for a source
 * observation, or replace a changed original. The offline CLI never writes. */
export async function resumeOptionVisit(root:string, cutoff:string) {
  if(!rangeInstant(cutoff) || Date.parse(cutoff)>Date.now())throw Error("Invalid options recovery clock");
  const day=priorRegularDay(cutoff), file=path(root,day);
  if (!await present(file)) return false;
  const saved=await readResearchReceipt<Pending>(file);
  if (!saved || !exact(saved,"sha256,visit") || saved.sha256!==hash(saved.visit))
    throw Error("Damaged options recovery receipt");
  const v=saved.visit, existing=await readDailyOptions(root,day,cutoff);
  const daily=compact(v,existing,cutoff);
  const receiptFile=join(root,".consensus/private-sentisense/option-windows-v1",day+".json");
  const recorded=await present(receiptFile);
  if (recorded && !existing) throw Error("Missing original daily options receipt");
  if (!existing) {
    await durableDirectory(dirname(dailyOptionFile(root,day)),0o700);
    await durableJSON(dailyOptionFile(root,day),daily,true);
  }
  if (!recorded) await retainOptionWindow(root,v.originals,v.capturedAt);
  type Window = {packet:{originals:OptionDelivery[]; capturedAt:string}};
  const window=await readResearchReceipt<Window>(receiptFile);
  if (!window || window.packet.capturedAt!==v.capturedAt || !isDeepStrictEqual(window.packet.originals,v.originals) ||
      (await optionProfiles(root,cutoff)).length!==funds.length) throw Error("Unverified options recovery");
  await unlink(file);
  await syncDirectory(dirname(file));
  return true;
}

export async function optionVisitStatus(root:string, cutoff:string) {
  const reportDate=priorRegularDay(cutoff);
  const saved=await readDailyOptions(root,reportDate,cutoff);
  const profiles=await optionProfiles(root,cutoff);
  const pending=await present(path(root,reportDate));
  const complete=profiles.length===funds.length;
  const status=pending?"recovery_pending":complete?"retained":saved?"summary_only":"missing";
  return {reportDate,symbols:funds,status,capturedAt:saved?.capturedAt??null,
    profiles:profiles.length,verifiedAt:profiles[0]?.source.retrievedAt??null};
}
