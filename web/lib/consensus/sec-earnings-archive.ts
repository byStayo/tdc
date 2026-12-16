/** Bounded acquisition and immutable, offline replay for EDGAR earnings
 * screens. No data from a different session or an incomplete attempt. */
import {createHash} from "node:crypto";
import {constants} from "node:fs";
import {lstat,open} from "node:fs/promises";
import {isAbsolute,join} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {gzipSync,gunzipSync} from "node:zlib";
import {durableDirectory,durableJSON} from "../publication-storage.ts";
import {publicDate} from "../public-normalization.ts";
import {iwmEarningsWindow,iwmIndexUrl} from "./iwm-earnings-point.ts";
import {publicBytes} from "./public-source.ts";
import {rangeInstant} from "./regular-session-range.ts";

const data="https://data.sec.gov";
const maxBytes=60_000_000;
function requireSource(condition:unknown,reason:string){if(!condition)throw Error("SEC evidence: "+reason);}
const submissions = (cik: string) => data + "/submissions/CIK" + cik.padStart(10, "0") + ".json";
// This is the single-concept view of the company facts API. No bulk companyfacts download.
const netIncome = (cik: string) => data + "/api/xbrl/companyconcept/CIK" + cik.padStart(10, "0") + "/us-gaap/NetIncomeLoss.json";
const digest = (body: Buffer | string) => createHash("sha256").update(body).digest("hex");
const accession = /^\d{10}-\d\d-\d{6}$/;
const sha = /^[a-f0-9]{64}$/;
const iso = (date: string) => typeof date === "string" && !!date && publicDate(date) === date && date.length === 10;
const sameCik = (value: unknown, expected: string) => value === expected || value === expected.padStart(10, "0") ||
  value === Number(expected);
const clock = () => new Date().toISOString();
const parsed = (doc: Document) => JSON.parse(doc.body.toString("utf8"));
type Window = NonNullable<ReturnType<typeof iwmEarningsWindow>>;
type Delivery = {url: string; sha256: string; size: number; receivedAt: string; modifiedAt: string | null};
type Document = Delivery & {body: Buffer};
type Read = (url: string, limit: number, cached?: Document) => Promise<Document>;
type Source = {method: string; prior: string; target: string; documents: Delivery[]};

export {submissions,netIncome,digest,accession,iso,sameCik,parsed};
export type {Document,Read,Source,Window};
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";
type Archive = "private-iwm-filing-earnings" | "private-sec-income-breadth" | "private-iwm-statutory-income";
async function folder(root: string, area: Archive, create = false, version: "v1"|"v2" = "v1") {
  requireSource(isAbsolute(root), "an absolute project directory is required");
  let dir = root;
  for (const part of [".consensus",area,version]) {
    dir = join(dir, part);
    if (create) await durableDirectory(dir, 0o700);
    const stat = await lstat(dir);
    requireSource(stat.isDirectory() && (part === ".consensus" || !(stat.mode & 0o077)), "unsafe original directory");
  }
  return dir;
}
async function readPrivate(file: string, limit: number) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    requireSource(stat.isFile() && !(stat.mode & 0o077) && stat.size > 0 && stat.size <= limit, "unsafe source file");
    return JSON.parse(await handle.readFile("utf8"));
  } finally { await handle.close(); }
}
async function store(file: string, value: unknown) {
  try { await durableJSON(file, value, true); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  }
  return true;
}
function loadBytes(dir: string, doc: Delivery) {
  return readPrivate(join(dir, doc.sha256 + ".json"), doc.size * 2 + 512).then(data => {
    requireSource(typeof data === "string", "invalid compressed source");
    const body = gunzipSync(Buffer.from(data, "base64"), {maxOutputLength: doc.size});
    requireSource(body.length === doc.size && digest(body) === doc.sha256, "SEC body changed");
    return body;
  });
}

// The nightly index can be large. Only reuse its exact bytes after checking
// the IWM capture's original URL, session, digest, length and release times.
export async function sharedIndex(root:string,window:Window,at:string):Promise<Document|undefined>{
  let dir:string,source:Source;
  try {
    dir=await folder(root,"private-iwm-filing-earnings");
    source=await readPrivate(join(dir,window.target.session+".json"),90_000);
  } catch(error){ if(missing(error))return; throw error; }
  const doc=source.documents[0];
  requireSource(source.method==="iwm-filing-earnings-v1" && source.prior===window.prior.session &&
    source.target===window.target.session && doc.url===iwmIndexUrl(source.prior) && sha.test(doc.sha256) &&
    rangeInstant(doc.receivedAt) && doc.receivedAt<=at && rangeInstant(doc.modifiedAt) &&
    doc.modifiedAt>=window.indexAfter && doc.modifiedAt<=doc.receivedAt &&
    Number.isSafeInteger(doc.size) && doc.size>0 && doc.size<=12_000_000,"unverified nightly index");
  return {...doc,body:await loadBytes(dir,doc)};
}

// Reuse an exact delivery for this SEC index only. All bytes are validated
// again under the new screen's own issuer, period and class requirements.
async function retainedDelivery(root: string, window: Window, index: Delivery, at: string, url: string, limit: number) {
  for (const [area,method] of [["private-iwm-filing-earnings","iwm-filing-earnings-v1"],
    ["private-sec-income-breadth","listed-income-v1"],["private-iwm-statutory-income","iwm-statutory-income-v1"]] as const) {
    let dir: string, source: Source;
    try {
      dir = await folder(root,area);
      source = await readPrivate(join(dir,window.target.session+".json"),90_000);
    } catch(error) { if (missing(error)) continue; throw error; }
    if (source.prior !== window.prior.session || source.target !== window.target.session ||
        source.method !== method || source.documents[0].url !== index.url ||
        source.documents[0].sha256 !== index.sha256 || source.documents[0].modifiedAt !== index.modifiedAt) continue;
    const matches = source.documents.filter(d => d.url === url);
    if (matches.length !== 1) continue;
    const doc = matches[0];
    requireSource(sha.test(doc.sha256) && Number.isSafeInteger(doc.size) && doc.size > 0 && doc.size <= limit &&
      rangeInstant(doc.receivedAt) && doc.receivedAt <= at && doc.modifiedAt === null, "invalid SEC shared delivery");
    if (doc.receivedAt >= index.receivedAt) return {...doc, body: await loadBytes(dir, doc)};
  }
}

type Specification<T,U extends {signals:unknown[]; summary:object}> = {
  area:Archive;method:string;min:number;max:number;version?:"v1"|"v2";
  derive:(read:Read,window:Window,root?:string)=>Promise<T>;
  output:(source:Source,stats:T)=>U;
};

export function earningsArchive<T,U extends {signals:unknown[];summary:object}>(
  {area,method,min,max,derive,output,version="v1"}:Specification<T,U>
) {
  async function replay(root: string, window: Window, cutoff: string) {
    let dir: string, source: Source;
    try {
      dir = await folder(root, area, false, version);
      source = await readPrivate(join(dir, window.target.session + ".json"), 90_000);
    } catch (error) { if (missing(error)) return null; throw error; }
    requireSource(source.method === method && source.prior === window.prior.session && source.target === window.target.session &&
      Array.isArray(source.documents) && source.documents.length >= min && source.documents.length <= max,
      "wrong source manifest");
    let i = 0, size = 0;
    const result = await derive(async (url, limit) => {
      const doc = source.documents[i++];
      const rosterFile = area !== "private-sec-income-breadth" && (i === 4 || i === 5);
      requireSource(doc && doc.url === url && sha.test(doc.sha256) && Number.isSafeInteger(doc.size) &&
        doc.size > 0 && doc.size <= limit && (size += doc.size) <= maxBytes && rangeInstant(doc.receivedAt) &&
        doc.receivedAt <= cutoff && doc.receivedAt <= clock() && doc.receivedAt < window.target.openAt &&
        (rosterFile || doc.receivedAt >= source.documents[0].receivedAt) &&
        (i === 1 || doc.modifiedAt === null), "invalid original URL, clock or size");
      return {...doc, body: await loadBytes(dir, doc)};
    }, window);
    requireSource(i === source.documents.length, "surplus SEC evidence");
    return output(source, result);
  }

  async function prepare(root: string) {
    const start = clock(), window = iwmEarningsWindow(start);
    if (!window) return {status: "outside-nightly-window"};
    const saved = await replay(root, window, start);
    if (saved) return saved.summary;
    const dir = await folder(root, area, true, version);
    const source: Source = {method, prior: window.prior.session, target: window.target.session, documents: []};
    const bodies = new Map<string, Buffer>();
    let total = 0;
    const stats = await derive(async (url, limit, cached) => {
      requireSource(clock() < window.target.openAt && total < maxBytes, "capture window or byte budget exhausted");
      let doc = cached;
      if(!doc && area!=="private-iwm-filing-earnings" && !source.documents.length)
        doc=await sharedIndex(root,window,start);
      if(!doc && area==="private-iwm-statutory-income" && source.documents.length)
        doc=await retainedDelivery(root,window,source.documents[0],start,url,limit);
      if (!doc) {
        // Serial requests with no retries, below three per second. Stop on any
        // missing, throttled or challenged endpoint rather than select a subset.
        await sleep(350);
        let modifiedAt: string | null = null;
        const response = await publicBytes(url, async (request, init) => {
          const result = await fetch(request, init);
          requireSource(!result.redirected && (!result.url || result.url === request), "redirected response");
          if (result.ok) {
            requireSource(result.status === 200, "incomplete SEC response");
            if (url === iwmIndexUrl(window.prior.session)) {
              const last = result.headers.get("Last-Modified");
              if (last) modifiedAt = new Date(last).toISOString();
            }
          }
          return result;
        }, Math.min(limit, maxBytes - total));
        doc = {url, modifiedAt, receivedAt: response.retrievedAt, size: response.bytes.length,
          sha256: response.sha256, body: response.bytes};
      }
      const {body, ...metadata} = doc;
      requireSource(doc.size > 0 && doc.size <= limit && (total += doc.size) <= maxBytes &&
        doc.receivedAt < window.target.openAt && (!cached || (doc.receivedAt <= clock() && doc.url === url)),
        "late or oversized SEC response");
      bodies.set(doc.sha256, body);
      requireSource(source.documents.length < max, "SEC request budget exceeded");
      source.documents.push(metadata);
      return doc;
    }, window, root);
    output(source, stats);
    // An incomplete run never retains a body from a failed response or
    // registers a target. Identical fund originals are stored just once.
    for (const doc of source.documents) {
      const file = join(dir, doc.sha256 + ".json");
      const body = bodies.get(doc.sha256)!;
      if (!await store(file, gzipSync(body).toString("base64"))) await loadBytes(dir, doc);
    }
    requireSource(clock() < window.target.openAt, "market opened before acquisition completed");
    await store(join(dir, window.target.session + ".json"), source);
    const original = await replay(root, window, clock());
    if (!original) throw Error("SEC evidence: missing saved evidence");
    return original.summary;
  }

  return {prepare,replay};
}
