import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { publicDate } from "../public-normalization.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { sourceChunk, sourceResponse } from "./source-failure.ts";
import {
  twBondId, twBondSignal, twEquityId, twEquitySignal, twInstitutionWindow,
  validateTwInstitutions, type TwFutures, type TwTreasury,
} from "./tw-institution-point.ts";
import type { Signal } from "./types.ts";

// Use only the CSV resources linked from OGDL datasets 11596 and 11856.
// Neither receipt is transferable to another provider, target or capture.
const feeds = {
  taifex: {
    id: twEquityId, limit: 32_768, mime: "application/x-msdownload",
    url: "https://www.taifex.com.tw/data_gov/taifex_open_data.asp?data_name=MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate",
  },
  tpex: {
    id: twBondId, limit: 524_288, mime: "application/csv;charset=utf-8",
    url: "https://www.tpex.org.tw/web/stock/3insti/DAILY_TradE/3itrade_hedge_result.php?l=zh-tw&o=data&se=EW&t=D",
  },
} as const;
type Provider = keyof typeof feeds;
const providers = ["taifex", "tpex"] as const;
type Window = NonNullable<ReturnType<typeof twInstitutionWindow>>;
const now = () => new Date().toISOString();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const timeout = 15_000;
type Capture = {
  version: 1; provider: Provider; url: string; status: number; contentType: string; serverDate: string;
  requestedAt: string; retrievedAt: string; raw: string; bodySha256: string;
};
type Receipt = { capture: Capture; sha256: string };

const futuresHeader = "日期,商品名稱,身份別,多方交易口數,多方交易契約金額(千元),空方交易口數,空方交易契約金額(千元),多空交易口數淨額,多空交易契約金額淨額(千元),多方未平倉口數,多方未平倉契約金額(千元),空方未平倉口數,空方未平倉契約金額(千元),多空未平倉口數淨額,多空未平倉契約金額淨額(千元)";
const dealerHeader = "資料日期,代號,名稱,外資及陸資不含外資自營商買進股數,外資及陸資不含外資自營商賣出股數,外資及陸資不含外資自營商買賣超股數,外資自營商買進股數,外資自營商賣出股數,外資自營商買賣超股數,外資及陸資買進股數,外資及陸資賣出股數,外資及陸資買賣超股數,投信買進股數,投信賣出股數,投信買賣超股數,自營商自行買賣買進股數,自營商自行買賣賣出股數,自營商自行買賣買賣超股數,自營商避險買進股數,自營商避險賣出股數,自營商避險買賣超股數,自營商買進股數,自營商賣出股數,自營商買賣超股數,三大法人買賣超股數合計";
const classes = ["自營商", "投信", "外資及陸資"];
const contracts = { SPY: "美國標普500期貨", QQQ: "美國那斯達克100期貨", DIA: "美國道瓊期貨" };

function requireData(condition: unknown): asserts condition {
  if (!condition) throw Error("Invalid Taiwan institutional evidence");
}

// Each native export has a fixed dialect: TAIFEX values are unquoted,
// TPEx records have every field quoted. Neither places quotes in its header.
function parseRows(raw: string, provider: Provider, date: string) {
  const futures = provider === "taifex";
  requireData(typeof raw === "string" && Buffer.byteLength(raw) <= feeds[provider].limit && raw.endsWith("\n") &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) && publicDate(date) === date);
  const [header, ...records] = raw.replace(/^\uFEFF/, "").replace(/\r?\n$/, "").split(/\r?\n/);
  requireData(header === (futures ? futuresHeader : dealerHeader) && records.length > 0);
  const day = futures ? date.replaceAll("-", "") : String(Number(date.slice(0, 4)) - 1911) + date.slice(5).replace("-", "");
  return records.map(line => {
    if (!futures) requireData(line.startsWith('"') && line.endsWith('"'));
    const fields = futures ? line.split(",") : line.slice(1, -1).split('","');
    requireData(fields.length === (futures ? 15 : 25) && fields[0] === day &&
      fields.every(s => !!s && s.length <= 100 && s.trim() === s && !/[\x00-\x1f",<>\uFEFF\uFFFD]/.test(s)));
    const n = fields.map((s, i) => {
      if (i < 3) return 0;
      requireData(/^(?:0|-?[1-9]\d{0,13})$/.test(s));
      return Number(s);
    });
    return { key: fields[1], name: fields[2], n };
  });
}

/** Traded lots have their own exact net identity, separate from the
 * end-of-day open interest. NT$ thousands are rounded independently. */
export function parseTwFutures(raw: string, date: string): TwFutures {
  const rows = parseRows(raw, "taifex", date);
  const groups = new Map<string, Map<string, number[]>>();
  for (const {key, name, n} of rows) {
    const group = groups.get(key) ?? new Map<string, number[]>();
    requireData(classes.includes(name) && !group.has(name));
    for (const start of [3, 9]) {
      requireData(n.slice(start, start + 4).every(v => v >= 0) &&
        n[start] - n[start + 2] === n[start + 4] &&
        Math.abs(n[start + 1] - n[start + 3] - n[start + 5]) <= 1);
    }
    group.set(name, n);
    groups.set(key, group);
  }
  // A full publication includes the domestic contracts as well as all
  // foreign indices. In particular the late ETF group must be present.
  requireData(groups.has("臺股期貨") && groups.has("ETF期貨") &&
    [...groups.values()].every(group => group.size === classes.length));
  function traded(contract: string) {
    const row = groups.get(contract)?.get("外資及陸資");
    requireData(row);
    return { long: row[3], short: row[5] };
  }
  return { SPY: traded(contracts.SPY), QQQ: traded(contracts.QQQ), DIA: traded(contracts.DIA) };
}

/** The native total excludes foreign dealers from its foreign subtotal
 * because they are already represented in the dealer group. The input
 * uses only the explicit 00679B proprietary bucket, excluding hedging. */
export function parseTwTreasury(raw: string, date: string): TwTreasury {
  const rows = parseRows(raw, "tpex", date);
  const seen = new Set<string>();
  let match: TwTreasury | undefined;
  for (const {key, name, n} of rows) {
    requireData(/^[0-9A-Z]{4,7}$/.test(key) && !seen.has(key));
    seen.add(key);
    for (const i of [3, 6, 9, 12, 15, 18, 21]) {
      requireData(n[i] >= 0 && n[i + 1] >= 0 && n[i] - n[i + 1] === n[i + 2]);
    }
    for (const i of [0, 1, 2]) {
      requireData(n[3 + i] + n[6 + i] === n[9 + i] && n[15 + i] + n[18 + i] === n[21 + i]);
    }
    requireData(n[5] + n[14] + n[23] === n[24]);
    if (key === "00679B") {
      requireData(name === "元大美債20年");
      match = { bought: n[15], sold: n[16] };
    }
  }
  requireData(match);
  return match;
}

function replay(provider: Provider, receipt: Receipt, cutoff: string): Signal {
  const w = twInstitutionWindow(cutoff), c = receipt.capture, feed = feeds[provider];
  requireData(w && receipt && Object.keys(receipt).length === 2 && c && Object.keys(c).length === 10 &&
    c.version === 1 && c.provider === provider && c.url === feed.url && c.status === 200 &&
    c.contentType.toLowerCase().replace(/\s*;\s*/g, ";") === feed.mime &&
    rangeInstant(c.requestedAt) && rangeInstant(c.retrievedAt) && c.requestedAt >= w.from &&
    c.requestedAt <= c.retrievedAt && c.retrievedAt <= cutoff &&
    Date.parse(c.retrievedAt) - Date.parse(c.requestedAt) <= timeout);
  const server = Date.parse(c.serverDate);
  requireData(Number.isFinite(server) && new Date(server).toUTCString() === c.serverDate &&
    server >= Date.parse(w.from) && server <= Date.parse(c.retrievedAt) &&
    Date.parse(c.retrievedAt) - server <= 300_000 &&
    typeof c.raw === "string" && Buffer.byteLength(c.raw) <= feed.limit && c.bodySha256 === sha(c.raw) &&
    receipt.sha256 === sha(JSON.stringify(c)));
  const stamp = { retrievedAt: c.retrievedAt, sha256: receipt.sha256 };
  return provider === "taifex" ? twEquitySignal(parseTwFutures(c.raw, w.date), stamp, cutoff)
    : twBondSignal(parseTwTreasury(c.raw, w.date), stamp, cutoff);
}

const dirs = [".consensus", "private-tw-institutions", "v1"];
async function location(root: string, provider: Provider, w: Window, create: boolean) {
  requireData(isAbsolute(root));
  let path = root;
  for (const part of dirs) {
    path = join(path, part);
    if (create) await durableDirectory(path, 0o700);
    const stat = await lstat(path);
    requireData(stat.isDirectory() && (part === ".consensus" || !(stat.mode & 0o077)));
  }
  return join(path, provider + "-" + w.date + ".json");
}

async function readReceipt(root: string, provider: Provider, w: Window): Promise<Receipt | null> {
  let file;
  try {
    const path = await location(root, provider, w, false);
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const stat = await file.stat();
    requireData(stat.isFile() && !(stat.mode & 0o077) && stat.size > 0 && stat.size <= 3 * feeds[provider].limit);
    const bytes = Buffer.alloc(stat.size + 1);
    requireData((await file.read(bytes)).bytesRead === stat.size);
    const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, stat.size));
    const receipt = JSON.parse(raw) as Receipt;
    requireData(receipt && JSON.stringify(receipt, null, 2) + "\n" === raw);
    return receipt;
  } finally { await file.close(); }
}

async function capture(provider: Provider, w: Window): Promise<Receipt> {
  const { url, limit, mime } = feeds[provider], requestedAt = now();
  requireData(requestedAt >= w.from && requestedAt < w.openAt);
  const response = await sourceResponse(fetch, url, {
    redirect: "error", credentials: "omit", signal: AbortSignal.timeout(timeout),
    headers: { Accept: mime.split(";")[0], "User-Agent": "The Daily Consensus public research https://thedailyconsensus.com" },
  });
  const reader = response.body!.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    requireData(response.status === 200 && !response.redirected && (!response.url || response.url === url) &&
      !response.headers.has("Content-Range"));
    for (;;) {
      const {done, value} = await sourceChunk(reader);
      if (done) break;
      size += value.byteLength;
      requireData(size <= limit);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const retrievedAt = now();
  requireData(retrievedAt >= requestedAt && retrievedAt < w.openAt);
  // Preserve TAIFEX's UTF-8 BOM in the body hash. Decode fatally so that
  // malformed text cannot change a class, security or numeric column.
  const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  const capture: Capture = {
    version: 1, provider, url, status: response.status, contentType: response.headers.get("content-type") ?? "",
    serverDate: response.headers.get("date") ?? "", requestedAt, retrievedAt, raw, bodySha256: sha(raw),
  };
  return { capture, sha256: sha(JSON.stringify(capture)) };
}

async function collectProvider(root: string, provider: Provider, w: Window | null) {
  const id = feeds[provider].id;
  let requests = 0;
  if (!w) return { id, status: "outside-window" as const, requests };
  try {
    let receipt = await readReceipt(root, provider, w);
    if (!receipt) {
      requests++;
      const fresh = await capture(provider, w);
      replay(provider, fresh, fresh.capture.retrievedAt);
      const path = await location(root, provider, w, true);
      requireData(now() < w.openAt);
      try { await durableJSON(path, fresh, true); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      receipt = await readReceipt(root, provider, w);
      requireData(receipt && receipt.capture.bodySha256 === fresh.capture.bodySha256);
    }
    const row = replay(provider, receipt, now());
    return { id, status: "checked" as const, requests, date: w.date, retrievedAt: row.source.retrievedAt };
  } catch {
    return { id, status: "unavailable" as const, requests };
  }
}

/** The first verified delivery per exchange and target wins. No fallback
 * to an earlier date, no shared failure state and no backfill option. */
export async function collectTwInstitutions(root: string) {
  const w = twInstitutionWindow(now());
  const [taifex, tpex] = await Promise.all(providers.map(provider => collectProvider(root, provider, w)));
  return { taifex, tpex };
}

export async function loadTwInstitutions(root: string, cutoff: string): Promise<Signal[]> {
  const w = twInstitutionWindow(cutoff);
  if (!w) return [];
  const results = await Promise.all(providers.map(async provider => {
    try {
      const receipt = await readReceipt(root, provider, w);
      return receipt && replay(provider, receipt, cutoff);
    } catch {
      // Never publish a damaged packet. The other provider remains usable.
      return null;
    }
  }));
  return results.filter((row): row is Signal => row !== null);
}

/** Strict replay of the issued subset. The other exchange may have had a
 * holiday, an outage or a later delivery, so do not require or fetch it. */
export async function verifyTwInstitutionOriginals(root: string, signals: Signal[], cutoff: string): Promise<void> {
  validateTwInstitutions(signals, cutoff);
  const w = twInstitutionWindow(cutoff);
  for (const provider of providers) {
    const row = signals.find(s => s.id === feeds[provider].id);
    if (!row) continue;
    requireData(w);
    const receipt = await readReceipt(root, provider, w);
    requireData(receipt && isDeepStrictEqual(row, replay(provider, receipt, cutoff)));
  }
}
