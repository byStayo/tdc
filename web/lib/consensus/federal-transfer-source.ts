import { readDocument } from "./read-document.ts";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { immutableSourceReceipt } from "../publication-storage.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { publicBytes, type Fetcher } from "./public-source.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import { FEDERAL_RETIREMENT_INDEX, boardMonth, federalMinutesURL } from "./federal-transfer-url.ts";
import { FEDERAL_TRANSFERS, federalTransferSignal, reviewMatchesMonth, transferMonths, validateFederalTransfers } from "./federal-transfers.ts";
import type { Signal } from "./types.ts";

const version = "frtib-monthly-us-equity-transfers-v1";
const current = () => new Date().toISOString();
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const calendar = (day: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "long" }).format(new Date(day));
const dir = (root: string) => join(root, ".consensus/private-frtib/v1");
const dataPath = (root: string) => join(dir(root), "bytes");
type Reference = { url: string; retrievedAt: string; sha256: string };
type Meeting = { url: string; meeting: string };
type Chart = { values: number[]; page: number; mode: "native" | "reviewed-scan" };
type Bundle = { version: typeof version; index: Reference; minutes: Reference[]; reports: Reference[] };
type OcrReceipt = {document:string; page:number; raster:string; tsv:string};
type Item = { raw: string; date: string; meeting?: string; ocr?: OcrReceipt; export?:boolean };
const reviewedScan = "3185db0c9bad1bbbb513c1fe11b0fec8713ad65e3351a1d7acd8d0e113d32b9b";
const reviewedOCR = "b0b3dfc86e5ea5da20ed79efddafde603e41d42d7af8f7d03c9cea5b40c8040b";
const scanName = "ocr-" + reviewedScan + ".json";

export function verifyFederalOcr(doc: OcrReceipt) {
  exact(doc, ["document", "page", "raster", "tsv"]);
  const { document, page, raster, tsv } = doc;
  if (document !== reviewedScan || page !== 12 || typeof tsv !== "string" ||
      sha(JSON.stringify({document,page,raster,tsv})) !== reviewedOCR) throw Error("Federal chart OCR differs from review");
}
type Bytes = { raw: string };
function exact(item: object, keys: string[]) {
  if (!item || typeof item !== "object" || !isDeepStrictEqual(Object.keys(item).sort(), keys.slice().sort()))
    throw Error("Incorrect federal record shape");
}

export function federalSourceIndex(text: string, at: string) {
  const header = [...text.matchAll(/Most recent board meeting minutes:\s*<a href="(\/meeting_minutes\/(20\d\d)\/\2([A-Za-z]{3,4})\.pdf)"[^>]*>[^<]*<button [^>]*>([^<]+)<\/button><\/a>\s*Updated: ([A-Za-z]+ \d{1,2}, 20\d\d)<\/p>/g)];
  if (header.length !== 1 || !rangeInstant(at)) throw Error("Missing FRTIB board publication date");
  const [, path, yy, m, caption, date] = header[0];
  const update = Date.parse(date + " 00:00 UTC");
  const month = boardMonth.indexOf(m);
  if (!Number.isFinite(update) || calendar(new Date(update).toISOString()) !== date || month < 0 ||
    caption !== yy + m + ".pdf" || path !== new URL(federalMinutesURL(+yy, month + 1)).pathname)
    throw Error("Invalid FRTIB board directory");
  const updated = new Date(update).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(+yy, month, 0)).toISOString().slice(0, 10);
  if (updated > newYorkDate(at) || updated <= last) throw Error("Future or stale FRTIB directory update");
  const hrefs = [...text.matchAll(/href="(\/meeting_minutes\/20\d\d\/20\d\d[A-Za-z]{3,4}\.pdf)"/g)].map(m => m[1]);
  if (hrefs[0] !== path || hrefs[1] !== path) throw Error("FRTIB latest and year listings differ");
  for (const link of hrefs.slice(1)) {
    const match = /^\/meeting_minutes\/(20\d\d)\/(20\d\d)([A-Za-z]{3,4})\.pdf$/.exec(link);
    if (!match || match[1] < yy) continue;
    const listed = boardMonth.indexOf(match[3]);
    if (match[1] !== match[2] || match[1] > yy || listed < 0 || listed > month)
      throw Error("FRTIB directory contains an unexpected meeting");
  }
  const entries = transferMonths(last).map(end => {
    const day = new Date(Date.parse(end) + 86400000);
    const url = federalMinutesURL(day.getUTCFullYear(), day.getUTCMonth() + 1);
    const expected = new URL(url).pathname;
    if (hrefs.slice(1).filter(path => path === expected).length !== 1)
      throw Error("No unique monthly meeting in the FRTIB directory");
    return { date: end, url };
  });
  if (entries.some(({ url }, i) => new URL(url).pathname !== hrefs[3 - i])) throw Error("Out of sequence FRTIB minutes");
  return { updated, entries };
}

// Keep PDFs off the argument list. Only the whitelisted official originals are passed to Poppler.
async function extract<T>(input: Item[]): Promise<T[]> {
  const stdout = await readDocument({ report: "federal", data: JSON.stringify(input) });
  const output = JSON.parse(stdout);
  if (!Array.isArray(output) || output.length !== input.length) throw Error("Federal attachment count changed");
  return output;
}

export function verifiedTransferAmounts(values: number[]) {
  if (!Array.isArray(values) || values.length !== 7 ||
    !values.every(v => Number.isSafeInteger(v) && Math.abs(v) <= 100000) ||
    Math.abs(values.reduce((a, b) => a + b, 0)) > 3) throw Error("Seven rounded federal transfers do not balance");
  return { large: values[2], remaining: values[3] };
}

const rawName = (hash: string) => hash + ".json";
function rawString(doc: Bytes, hash: string, maximum: number) {
  exact(doc, ["raw"]);
  if (typeof doc.raw !== "string" || !doc.raw || doc.raw.length > 4_000_000) throw Error("Invalid FRTIB bytes");
  const buf = Buffer.from(doc.raw, "base64");
  if (buf.length > maximum || buf.toString("base64") !== doc.raw || sha(buf) !== hash) throw Error("Federal original changed");
  return doc.raw;
}
function checkRef(r: Reference, url: string, cutoff: string, earliest: string) {
  exact(r, ["url", "sha256", "retrievedAt"]);
  if (r.url !== url || !rangeInstant(r.retrievedAt) || r.retrievedAt < earliest || r.retrievedAt > cutoff ||
    !/^[a-f0-9]{64}$/.test(r.sha256)) throw Error("Inconsistent FRTIB document reference");
}

async function original(root: string, r: Reference, max = 2_940_000) {
  const doc = await readResearchReceipt<Bytes>(join(dataPath(root), rawName(r.sha256)));
  if (!doc) throw Error("A federal source file is missing");
  return rawString(doc, r.sha256, max);
}
async function record(root: string, url: string, fetcher: Fetcher) {
  const html = url === FEDERAL_RETIREMENT_INDEX, maximum = html ? 640_000 : 2_940_000;
  const { bytes, sha256, retrievedAt } = await publicBytes(url, fetcher, maximum, html ? "text/html" : "application/pdf");
  if (!html && !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw Error("Not an FRTIB report");
  const name = rawName(sha256);
  const have = await readResearchReceipt<Bytes>(join(dataPath(root), name));
  if (have) rawString(have, sha256, maximum);
  else await immutableSourceReceipt(dataPath(root), name, async () => ({ raw: bytes.toString("base64") }),
    d => rawString(d, sha256, maximum));
  return { url, retrievedAt, sha256 };
}

async function readDirectory(root: string, index: Reference, cutoff: string) {
  checkRef(index, FEDERAL_RETIREMENT_INDEX, cutoff, "2026-01-01T00:00:00.000Z");
  const raw = await original(root, index, 640000);
  return federalSourceIndex(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(raw, "base64")), index.retrievedAt);
}
async function reviewsFor(root: string, index: Reference, minutes: Reference[], cutoff: string) {
  const { entries, updated } = await readDirectory(root, index, cutoff);
  if (!Array.isArray(minutes) || minutes.length !== 3) throw Error("Incomplete FRTIB minutes");
  const docs = await Promise.all(entries.map(async ({ url, date }, i) => {
    checkRef(minutes[i], url, cutoff, index.retrievedAt);
    return { date, raw: await original(root, minutes[i]) };
  }));
  const meetings = await extract<Meeting>(docs);
  for (const [i, m] of meetings.entries()) {
    exact(m, ["url", "meeting"]);
    const followingMonth = new Date(Date.parse(entries[i].date) + 86400000).toISOString().slice(0, 7);
    if (!reviewMatchesMonth(m.url, entries[i].date) || !rangeInstant(m.meeting + "T00:00:00.000Z") ||
      !m.meeting.startsWith(followingMonth + "-") || m.meeting > updated)
      throw Error("FRTIB attachment does not match the minutes");
  }
  return { entries, updated, meetings };
}

async function reconstruct(root: string, bundle: Bundle, cutoff: string, retainOcr = false) {
  exact(bundle, ["version", "index", "minutes", "reports"]);
  const { index, minutes, reports } = bundle;
  if (bundle.version !== version || !rangeInstant(cutoff) || !Array.isArray(reports) || reports.length !== 3)
    throw Error("Expected three complete board reports");
  const { entries, updated, meetings } = await reviewsFor(root, index, minutes, cutoff);
  const lastMeeting = minutes.map(m => m.retrievedAt).sort().at(-1)!;
  const files = await Promise.all(meetings.map(async ({ meeting, url }, i) => {
    checkRef(reports[i], url, cutoff, lastMeeting);
    const item: Item = { raw: await original(root, reports[i]), meeting, date: entries[i].date };
    if (reports[i].sha256 === reviewedScan) {
      const ocr = await readResearchReceipt<OcrReceipt>(join(dir(root), scanName));
      if (ocr !== null) { verifyFederalOcr(ocr); item.ocr = ocr; }
      else if (retainOcr) item.export = true;
    }
    return item;
  }));
  const retrievedAt = reports.map(r => r.retrievedAt).sort().at(-1)!;
  if (newYorkDate(index.retrievedAt) !== newYorkDate(retrievedAt)) throw Error("Split-day TSP capture");
  const amounts = await extract<Chart & {ocr?:OcrReceipt}>(files);
  let fresh: OcrReceipt | undefined;
  const rows = amounts.map((a, i) => {
    if ("ocr" in a) {
      if (!files[i].export || a.mode !== "reviewed-scan" || a.page !== 12 || !a.ocr || fresh)
        throw Error("Unexpected federal chart OCR");
      verifyFederalOcr(a.ocr);
      fresh = a.ocr;
      exact(a, ["mode", "page", "values", "ocr"]);
    } else exact(a, ["mode", "page", "values"]);
    if (!Number.isInteger(a.page) || a.page < 1 || a.page > 36 || !["native", "reviewed-scan"].includes(a.mode))
      throw Error("Invalid federal report page");
    return { date: entries[i].date, ...verifiedTransferAmounts(a.values) };
  });
  const signal = federalTransferSignal(rows, { updated, report: reports[2].url, retrievedAt, sha256: sha(JSON.stringify(bundle)) }, cutoff);
  if (fresh) {
    const receipt = fresh;
    await immutableSourceReceipt(dir(root), scanName, async () => receipt, verifyFederalOcr);
  }
  return signal;
}

function fileFor(at: string) {
  if (!rangeInstant(at)) throw Error("Invalid federal retrieval time");
  return newYorkDate(at) + ".json";
}

export async function loadFederalTransfers(root: string, cutoff: string) {
  return currentBundle(root, cutoff, false);
}
async function currentBundle(root: string, cutoff: string, retainOcr: boolean) {
  const bundle = await readResearchReceipt<Bundle>(join(dir(root), fileFor(cutoff)));
  if (!bundle) return null;
  const row = await reconstruct(root, bundle, cutoff, retainOcr);
  if (fileFor(row.source.retrievedAt) !== fileFor(cutoff)) throw Error("Wrong TSP retrieval date");
  return row;
}

export async function collectFederalTransfers(root: string, fetcher: Fetcher = fetch) {
  const now = current();
  const existing = await currentBundle(root, now, true);
  if (existing) return existing;
  const index = await record(root, FEDERAL_RETIREMENT_INDEX, fetcher);
  const minutes: Reference[] = [], reports: Reference[] = [];
  for (const entry of (await readDirectory(root, index, current())).entries)
    minutes.push(await record(root, entry.url, fetcher));
  for (const item of (await reviewsFor(root, index, minutes, current())).meetings)
    reports.push(await record(root, item.url, fetcher));
  const fresh: Bundle = { version, index, minutes, reports };
  const signal = await reconstruct(root, fresh, current(), true);
  const name = fileFor(index.retrievedAt);
  if (name !== fileFor(current())) throw Error("TSP check crossed midnight");
  await immutableSourceReceipt(dir(root), name, async () => fresh, winner => {
    if (!isDeepStrictEqual(fresh, winner)) throw Error("Concurrent federal retirement capture");
  });
  return signal;
}

export async function verifyFederalTransfers(root: string, signals: Signal[], cutoff: string) {
  validateFederalTransfers(signals, cutoff);
  const row = signals.find(s => s.id === FEDERAL_TRANSFERS);
  if (row && !isDeepStrictEqual(row, await loadFederalTransfers(root, cutoff))) throw Error("TSP source report differs from issue");
}
