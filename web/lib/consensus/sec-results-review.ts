import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { gzipSync, gunzipSync } from "node:zlib";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { publicDate, secDocumentUrl } from "../public-normalization.ts";
import { iwmEarningsWindow, iwmIndexUrl } from "./iwm-earnings-point.ts";
import { type Fetcher, publicBytes } from "./public-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import type { ReviewedSource } from "./reviewed.ts";
import { sharedIndex } from "./sec-earnings-archive.ts";
import { sourceFailureKind } from "./source-failure.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";

// Fixed editorial beat, independent of the registered SEC breadth studies.
// CIKs checked against the SEC ticker/exchange directory on December 14, 2026.
const issuers: Readonly<Record<string, string>> = {
  "320193": "AAPL", "1045810": "NVDA", "789019": "MSFT", "1652044": "GOOGL", "1018724": "AMZN",
  "1326801": "META", "1318605": "TSLA", "1730168": "AVGO", "1067983": "BRK-B", "19617": "JPM",
  "59478": "LLY", "104169": "WMT", "1341439": "ORCL", "1403161": "V", "1141391": "MA",
  "70858": "BAC", "2488": "AMD", "2115436": "XOM", "200406": "JNJ", "354950": "HD",
  "80424": "PG", "1551152": "ABBV", "93410": "CVX", "18230": "CAT", "310158": "MRK",
  "886982": "GS", "4962": "AXP", "731766": "UNH", "21344": "KO", "63908": "MCD",
  "1744489": "DIS", "858877": "CSCO", "12927": "BA", "51143": "IBM", "1108524": "CRM",
  "318154": "AMGN", "773840": "HON", "732712": "VZ", "89800": "SHW", "86312": "TRV",
  "66740": "MMM", "320187": "NKE", "909832": "COST", "804328": "QCOM", "1065280": "NFLX",
  "50863": "INTC", "1046179": "TSM", "723125": "MU", "940944": "DRI", "771497": "ABM",
  "796343": "ADBE", "794170": "TOL", "1397187": "LULU", "936395": "CIEN", "1528849": "RH",
  "866787": "AZO", "1261333": "DOCU", "1441816": "MDB", "1766502": "CHWY", "1326380": "GME",
  "726958": "CASY", "1639300": "OLLI", "812011": "MTN", "1571996": "DELL", "1321655": "PLTR",
  "72971": "WFC", "1090727": "UPS", "1048911": "FDX", "1467373": "ACN",
};
const area = ".editorial/release-review/results";
const day = 86400000;
const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const iso = (s: string) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
type Document = Awaited<ReturnType<typeof publicBytes>>;
type Archive = { url: string; retrievedAt: string; sha256: string; gzip: string };
type Filing = { date: string; cik: string; accession: string; amendment?: boolean };
type Reader = (url: string, size: number) => Promise<Document>;
const pack = (url: string, d: Document): Archive => ({
  url, retrievedAt: d.retrievedAt, sha256: d.sha256, gzip: gzipSync(d.bytes).toString("base64"),
});
function unpack(d: Archive, url: string, limit: number, asOf: string) {
  if (!d || d.url !== url || !iso(d.retrievedAt) || d.retrievedAt > asOf ||
    typeof d.gzip !== "string" || d.gzip.length > 3_900_000) throw Error("Invalid SEC source receipt");
  const bytes = gunzipSync(Buffer.from(d.gzip, "base64"), { maxOutputLength: limit });
  if (!bytes.length || digest(bytes) !== d.sha256) throw Error("SEC original changed");
  return bytes;
}

// EDGAR follows the federal calendar, including Columbus Day and Veterans
// Day, and accepts transmissions through 10 p.m. ET. Fail closed on unknown
// weekdays. Never infer a holiday from a missing file.
// https://www.sec.gov/submit-filings/filer-support-resources/edgar-calendar
// https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/
const holidays = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-03",
  "2026-09-07", "2026-10-12", "2026-11-11", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-05-31", "2027-06-18", "2027-07-05",
  "2027-09-06", "2027-10-11", "2027-11-11", "2027-11-25", "2027-12-24",
]);

export function completedResultsDays(asOf: string) {
  if (!iso(asOf)) throw Error("Invalid SEC results cutoff");
  const dates: string[] = [];
  const start = Date.parse(newYorkDate(asOf));
  for (let n = 0; n <= 7; n++) {
    const d = new Date(start - n * day);
    const date = d.toISOString().slice(0, 10);
    if (d.getUTCDay() % 6 === 0 || holidays.has(date)) continue;
    const end = newYorkTimestamp(date.replaceAll("-", "") + "T220000")!;
    if (end > asOf || Date.parse(asOf) - Date.parse(end) > 7 * day) continue;
    dates.push(date);
  }
  return dates;
}

export function resultsCandidates(bytes: Buffer, date: string): Filing[] {
  const index = JSON.parse(bytes.toString("utf8"));
  if (!Array.isArray(index) || !index.length || index.length > 80000 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) || publicDate(date) !== date) throw Error("Invalid SEC daily results index");
  const stamp = date.replaceAll("-", "");
  const rows: Filing[] = [], seen = new Set<string>();
  let sameDate = false;
  for (const { dateFiled, formType, fileName, cik } of index) {
    if (typeof dateFiled !== "string" || !/^\d{8}$/.test(dateFiled) || dateFiled > stamp ||
      typeof cik !== "string" || !/^[1-9]\d{0,9}$/.test(cik) || typeof formType !== "string" ||
      typeof fileName !== "string" || !fileName.startsWith("edgar/data/" + cik + "/"))
      throw Error("Unexpected SEC daily results row");
    if (dateFiled !== stamp) continue;
    sameDate = true;
    if (!issuers[cik] || (formType !== "8-K" && formType !== "8-K/A")) continue;
    const accession = fileName.slice(-24, -4);
    if (!/^\d{10}-\d{2}-\d{6}$/.test(accession) || fileName !== "edgar/data/" + cik + "/" + accession + ".txt" ||
      seen.has(accession)) throw Error("Ambiguous results filing");
    seen.add(accession);
    rows.push({ date, cik, accession, ...(formType === "8-K/A" ? { amendment: true } : {}) });
  }
  if (!sameDate) throw Error("No filings match the requested SEC date");
  return rows;
}

export async function indexForReview(root: string, date: string, asOf: string, read?: Reader) {
  const folder = join(root, area);
  const url = iwmIndexUrl(date);
  const file = join(folder, "index-" + date + ".json");
  let record = await readResearchReceipt<Archive>(file);
  if (!record) {
    if (!read) throw Error("Missing SEC results index");
    const w = iwmEarningsWindow(asOf);
    const doc = w?.prior.session === date ? await sharedIndex(root, w, asOf) : undefined;
    const bytes = doc ? { bytes: doc.body, sha256: doc.sha256, retrievedAt: doc.receivedAt } : await read(url, 12_000_000);
    record = pack(url, bytes);
    const rows = resultsCandidates(unpack(record, url, 12_000_000, new Date().toISOString()), date);
    if (record.retrievedAt < newYorkTimestamp(date.replaceAll("-", "") + "T220000")!) throw Error("Incomplete SEC filing day");
    await durableDirectory(folder, 0o700);
    await durableJSON(file, record, true);
    return rows;
  }
  if (record.retrievedAt < newYorkTimestamp(date.replaceAll("-", "") + "T220000")!) throw Error("Premature SEC receipt");
  return resultsCandidates(unpack(record, url, 12_000_000, asOf), date);
}

export function resultsIndexURL(f: Filing) {
  if (!/^\d{1,10}$/.test(f.cik) || !issuers[f.cik] || !/^\d{10}-\d{2}-\d{6}$/.test(f.accession))
    throw Error("Unrecognized issuer or accession");
  return secDocumentUrl(f.cik, f.accession, f.accession + "-index.htm")!;
}

export async function resultsDocument(root: string, f: Filing, stage: "index" | "release", url: string, read?: Reader) {
  const base = resultsIndexURL(f);
  if (stage === "index" ? url !== base : !url.startsWith(base.slice(0, base.lastIndexOf("/") + 1)) ||
    url === base || url !== secDocumentUrl(f.cik, f.accession, url.split("/").at(-1)!))
    throw Error("Invalid results exhibit origin");
  const path = join(root, area, f.accession + "-" + stage + ".json");
  const size = stage === "index" ? 500_000 : 5_000_000;
  const saved = await readResearchReceipt<Archive>(path);
  if (!saved && !read) throw Error("Missing SEC results original");
  const record = saved ?? pack(url, await read!(url, size));
  const bytes = unpack(record, url, size, new Date().toISOString());
  const document = { bytes, sha256: record.sha256, retrievedAt: record.retrievedAt };
  if (!saved) {
    // An upstream error page must never become an immutable original.
    if (stage === "index") resultsExhibit(f, document);
    else if (!/^EX-99\.0?1\s/i.test(documentIntro(bytes))) throw Error("Unexpected SEC exhibit body");
    await durableJSON(path, record, true);
  }
  return document;
}

export function resultsExhibit(f: Filing, index: Document) {
  if (f.amendment) throw Error("Amended results require separate review");
  const base = resultsIndexURL(f);
  const html = index.bytes.toString("utf8");
  const text = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|\s/g, " ").replace(/ +/g, " ");
  const head = /Form 8-K - Current report SEC Accession No\. (\d{10}-\d{2}-\d{6}) Filing Date (\d{4}-\d\d-\d\d) Accepted (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) Documents \d+ Period of Report (\d{4}-\d\d-\d\d) /.exec(text);
  if (!head || publicDate(f.date) !== f.date || !/^\d{4}-\d\d-\d\d$/.test(f.date) || head[1] !== f.accession || head[2] !== f.date || head[3] > f.date ||
    publicDate(head[5]) !== head[5] || head[5] > f.date || !text.includes("(Filer) CIK : " + f.cik.padStart(10, "0") + " ") ||
    !iso(index.retrievedAt) || digest(index.bytes) !== index.sha256)
    throw Error("SEC filing index and company differ");
  const accepted = newYorkTimestamp(head[3].replaceAll("-", "") + "T" + head[4].replaceAll(":", ""));
  if (!accepted || accepted > index.retrievedAt) throw Error("Invalid EDGAR acceptance clock");
  if (!text.includes("Item 2.02:")) return null;
  if (!text.includes("Item 2.02: Results of Operations and Financial Condition") ||
    !text.includes("Item 9.01: Financial Statements and Exhibits")) throw Error("Unexpected results filing");
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .filter(m => /<td\b[^>]*>\s*EX-99\.0?1\s*<\/td>/i.test(m[1]));
  const links = rows.length === 1 ? [...rows[0][1].matchAll(/\bhref="([^"]+)"/gi)] : [];
  if (links.length !== 1) throw Error("Results need one EX-99.1");
  const path = links[0][1], filename = path.split("/").at(-1)!;
  const url = secDocumentUrl(f.cik, f.accession, filename);
  if (!url || url === base || !/^[A-Za-z0-9][\w.-]*\.htm$/i.test(filename) || path !== new URL(url).pathname)
    throw Error("Results link does not belong to this accession");
  return { url, accepted, period: head[5] };
}

const months = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat("en-US", {
  month: "long", timeZone: "UTC",
}).format(Date.UTC(2000, i, 1)));

function reportedThatDay(bytes: Buffer, date: string) {
  const [year, month, d] = date.split("-").map(Number);
  const label = months[month - 1];
  const stamp = new RegExp(`\\b(?:${label}|${label.slice(0, 3)}\\.?)\\s+0?${d},?\\s+${year}\\b`, "i");
  const intro = documentIntro(bytes);
  return /^EX-99\.0?1\s/i.test(intro) && stamp.test(intro) && /quarter|financial results/i.test(intro);
}

function documentIntro(bytes: Buffer) {
  return bytes.toString("utf8").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;|&#xA0;|\s/gi, " ").replace(/ +/g, " ").trim().slice(0, 4000);
}

export function resultsSource(f: Filing, index: Document, release: Document): ReviewedSource {
  const meta = resultsExhibit(f, index);
  if (!meta || !iso(release.retrievedAt) || index.retrievedAt > release.retrievedAt ||
    Date.parse(release.retrievedAt) - Date.parse(meta.accepted) > 7 * day ||
    digest(release.bytes) !== release.sha256 || !reportedThatDay(release.bytes, f.date) ||
    newYorkDate(meta.accepted) !== f.date)
    throw Error("Earnings release and EDGAR record differ");
  return {
    id: "release-sec-" + f.date + "-" + f.cik + "-" + f.accession,
    name: "SEC EDGAR · " + issuers[f.cik] + " results, Form 8-K accepted",
    url: meta.url, publishedAt: meta.accepted, retrievedAt: release.retrievedAt, sha256: release.sha256,
  };
}

const resultsID = /^release-sec-(\d{4}-\d\d-\d\d)-([1-9]\d{0,9})-(\d{10}-\d{2}-\d{6})$/;
export function resultsIndexReader(root: string) {
  const cache = new Map<string, Promise<Filing[]>>();
  return (date: string) => {
    if (!cache.has(date)) cache.set(date, indexForReview(root, date, new Date().toISOString()));
    return cache.get(date)!;
  };
}

/** Reconstruct the whole chain offline, including the ticker, daily index, EDGAR
 * acceptance clock, Item 2.02 and the original exhibit. No network fallback. */
export async function replayResultsSource(root: string, source: ReviewedSource, through = new Date().toISOString(),
  getRows = resultsIndexReader(root)) {
  const id = resultsID.exec(source.id);
  if (!id || source.format !== undefined || source.publicationTimeSourceId !== undefined)
    throw Error("Unknown company release identity");
  const rows = await getRows(id[1]);
  const f = rows.find(r => r.cik === id[2] && r.accession === id[3]);
  if (!f || rows.some(r => r.cik === f.cik && r.amendment)) throw Error("Unconfirmed results accession");
  if (!iso(through) || source.publishedAt > through || source.retrievedAt > through)
    throw Error("SEC original postdates the reviewed cutoff");
  // A later daily index can correct the first one. Recheck carried, still
  // current reports as well as additions. Archived snapshots never change.
  if (Date.parse(through) - Date.parse(source.publishedAt) <= 7 * day) {
    for (const date of completedResultsDays(through)) {
      if (date <= f.date) break;
      if ((await getRows(date)).some(r => r.cik === f.cik && r.amendment))
        throw Error("Later issuer amendment needs review");
    }
  }
  const index = await resultsDocument(root, f, "index", resultsIndexURL(f));
  const meta = resultsExhibit(f, index);
  if (!meta) throw Error("No results exhibit");
  const release = await resultsDocument(root, f, "release", meta.url);
  const derived = resultsSource(f, index, release);
  if (Object.keys(source).length !== Object.keys(derived).length ||
    Object.entries(derived).some(([k, v]) => source[k as keyof ReviewedSource] !== v))
    throw Error("Reviewed company source changed");
  return { source: derived, bytes: release.bytes };
}

type Entry = { source: ReviewedSource; original: string; status: "needs_review" | "source_changed" | "reviewed" };
type Issue = { url: string; reason: string };
export async function collectCompanyReleases(root: string, asOf: string, previous: ReviewedSource[], fetcher: Fetcher = fetch) {
  const issues: Issue[] = [], releases: Entry[] = [], candidates: Filing[] = [];
  const noDatedRelease: string[] = [], amendments: string[] = [];
  let latestMissingDay = "";
  const deadline = AbortSignal.timeout(60_000);
  let requested = 0;
  const read: Reader = async (url, size) => {
    if (requested >= 36 || deadline.aborted) throw Error("SEC editorial read limit");
    requested++;
    await pause(400, undefined, { signal: deadline });
    return publicBytes(url, (path, init) => fetcher(path, {
      ...init, signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
    }), size, url.endsWith(".json") ? "application/json" : "text/html");
  };
  // Only completed New York filing days. Do not infer a new event from an
  // older exhibit, even if a different item was filed again today.
  for (const date of completedResultsDays(asOf)) {
    try { candidates.push(...await indexForReview(root, date, asOf, read)); }
    catch (error) {
      if (!latestMissingDay) latestMissingDay = date;
      issues.push({ url: iwmIndexUrl(date), reason: sourceFailureKind(error) });
    }
  }
  const amended = new Set(candidates.filter(r => r.amendment).map(r => r.cik));
  for (const f of candidates) {
    const url = resultsIndexURL(f);
    if (amended.has(f.cik)) {
      if (f.amendment) {
        amendments.push(url);
        if (previous.some(s => resultsID.exec(s.id)?.[2] === f.cik &&
          Date.parse(asOf) - Date.parse(s.publishedAt) <= 7 * day)) {
          issues.push({ url, reason: "reviewed_issuer_amended" });
        }
      }
      continue;
    }
    // A gap after this date could hide a correction. Newer reports can
    // still be reviewed if the missing day precedes them.
    if (latestMissingDay > f.date) continue;
    try {
      const index = await resultsDocument(root, f, "index", url, read);
      const meta = resultsExhibit(f, index);
      if (!meta || meta.accepted > asOf || Date.parse(asOf) - Date.parse(meta.accepted) > 7 * day) continue;
      const release = await resultsDocument(root, f, "release", meta.url, read);
      if (!reportedThatDay(release.bytes, f.date)) {
        noDatedRelease.push(url);
        continue;
      }
      const source = resultsSource(f, index, release);
      const saved = previous.find(s => s.id === source.id);
      const status = !saved ? "needs_review" : saved.sha256 === source.sha256 && saved.url === source.url &&
        saved.publishedAt === source.publishedAt && saved.retrievedAt === source.retrievedAt && saved.name === source.name ?
        "reviewed" : "source_changed";
      releases.push({ source, status, original: join(area, f.accession + "-release.json") });
    } catch (error) { issues.push({ url, reason: sourceFailureKind(error) }); }
  }
  releases.sort((a, b) => b.source.publishedAt.localeCompare(a.source.publishedAt));
  return { releases, issues, companies: { filings: candidates.length, requested, noDatedRelease, amendments } };
}
