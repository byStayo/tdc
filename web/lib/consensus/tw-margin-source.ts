import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { publicDate } from "../public-normalization.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { readWithOneReconnect, sourceChunk, sourceResponse } from "./source-failure.ts";
import {
  isTwMargin, marginListings, marginMarkets, marginSignal, marginSymbols, marginWindow, validateTwMargins,
  type MarginBalance, type MarginMarket, type MarginSymbol,
} from "./tw-margin-point.ts";
import type { Signal } from "./types.ts";

const feeds = {
  twse: {
    url: "https://www.twse.com.tw/exchangeReport/MI_MARGN?response=open_data&selectType=ALL",
    type: "text/csv;charset=utf-8",
    header: "股票代號,股票名稱,融資買進,融資賣出,融資現金償還,融資前日餘額,融資今日餘額,融資限額,融券買進,融券賣出,融券現券償還,融券前日餘額,融券今日餘額,融券限額,資券互抵,註記",
  },
  tpex: {
    url: "https://www.tpex.org.tw/web/stock/margin_trading/margin_balance/margin_bal_result.php?l=zh-tw&o=data",
    type: "application/csv;charset=utf-8",
    header: "資料日期,代號,名稱,前資餘額,資買,資賣,現償,資餘額,資屬證金,資使用率,資限額,前券餘額,券賣,券買,券償,券餘額,券屬證金,券使用率,券限額,資券相抵,備註",
  },
} as const;
const limit = 524_288, timeout = 18_000;
const sha = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");
const now = () => new Date().toISOString();
type Capture = {
  version: 1; market: MarginMarket; url: string; status: number; contentType: string;
  disposition: string; serverDate: string; requestedAt: string; retrievedAt: string; raw: string; bodySha256: string;
};
type Receipt = { capture: Capture; sha256: string };

function check(value: unknown, part: string): asserts value {
  if (!value) throw Error("Invalid Taiwan margin " + part);
}

// Neither the HTTP clock nor the collection date establishes the session.
// TWSE only dates the attachment. TPEx also dates every row in ROC years.
function fileDate(market: MarginMarket, disposition: string) {
  const match = (market === "twse" ? /^attachment; filename="MI_MARGN_ALL_(20\d{2})(\d{2})(\d{2})\.csv"$/ :
    /^attachment; filename="RSTA3106_(1\d{2})(\d{2})(\d{2})\.csv"$/).exec(disposition);
  check(match, "filename");
  const year = Number(match[1]) + (market === "twse" ? 0 : 1911);
  const date = year + "-" + match[2] + "-" + match[3];
  check(publicDate(date) === date, "calendar date");
  return { date, native: match.slice(1).join("") };
}

function amounts(row: string[], indices: number[], blank: boolean) {
  return indices.map(i => {
    if (blank && row[i] === "") return null;
    check(/^(0|[1-9]\d{0,11})$/.test(row[i]), "quantity");
    return Number(row[i]);
  });
}

// Blank activity cells remain unreported. The only output is a comparison
// of two explicit balances. All of the change must reconcile to named flows.
function reconcile([before, after, added, removed, repaid]: (number | null)[]): MarginBalance {
  check(before !== null && after !== null, "balance");
  const changes = [added, removed, repaid].flatMap((v, i) => v === null ? [] : [i ? -v : v]);
  check(after - before === changes.reduce((sum, n) => sum + n, 0), "accounting");
  return { previous: before, current: after };
}

export function parseMarginReport(market: MarginMarket, disposition: string, raw: string) {
  const { date, native } = fileDate(market, disposition);
  check(typeof raw === "string" && Buffer.byteLength(raw) <= limit && raw.endsWith("\n"), "file");
  const [header, ...rows] = raw.replace(/^\uFEFF/, "").replace(/\r?\n$/, "").split(/\r?\n/);
  const twse = market === "twse", offset = twse ? 0 : 1;
  check(header === feeds[market].header, "columns");
  const width = header.split(",").length;
  const codes = new Map<string, string[]>();
  for (const line of rows) {
    check(line.startsWith('"') && line.endsWith('"'), "CSV quoting");
    const fields = line.slice(1, -1).split('","');
    check(fields.length === width && fields.every(s => s.length <= 100 && !/[\x00-\x1f"\uFEFF\uFFFD]/.test(s)), "row");
    const code = fields[offset];
    check((twse || fields[0] === native) && /^[0-9A-Z]{4,7}$/.test(code) && !codes.has(code), "code or day");
    codes.set(code, fields);
  }
  const balances = new Map<MarginSymbol, MarginBalance>();
  for (const symbol of marginSymbols(market)) {
    const { code, local } = marginListings[symbol];
    const row = codes.get(code);
    check(row && row[offset + 1] === local, "benchmark match");
    const long = amounts(row, twse ? [5, 6, 2, 3, 4] : [3, 7, 4, 5, 6], twse);
    const short = amounts(row, twse ? [11, 12, 9, 8, 10] : [11, 15, 12, 13, 14], twse);
    if (short[0] !== null && short[1] !== null) reconcile(short);
    balances.set(symbol, reconcile(long));
  }
  return { date, records: codes.size, balances };
}

function replay(market: MarginMarket, date: string, receipt: Receipt, cutoff: string) {
  const c = receipt.capture, feed = feeds[market], w = marginWindow(cutoff);
  check(w && w.allowed.includes(date) && Object.keys(receipt).length === 2 && c && Object.keys(c).length === 11 &&
    c.version === 1 && c.market === market && c.url === feed.url && c.status === 200 &&
    c.contentType.toLowerCase().replace(/\s*;\s*/g, ";") === feed.type &&
    rangeInstant(c.requestedAt) && rangeInstant(c.retrievedAt) && c.requestedAt >= w.from &&
    c.requestedAt >= date + "T06:00:00.000Z" && c.requestedAt <= c.retrievedAt && c.retrievedAt <= cutoff &&
    Date.parse(c.retrievedAt) - Date.parse(c.requestedAt) <= timeout, "source or delivery time");
  const server = Date.parse(c.serverDate);
  check(Number.isFinite(server) && new Date(server).toUTCString() === c.serverDate &&
    server >= Date.parse(w.from) && server <= Date.parse(c.retrievedAt) && Date.parse(c.retrievedAt) - server <= 300_000 &&
    typeof c.raw === "string" && Buffer.byteLength(c.raw) <= limit && c.bodySha256 === sha(c.raw) &&
    receipt.sha256 === sha(JSON.stringify(c)), "delivery proof");
  const report = parseMarginReport(market, c.disposition, c.raw);
  check(report.date === date, "file date");
  const stamp = { date, retrievedAt: c.retrievedAt, sha256: receipt.sha256 };
  return [...report.balances].map(([key, balance]) => marginSignal(key, balance, stamp, cutoff));
}

async function pathFor(root: string, market: MarginMarket, date: string, create: boolean) {
  check(isAbsolute(root) && /^\d{4}-\d{2}-\d{2}$/.test(date), "location");
  let dir = root;
  for (const part of [".consensus", "private-tw-margin", "v1"]) {
    dir = join(dir, part);
    if (create) await durableDirectory(dir, 0o700);
    const stat = await lstat(dir);
    check(stat.isDirectory() && (part === ".consensus" || !(stat.mode & 0o077)), "directory");
  }
  return join(dir, market + "-" + date + ".json");
}

async function saved(root: string, market: MarginMarket, date: string): Promise<Receipt | null> {
  let file;
  try {
    file = await open(await pathFor(root, market, date, false), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const stat = await file.stat();
    check(stat.isFile() && !(stat.mode & 0o077) && stat.size > 0 && stat.size <= 3 * limit, "receipt size or permissions");
    const bytes = Buffer.alloc(stat.size + 1);
    check((await file.read(bytes)).bytesRead === stat.size, "receipt length");
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, stat.size));
    const receipt = JSON.parse(text) as Receipt;
    check(receipt?.capture && JSON.stringify(receipt, null, 2) + "\n" === text && receipt.sha256 === sha(JSON.stringify(receipt.capture)), "receipt");
    return receipt;
  } finally { await file.close(); }
}

async function download(market: MarginMarket, url: string): Promise<Receipt> {
  const requestedAt = now();
  const response = await sourceResponse(fetch, url, {
    redirect: "error", credentials: "omit", signal: AbortSignal.timeout(timeout),
    headers: { Accept: feeds[market].type.split(";")[0], "User-Agent": "The Daily Consensus public research https://thedailyconsensus.com" },
  });
  const reader = response.body!.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    check(!response.redirected && (!response.url || response.url === url) && !response.headers.has("content-range"), "HTTP response");
    for (;;) {
      const { done, value } = await sourceChunk(reader);
      if (done) break;
      size += value.byteLength;
      check(size <= limit, "download size");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const retrievedAt = now(), bytes = Buffer.concat(chunks);
  const capture: Capture = {
    version: 1, market, url, status: response.status, contentType: response.headers.get("content-type") ?? "",
    disposition: response.headers.get("content-disposition") ?? "", serverDate: response.headers.get("date") ?? "",
    requestedAt, retrievedAt, raw: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
    bodySha256: sha(bytes),
  };
  return { capture, sha256: sha(JSON.stringify(capture)) };
}

async function collect(root: string, market: MarginMarket) {
  let requests = 0;
  try {
    const w = marginWindow(now());
    if (!w) return { market, status: "outside-window", requests };
    let date = w.allowed[0], receipt = await saved(root, market, date);
    if (!receipt) {
      const fresh = await readWithOneReconnect(url => { requests++; return download(market, url); }, feeds[market].url);
      date = fileDate(market, fresh.capture.disposition).date;
      check(w.allowed.includes(date), "session");
      replay(market, date, fresh, fresh.capture.retrievedAt);
      const path = await pathFor(root, market, date, true);
      check(now() < w.openAt, "expired delivery");
      try { await durableJSON(path, fresh, true); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      receipt = await saved(root, market, date);
      check(receipt && receipt.capture.bodySha256 === fresh.capture.bodySha256, "first delivery");
    }
    if (receipt.capture.retrievedAt < w.from) return { market, status: "already-elapsed", requests };
    const rows = replay(market, date, receipt, now());
    return { market, status: "checked", date, observations: rows.length, requests, retrievedAt: receipt.capture.retrievedAt };
  } catch (error) {
    return { market, status: "unavailable", requests, reason: error instanceof Error &&
      /^(Invalid Taiwan margin |Source (connection|HTTP))/.test(error.message) ? error.message : "verification failed" };
  }
}

export async function collectTwMargins(root: string) {
  return Promise.all(marginMarkets.map(market => collect(root, market)));
}

export async function loadTwMargins(root: string, cutoff: string): Promise<Signal[]> {
  const w = marginWindow(cutoff);
  if (!w) return [];
  const results = await Promise.all(marginMarkets.map(async market => {
    try {
      for (const date of w.allowed) {
        const receipt = await saved(root, market, date);
        if (!receipt || receipt.capture.retrievedAt > cutoff) continue;
        return replay(market, date, receipt, cutoff);
      }
    } catch { /* Never substitute an older report for a damaged one. */ }
    return [];
  }));
  return results.flat();
}

export async function verifyTwMarginOriginals(root: string, signals: Signal[], cutoff: string) {
  validateTwMargins(signals, cutoff);
  const issued = signals.filter(isTwMargin);
  const expected = await loadTwMargins(root, cutoff);
  for (const market of marginMarkets) {
    const matches = (row: Signal) => row.source.name === (market === "twse" ? "Taiwan Stock Exchange" : "Taipei Exchange");
    const rows = issued.filter(matches);
    if (rows.length) check(isDeepStrictEqual(rows, expected.filter(matches)), "original or most recent report");
  }
}
