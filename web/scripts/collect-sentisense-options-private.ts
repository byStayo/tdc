import { measuredSentiSense } from "../lib/consensus/sentisense-usage.ts";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { acquirePublicationLock, finishPublicationLock } from "../lib/publication-lock.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { OCC_VOLUME_SYMBOLS as funds } from "../lib/consensus/occ-volume.ts";
import { dailyOptionFile, dailyOptionReport, optionHistoryRoute, optionProfiles, readDailyOptions,
  retainOptionWindow, type OptionDelivery } from "../lib/consensus/option-profile-source.ts";
import { reviewOptionUpdates } from "../lib/consensus/option-revisions.ts";
import { priorRegularDay } from "../lib/consensus/regular-daily-delivery.ts";
import { recognizeKeptAccess, sentisenseCredential } from "../lib/consensus/sentisense.ts";
import { checkRetainedAccess } from "../lib/consensus/sentisense-discovery.ts";
import { newYorkDate } from "../lib/consensus/time.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory=resolve(root,".consensus/private-sentisense");
const {receive} = measuredSentiSense(root);
const clock=()=>new Date().toISOString();

async function collect() {
  const args=process.argv.slice(2);
  if (args.length>1 || (args.length && !["--verify-window","--offline"].includes(args[0])))
    throw Error("Expected [--verify-window | --offline]");
  const startedAt=clock(), reportDate=priorRegularDay(startedAt);
  const saved=await readDailyOptions(root,reportDate,startedAt);
  const profiles=await optionProfiles(root,startedAt);
  const info={reportDate,symbols:funds};
  if (profiles.length || args[0]==="--offline" || (saved && args[0]!=="--verify-window")) {
    const check = args[0]==="--offline" ? undefined : await checkRetainedAccess(directory,{receive});
    return {...info,status:saved?"retained":"missing",capturedAt:saved?.capturedAt ?? null,
      profiles:profiles.length,verifiedAt:profiles[0]?.source.retrievedAt ?? null,
      ...(check ? {discovery:check} : {})};
  }
  const {access,apiKey}=await sentisenseCredential(directory);
  if (apiKey===undefined) return {status:access,reportDate};
  // One pass per New York day. In normal operation the same five responses
  // produce both the compact daily check and the replayable window.
  const attempts=resolve(directory,"option-attempts");
  await durableDirectory(attempts,0o700);
  try {
    await durableJSON(resolve(attempts,newYorkDate(startedAt)+".json"),{startedAt,reportDate},true);
  } catch(error) {
    if ((error as NodeJS.ErrnoException).code==="EEXIST") return {status:"already_attempted",reportDate};
    throw error;
  }
  const originals:OptionDelivery[]=[], flags:boolean[]=[];
  const reports=[];
  for (const symbol of funds) {
    const route=optionHistoryRoute(symbol);
    const {body,sha256,retrievedAt,temporary,perMinute}=await receive(route,apiKey);
    const doc={route,symbol,sha256,retrievedAt,text:new TextDecoder("utf-8",{fatal:true}).decode(body)};
    reports.push(dailyOptionReport(doc,symbol,reportDate,clock()));
    originals.push(doc);
    flags.push(temporary !== false || perMinute !== 30);
  }
  const capturedAt=clock();
  if (!saved) await durableJSON(dailyOptionFile(root,reportDate),{
    schemaVersion:1,reportDate,startedAt,capturedAt,reports,
  },true);
  if (access==="temporary") await recognizeKeptAccess(directory,apiKey,flags);
  // An upgrade of an old, compact receipt is a new observation at the real
  // verification time. Never rewrite or backdate the original observation.
  const rows=await retainOptionWindow(root,originals,clock());
  return {...info,status:saved?"verified_window":"captured",capturedAt:saved?.capturedAt ?? capturedAt,
    profiles:rows.length,verifiedAt:rows[0].source.retrievedAt,access};
}

const release=await acquirePublicationLock(root,"private-option-window");
let failure:{error:unknown}|undefined;
try {
  const result=await collect();
  const revisions="profiles" in result && result.profiles===5
    ? await reviewOptionUpdates(root,clock()).catch(()=>"review" as const) : null;
  console.log(JSON.stringify({...result,revisions}));
  if (revisions==="review") {
    console.error("Options revision check could not verify the saved history. Original capture preserved.");
    process.exitCode=2;
  } else if (revisions && (revisions.latestBandChanges.length || revisions.changes.some(r=>r.bandsChanged?.length))) {
    console.error("Revised option history affects the ranks. See the private options comparison. No issuance changed.");
  }
  if (process.argv.includes("--offline") && (!("profiles" in result) || result.profiles!==5)) process.exitCode=2;
} catch(error) {
  failure={error};
  throw error;
} finally {
  await finishPublicationLock(release,failure);
}
