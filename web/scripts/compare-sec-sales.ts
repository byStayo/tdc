/** Private SEC comparison. Never pass trade rows or identities to the publisher. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { publicBytes } from "../lib/consensus/collector.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { newYorkDate } from "../lib/consensus/time.ts";
import { normalizeCik, publicDate, secDocumentUrl } from "../lib/public-normalization.ts";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { FORM144_ISSUERS, form144EditorialSource, type OriginalNotice } from "../lib/sec-form144-editorial.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const digest = (body: Buffer | string) => createHash("sha256").update(body).digest("hex");
const timestamp = (t: string) => typeof t === "string" && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t;
const day = (d: string) => typeof d === "string" && publicDate(d) === d;
const issuers = new Map(Object.entries(FORM144_ISSUERS).map(([symbol, row]) => [symbol, normalizeCik(row.cik)!]));
type Stamp = OriginalNotice["source"];
type Catalog = Stamp & { ticker: string };
type Receipt = { cutoff: string; from: string; notices: OriginalNotice[]; sources: Catalog[] };
type Recent = Record<string, string[]>;
type Document = { url: string; accession: string; filingDate: string; reportDate: string; acceptedAt: string };
type Original = Stamp & { text: string };
type ReadDocument = (url: string) => Promise<Original>;

function check(value: unknown): asserts value {
  if (!value) throw Error("SEC comparison needs source review");
}

export function compareInventory(recent: Recent, cik: string, notices: OriginalNotice[], from: string, cutoff: string) {
  const through = newYorkDate(cutoff);
  const { accessionNumber, form, filingDate, primaryDocument, reportDate, acceptanceDateTime } = recent;
  check([accessionNumber, form, filingDate, primaryDocument, reportDate, acceptanceDateTime]
    .every(a => Array.isArray(a) && a.length === accessionNumber.length));
  check(filingDate.some(d => day(d) && d < from));
  const proposals = notices.flatMap(n => n.proposals.map(p => p.approxSaleDate));
  const found = new Set<string>();
  const originalNotices = new Set<string>();
  const filings: Document[] = [];
  let amended = false;
  for (const [index, kind] of form.entries()) {
    if (!["144", "4", "144/A", "4/A"].includes(kind)) continue;
    const filed = filingDate[index], acceptedAt = acceptanceDateTime[index], accession = accessionNumber[index];
    check(day(filed));
    if (filed < from || filed > through) continue;
    check(timestamp(acceptedAt));
    if (acceptedAt >= cutoff) continue;
    check(typeof accession === "string" && /^\d{10}-\d{2}-\d{6}$/.test(accession) && !found.has(accession));
    found.add(accession);
    if (kind.endsWith("/A")) { amended = true; continue; }
    const name = primaryDocument[index];
    check(typeof name === "string" && secDocumentUrl(cik, accession, name));
    const url = secDocumentUrl(cik, accession, name.split("/").at(-1));
    check(url && url.endsWith(".xml"));
    if (kind === "144") {
      originalNotices.add(accession);
      const notice = notices.find(n => n.accession === accession);
      check(notice && notice.filingDate === filed && notice.acceptedAt === acceptedAt && notice.source.url === url);
      continue;
    }
    const report = reportDate[index];
    check(day(report) && report <= filed);
    if (proposals.some(d => d >= from && d >= report && d <= filed))
      filings.push({ accession, url, acceptedAt, filingDate: filed, reportDate: report });
  }
  check(notices.length === new Set(notices.map(n => n.accession)).size &&
    notices.every(n => originalNotices.has(n.accession)));
  return { filings, amended };
}

async function documents(dir: string, receipt: Receipt) {
  const { notices, sources, cutoff, from } = receipt;
  const batches = [];
  for (const ticker of new Set(notices.map(n => n.ticker))) {
    const cik = issuers.get(ticker);
    check(cik);
    const group = notices.filter(n => n.ticker === ticker);
    const catalogs = sources.filter(s => s.ticker === ticker);
    check(catalogs.length === 1 && catalogs[0].url === "https://data.sec.gov/submissions/CIK" + cik + ".json");
    const control = catalogs[0];
    const stamp = { url: control.url, sha256: control.sha256, retrievedAt: control.retrievedAt };
    for (const n of group) form144EditorialSource(n, stamp, cutoff);
    const packed = await readResearchReceipt<{ gzipBase64: string; sha256: string }>(resolve(dir, "catalogs", stamp.sha256 + ".json"));
    check(packed && packed.sha256 === stamp.sha256);
    const bytes = gunzipSync(Buffer.from(packed.gzipBase64, "base64"), { maxOutputLength: 8_000_000 });
    check(digest(bytes) === stamp.sha256);
    const catalog = JSON.parse(bytes.toString("utf8"));
    check(normalizeCik(catalog.cik) === cik);
    const selected = compareInventory(catalog.filings.recent, cik, group, from, cutoff);
    const originals = [];
    for (const n of group) {
      const proof = await readResearchReceipt<Original>(resolve(dir, "original", cik + "-" + n.accession + ".json"));
      check(proof && proof.url === n.source.url && proof.retrievedAt === n.source.retrievedAt &&
        proof.sha256 === n.source.sha256 && digest(proof.text) === proof.sha256);
      originals.push({ text: proof.text, noticeDate: n.noticeDate, proposals: n.proposals });
    }
    batches.push({ cik, from, through: newYorkDate(cutoff), notices: originals, ...selected });
  }
  return batches;
}

async function transaction(dir: string, cik: string, filing: Document, retrieve?: ReadDocument) {
  const file = resolve(dir, "form4", cik + "-" + filing.accession + ".json");
  let proof = await readResearchReceipt<Original>(file);
  const write = !proof;
  if (!proof && retrieve) proof = await retrieve(filing.url);
  check(proof && proof.url === filing.url && timestamp(proof.retrievedAt) && proof.retrievedAt >= filing.acceptedAt &&
    proof.retrievedAt <= new Date().toISOString() &&
    typeof proof.text === "string" && Buffer.byteLength(proof.text) <= 250_000 && digest(proof.text) === proof.sha256);
  return { file, write, proof, data: { text: proof.text, reportDate: filing.reportDate, filingDate: filing.filingDate } };
}

export async function compareSales(base: string, cutoff: string, retrieve?: ReadDocument) {
  const dir = resolve(base, ".consensus/private-form144");
  check(timestamp(cutoff) && cutoff <= new Date().toISOString());
  const receipt = await readResearchReceipt<Receipt>(resolve(dir, "captures", cutoff.replace(/[:.]/g, "-") + ".json"));
  check(receipt && receipt.cutoff === cutoff && day(receipt.from) && receipt.notices.length <= 80 &&
    Date.parse(newYorkDate(cutoff)) - Date.parse(receipt.from) === 10 * 86400_000);
  const batches = await documents(dir, receipt);
  const filingCount = batches.reduce((total, b) => total + b.filings.length, 0);
  check(filingCount <= 64);
  const pending: { file: string; proof: Original }[] = [];
  const inputs = [];
  const originalTimes: string[] = [];
  for (const batch of batches) {
    const filings = [];
    for (const filing of batch.filings) {
      const item = await transaction(dir, batch.cik, filing, retrieve);
      originalTimes.push(item.proof.retrievedAt);
      filings.push(item.data);
      if (item.write) pending.push(item);
    }
    inputs.push({ ...batch, filings });
  }
  const proposals = receipt.notices.reduce((total, n) => total + n.proposals.length, 0);
  const summary: Record<string, number> = JSON.parse(execFileSync("python3",
    ["-B", resolve(root, "scripts/compare_sec_sales.py")],
    { input: JSON.stringify(inputs), encoding: "utf8", maxBuffer: 16_384, timeout: 35_000 }));
  check(Object.values(summary).reduce((a, b) => a + b, 0) === proposals);
  // Validate the entire packet before saving a new immutable original.
  for (const { file, proof } of pending) {
    await durableDirectory(dirname(file), 0o700);
    await durableJSON(file, proof, true);
  }
  return {
    status: "checked", cutoff, notices: receipt.notices.length, proposals, filings: filingCount,
    lastReportRetrievedAt: originalTimes.sort().at(-1) ?? null,
    reportsRetrievedAfterCutoff: originalTimes.filter(t => t > cutoff).length, summary
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, requested, ...rest] = process.argv.slice(2);
  check(!rest.length && (mode === undefined || ["--collect", "--replay"].includes(mode) && requested));
  const cutoff = requested ?? JSON.parse(await readFile(resolve(root, ".editorial/latest-preparation.json"), "utf8")).form144.cutoff;
  const acquire = async (url: string) => {
    await setTimeout(350);
    const { bytes, sha256, retrievedAt } = await publicBytes(url, fetch, 250_000);
    return { url, text: bytes.toString("utf8"), sha256, retrievedAt };
  };
  try { console.log(JSON.stringify(await compareSales(root, cutoff, mode === "--collect" ? acquire : undefined))); }
  catch { throw Error("Check the original SEC submissions, notices and Form 4 receipts"); }
}
