/** The publisher alone captures SEC originals. Issue checks can only replay them. */
import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual, promisify } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { buildDisclosureCounts, checkedDay, disclosureMethod, indexFile,
  type CheckedDay, type Cohort, type IndexDay } from "./fund-current-report-index.ts";
import { disclosureWindow, isDisclosureCount } from "./fund-current-reports.ts";
import { iwmEarningsWindow, iwmIndexUrl } from "./iwm-earnings-point.ts";
import { publicBytes } from "./public-source.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { sharedIndex } from "./sec-earnings-archive.ts";
import { filingUrl } from "./sec-filing-counts.ts";
import { filingAggregates,type FilingEvents } from "./filing-events.ts";
import type { Signal } from "./types.ts";

type Issue = {method: string; date: string; days: string[]; verifiedAt: string; proof: string};
const now = () => new Date().toISOString();
const base = (root: string) => join(root, ".consensus", "private-issuer-updates", "v1");
const run = promisify(execFile);

async function privateDir(path: string, create: boolean) {
  if (create) await durableDirectory(path,0o700);
  const info = await lstat(path);
  if (!info.isDirectory() || info.mode & 0o077 || (process.getuid && process.getuid() !== info.uid))
    throw Error("Company filing originals require a private directory");
}

async function getCohort(root: string, at?: string): Promise<Cohort> {
  try {
    const {stdout} = await run("python3", ["-B", "scripts/sec-news-members.py", "--pipe",
      ...(at ? ["--as-of", at] : ["--capture"])],
      {cwd: root, encoding:"utf8", maxBuffer: 1_000_000, timeout: at ? 25_000 : 160_000});
    return JSON.parse(stdout);
  } catch {
    throw Error("Unable to verify fund holdings. Check scripts/sec-news-members.py locally");
  }
}

async function fetchIndex(url: string, limit: number) {
  await sleep(400);
  let modified = "", length = "";
  const r = await publicBytes(url, async (address, init) => {
    const res = await fetch(address, {...init, signal: AbortSignal.timeout(15_000)});
    if (res.status !== 200 || res.redirected || res.url !== url)
      throw Error("Incomplete SEC index response");
    modified = res.headers.get("last-modified") ?? "";
    if (!res.headers.has("content-encoding")) length = res.headers.get("content-length") ?? "";
    return res;
  }, limit, "application/json,text/plain,*/*");
  if (!Number.isFinite(Date.parse(modified)) || (length && Number(length) !== r.bytes.length))
    throw Error("Undated or partial SEC daily index");
  return indexFile(url, r.bytes, new Date(modified).toISOString(), r.retrievedAt);
}

async function collectDay(root: string, day: string, following: string): Promise<IndexDay> {
  const window = iwmEarningsWindow(following);
  const saved = window && window.prior.session === day ? await sharedIndex(root, window, now()) : null;
  const index = saved ? indexFile(saved.url, saved.body, saved.modifiedAt!, saved.receivedAt) :
    await fetchIndex(iwmIndexUrl(day), 12_000_000);
  return {day, index, master: await fetchIndex(filingUrl(day), 4_000_000)};
}

export async function disclosureBundle(root: string, cutoff: string, collect: boolean) {
  const window = disclosureWindow(cutoff);
  if (!window) return null;
  const dir = base(root), indexes = join(dir, "indexes"), issues = join(dir, "issues");
  const path = join(issues, window.date + ".json");
  const saved = await readResearchReceipt<Issue>(path);
  if (!saved && !collect) return null;
  if (saved && (!rangeInstant(saved.verifiedAt) || saved.verifiedAt > cutoff || saved.verifiedAt > now() ||
      saved.method !== disclosureMethod || saved.date !== window.date || !isDeepStrictEqual(window.days, saved.days)))
    throw Error("Changed or late issuer sample for this issue");
  const fresh = !saved && collect;
  const cohort = await getCohort(root, saved?.verifiedAt);
  for (const path of [dir,indexes,issues]) await privateDir(path,fresh);
  const checked: CheckedDay[] = [];
  const start = Date.now();
  for (const [i,day] of window.days.entries()) {
    const file = join(indexes, day + ".json");
    const cached = await readResearchReceipt<IndexDay>(file);
    if (!cached && (!fresh || Date.now() - start > 65_000)) throw Error("Missing SEC index for " + day);
    const following = window.days[i+1] ?? window.date;
    const item = cached ?? await collectDay(root, day, following + "T12:00:00.000Z");
    checked.push(checkedDay(item,day,saved?.verifiedAt ?? now()));
    if (!cached) {
      if (Buffer.byteLength(JSON.stringify(item,null,2)) >= 4_000_000) throw Error("Oversized SEC index pair");
      await durableJSON(file,item,true);
    }
  }
  const verifiedAt = saved?.verifiedAt ?? now();
  if (disclosureWindow(verifiedAt)?.date !== window.date) throw Error("SEC capture missed the issue window");
  const {proof,signals} = buildDisclosureCounts(cohort,checked,verifiedAt);
  if (saved) {
    if (saved.proof !== proof) throw Error("Company filing receipt no longer matches original evidence");
  } else {
    const issue: Issue = {method: disclosureMethod, date: window.date, days: window.days, verifiedAt, proof};
    await durableJSON(path,issue,true);
  }
  return {signals, cohort, checked, proof, verifiedAt};
}

export type DisclosureBundle = NonNullable<Awaited<ReturnType<typeof disclosureBundle>>>;
export const prepareDisclosureCounts = async (root:string) => (await disclosureBundle(root,now(),true))?.signals ?? [];
export const loadDisclosureCounts = async (root:string, cutoff:string) => (await disclosureBundle(root,cutoff,false))?.signals ?? [];

export async function verifyDisclosureOriginals(root: string, signals: Signal[], cutoff: string, events?: FilingEvents) {
  const actual = signals.filter(isDisclosureCount);
  if (!actual.length && events===undefined) return;
  const bundle = await disclosureBundle(root,cutoff,false);
  if (!bundle || !actual.length || !isDeepStrictEqual(actual,bundle.signals))
    throw Error("Company disclosure counts differ from SEC originals");
  if(events!==undefined){
    const {readFilingEvents}=await import("./filing-event-source.ts");
    if(!isDeepStrictEqual(events,filingAggregates(await readFilingEvents(root,bundle,cutoff),bundle.signals)))
      throw Error("Filing topics differ from the issuer roster and dated EDGAR originals");
  }
}
