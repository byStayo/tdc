import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import {
  expiredIrishQuarter, IRISH_ID, IRISH_URL, irishSignal, irishSourceURL, validateIrishHouseholds,
  type IrishQuarter,
} from "./irish-households.ts";
import { publicBytes, type Fetcher } from "./public-source.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

type Doc = { url: string; base64: string; sha256: string; retrievedAt: string };
type Issue = { observedAt: string; releasedAt: string; url: string; revision: number };
type Evidence = { schema: 1; page: Doc; book: Doc };
type Receipt = { sha256: string; evidence: Evidence };
const filePattern = /^20\d\d-\d\d-\d\d_20\d\d-\d\d-\d\d_\d{6}\.json$/;
const filename = (d: Issue) => [d.observedAt, d.releasedAt, String(d.revision).padStart(6, "0")].join("_") + ".json";
const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const now = () => new Date().toISOString();
const run = promisify(execFile);
const parser = fileURLToPath(new URL("../../scripts/read_irish_holdings.py", import.meta.url));
const months = "January February March April May June July August September October November December".split(" ");
const maxSheet = 2_600_000, maxPage = 350_000;

async function directory(root: string, create = false) {
  const base = join(root, ".consensus"), folder = join(base, "private-irish-household-v1");
  for (const path of [base, folder]) {
    if (create) await durableDirectory(path, 0o700);
    const s = await lstat(path);
    if (!s.isDirectory() || (path === folder && (s.mode & 0o077) !== 0)) throw Error("Expected a private holdings directory");
  }
  return folder;
}

export function irishRelease(html: string): Issue {
  // Never infer a publication date from a release calendar or workbook timestamp.
  const blocks = [...html.matchAll(/<h2\b[^>]*>((?:(?!<\/?h2\b)[^]){1,350})<\/h2>\s*<h4\b[^>]*>((?:(?!<\/?h4\b)[^]){1,350})<\/h4>/gi)];
  const clean = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&(?:nbsp|#160);/gi, " ")
    .replace(/&(?:ndash|#8211);/gi, "–").replace(/\s+/g, " ").trim();
  const data = blocks.map(m => [clean(m[1]), clean(m[2])]).filter(([s]) => s.includes("Highlights"));
  const title = data.length === 1 && /^Highlights [–-] Q([1-4]) (20\d\d)$/.exec(data[0][0]);
  const stamp = data.length === 1 && /^Publication Date: (\d{1,2}) ([A-Za-z]+) (20\d\d)$/.exec(data[0][1]);
  const links = [...html.matchAll(/<a\b[^<>]*\bhref="([^"<>\s]*securities-holdings-statistics\.xlsx[^"<>\s]*)"/gi)];
  if (!title || !stamp || links.length !== 1 || !months.includes(stamp[2])) throw Error("Unknown Irish securities release");
  const url = new URL(links[0][1], IRISH_URL).href;
  const observedAt = title[2] + "-" + ["03-31", "06-30", "09-30", "12-31"][Number(title[1]) - 1];
  const releasedAt = stamp[3] + "-" + String(months.indexOf(stamp[2]) + 1).padStart(2, "0") + "-" + stamp[1].padStart(2, "0");
  if (!irishSourceURL(url) || url === IRISH_URL || !rangeInstant(releasedAt + "T00:00:00.000Z") || releasedAt <= observedAt)
    throw Error("Invalid Irish securities publication date or table");
  return { observedAt, releasedAt, url, revision: Number(url.split("_").at(-1)) };
}

function decode(doc: Doc, url: string, cutoff: string) {
  if (doc.url !== url || !rangeInstant(doc.retrievedAt) || doc.retrievedAt > cutoff ||
    typeof doc.base64 !== "string" || Object.keys(doc).length !== 4) throw Error("Unexpected Irish holdings original");
  const body = Buffer.from(doc.base64, "base64");
  if (!body.length || body.length > (url === IRISH_URL ? maxPage : maxSheet) || body.toString("base64") !== doc.base64 ||
    hash(body) !== doc.sha256) throw Error("Changed Irish holdings delivery");
  return body;
}
function issue(page: Doc, cutoff: string) {
  const html = new TextDecoder("utf8", { fatal: true }).decode(decode(page, IRISH_URL, cutoff));
  const info = irishRelease(html);
  if (newYorkDate(page.retrievedAt) <= info.releasedAt) throw Error("Wait for the day after the dated Irish release");
  return info;
}
async function download(url: string, fetcher: Fetcher): Promise<Doc> {
  const page = url === IRISH_URL;
  const { bytes, sha256, retrievedAt } = await publicBytes(url, fetcher, page ? maxPage : maxSheet,
    page ? "text/html" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  return { url, base64: bytes.toString("base64"), sha256, retrievedAt };
}

export async function replayIrishHoldings(receipt: Receipt, name: string, cutoff: string) {
  const { evidence, sha256 } = receipt;
  if (evidence.schema !== 1 || !rangeInstant(cutoff) || hash(JSON.stringify(evidence)) !== sha256 ||
    Object.keys(evidence).length !== 3 || Object.keys(receipt).length !== 2) throw Error("Irish holdings receipt changed");
  const { page, book } = evidence;
  const info = issue(page, cutoff);
  if (filename(info) !== name || page.retrievedAt > book.retrievedAt) throw Error("Irish report and workbook do not match");
  const bytes = decode(book, info.url, cutoff);
  const task = run("python3", ["-B", parser, info.observedAt], { timeout: 90_000, encoding: "utf8", maxBuffer: 4096 });
  task.child.stdin!.on("error", () => { /* The reader requires a complete, checked ZIP before returning. */ });
  task.child.stdin!.end(bytes);
  const rows: IrishQuarter[] = JSON.parse((await task).stdout);
  if (rows.at(-1)?.date !== info.observedAt) throw Error("Quarter does not match the Irish release");
  return irishSignal(rows, { releasedAt: info.releasedAt, retrievedAt: book.retrievedAt, sha256 }, cutoff);
}

async function latest(dir: string, cutoff: string) {
  if (!rangeInstant(cutoff)) throw Error("Invalid Irish holdings cutoff");
  const files = (await readdir(dir)).filter(file => filePattern.test(file)).sort().reverse();
  for (const name of files) {
    const receipt = await readResearchReceipt<Receipt>(join(dir, name));
    if (!receipt || receipt.sha256 !== hash(JSON.stringify(receipt.evidence)) ||
      !rangeInstant(receipt.evidence.book.retrievedAt)) throw Error("Missing or changed Irish holdings receipt");
    if (receipt.evidence.book.retrievedAt > cutoff) continue;
    return { name, receipt };
  }
  return null;
}

export async function collectIrishHouseholds(root: string, fetcher: Fetcher = fetch) {
  const dir = await directory(root, true);
  const page = await download(IRISH_URL, fetcher);
  const info = issue(page, now()), name = filename(info);
  const saved = await latest(dir, now());
  if (saved) {
    if (saved.name > name) throw Error("The Irish holdings release went backwards");
    if (saved.name === name) {
      if (info.url !== saved.receipt.evidence.book.url) throw Error("Different workbook for the same revision");
      return replayIrishHoldings(saved.receipt, name, now());
    }
  }
  const book = await download(info.url, fetcher);
  if (!isDeepStrictEqual(issue(await download(IRISH_URL, fetcher), now()), info))
    throw Error("The Irish holdings release changed during capture");
  const evidence: Evidence = { schema: 1, page, book };
  const receipt = { evidence, sha256: hash(JSON.stringify(evidence)) };
  const row = await replayIrishHoldings(receipt, name, now());
  await durableJSON(join(dir, name), receipt, true);
  return row;
}

export async function loadIrishHouseholds(root: string, cutoff: string) {
  let dir: string;
  try { dir = await directory(root); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
  const saved = await latest(dir, cutoff);
  if (!saved || expiredIrishQuarter(saved.name.slice(0, 10), cutoff)) return null;
  return replayIrishHoldings(saved.receipt, saved.name, cutoff);
}

export async function verifyIrishHouseholds(root: string, signals: Signal[], cutoff: string) {
  validateIrishHouseholds(signals, cutoff);
  const row = signals.find(s => s.id === IRISH_ID);
  if (row && !isDeepStrictEqual(row, await loadIrishHouseholds(root, cutoff)))
    throw Error("Irish household allocation differs from the original workbook");
}
