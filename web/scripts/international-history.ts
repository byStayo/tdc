/** Private historical inputs. The response dates are capture clocks, never
 * the publication times of the historical observations. No prices here. */
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { durableDirectory, durableJSON } from "../lib/publication-storage.ts";
import { readResearchReceipt } from "../lib/consensus/research-price-capture.ts";
import { sourceResponse, sourceChunk, readWithOneReconnect } from "../lib/consensus/source-failure.ts";
import { readGermanYieldSeries } from "../lib/consensus/foreign-duration-source.ts";
import { policyCsv } from "../lib/consensus/policy.ts";
import { taiwanObservations, TWSE_SERIES } from "../lib/consensus/taiwan.ts";
import { matchTaiwanTurn } from "../lib/consensus/taiwan-month-source.ts";
import { twseSectorUrls } from "../lib/consensus/twse-sector.ts";

export const directory = (root: string) => join(root, ".consensus/private-international-replay/v1");
export const from = "2022-01-01", through = "2026-10-31";
export const seriesKey = "D.I.ZAR.ZI.EUR.S1311.B.A604.R20XX+R30XX.R.A.A._Z._Z.A";
const statement = (format: string) => "https://api.statistiken.bundesbank.de/rest/data/BBSIS/" + seriesKey +
  "?format=" + format + "&lang=en&startPeriod=" + from + "&endPeriod=" + through;
const clock = () => new Date().toISOString();
const validTime = (t: string) => Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t;
const hash = (body: Buffer) => createHash("sha256").update(body).digest("hex");
const maximum = 1_000_000;
const receiptFolder = (root: string) => join(directory(root), "originals");
const base = "https://www.twse.com.tw/indicesReport/";
const monthly = (m: string, path: string) => base + path + "?response=open_data&date=" + m.replace("-", "") + "01";
const elapsed = 86_400_000;

interface Receipt {
  url: string; type: string; status: number; requestedAt: string; retrievedAt: string;
  date: string; sha256: string; original: string;
}
type Extract = { text: string; url: string; retrievedAt: string; serverDate: string; sha256: string };
type Delivery = Omit<Extract, "text">;

export function checkedOriginal(saved: Receipt, url: string, mime: string, at: string): Extract {
  if (!saved || !same(Object.keys(saved).sort(), ["date", "original", "requestedAt", "retrievedAt", "sha256", "status", "type", "url"]) ||
    saved.url !== url || saved.type !== mime || saved.status !== 200 || !validTime(at) ||
    !validTime(saved.requestedAt) || !validTime(saved.retrievedAt) ||
    saved.retrievedAt < saved.requestedAt || saved.requestedAt <= through + "T23:59:59.999Z" || saved.retrievedAt > at ||
    !Number.isFinite(Date.parse(saved.date)) || new Date(saved.date).toUTCString() !== saved.date ||
    Date.parse(saved.date) > Date.parse(saved.retrievedAt) + 999 || typeof saved.original !== "string")
    throw Error("Inconsistent international source delivery");
  const bytes = Buffer.from(saved.original, "base64");
  if (!bytes.length || bytes.length > maximum || bytes.toString("base64") !== saved.original ||
    hash(bytes) !== saved.sha256) throw Error("Unexpected international source bytes");
  return { text: new TextDecoder("utf8", { fatal: true }).decode(bytes), url, serverDate: saved.date, sha256: saved.sha256, retrievedAt: saved.retrievedAt };
}

async function download(url: string): Promise<Receipt> {
  const requestedAt = clock();
  const response = await sourceResponse(fetch, url, {
    redirect: "error", credentials: "omit", signal: AbortSignal.timeout(24_000),
    headers: { "User-Agent": "The Daily Consensus public data reader (https://thedailyconsensus.com)" }
  });
  const reader = response.body!.getReader(), chunks: Uint8Array[] = [];
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  let n = 0;
  try {
    if (response.url !== url || response.redirected) throw Error("Unexpected historical report location");
    for (; ;) {
      const { done, value } = await sourceChunk(reader);
      if (done) break;
      n += value.length;
      if (n > maximum) throw Error("Report too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks);
  return {
    url, type, status: response.status, requestedAt, retrievedAt: clock(), date: response.headers.get("date") ?? "",
    sha256: hash(bytes), original: bytes.toString("base64")
  };
}

function reader(root: string, capture: boolean) {
  const sources: Delivery[] = [];
  let last = 0;
  const paced = async (url: string) => {
    const due = last + 3150 - Date.now();
    if (due > 0) await delay(due);
    last = Date.now();
    return download(url);
  };
  const read = async (name: string, url: string, mime = "text/csv") => {
    const path = join(receiptFolder(root), name + ".json");
    let file = await readResearchReceipt<Receipt>(path);
    if (!file) {
      if (!capture) throw Error("Missing original for " + name);
      file = await readWithOneReconnect(paced, url);
      checkedOriginal(file, url, mime, clock());
      await durableJSON(path, file, true);
    }
    const { text, ...proof } = checkedOriginal(file, url, mime, clock());
    if (sources.some(x => x.url === proof.url || x.sha256 === proof.sha256)) throw Error("Repeated original delivery for " + name);
    sources.push(proof);
    return text;
  };
  return { sources, read };
}

const title = "發行量加權股價報酬指數";
const headings = [["日期", "開盤指數", "最高指數", "最低指數", "收盤指數"], ["日　期", title]];
export function taiwanMonth(text: string, month: string, series: 0 | 1) {
  const [head, ...rows] = policyCsv(text.replace(/^\uFEFF/, ""));
  if (!same(head, headings[series]) || rows.length < 10 || rows.length > 26)
    throw Error("Unexpected TWSE monthly report " + month);
  const native = rows.map((r, i) => {
    if (r.length !== head.length || !/^\d{7}$/.test(r[0]) || r.slice(1).some(v => !/^\d+\.\d\d$/.test(v)) ||
      i > 0 && rows[i - 1][0] >= r[0]) throw Error("Invalid TWSE row " + month);
    const [Date, open, high, low, close] = r;
    return series === 1 ? { Date, TAIEXTotalReturnIndex: open } :
      { Date, OpeningIndex: open, HighestIndex: high, LowestIndex: low, ClosingIndex: close };
  });
  const reports = taiwanObservations(JSON.stringify(native), TWSE_SERIES[series], clock());
  if (reports.some(r => r.date.slice(0, 7) !== month || new Date(r.date).getUTCDay() === 0))
    throw Error("Wrong TWSE monthly dates for " + month);
  return { reports, first: JSON.stringify(native.slice(0, 1)) };
}

export function checkedMonth(m: string, price: string, total: string, previous: string, firstReport: string) {
  const { reports, first } = taiwanMonth(total, m, 1);
  const reference = taiwanMonth(price, m, 0).reports;
  if (!same(reports.map(r => r.date), reference.map(r => r.date)))
    throw Error("TWSE calendars differ in " + m);
  const [prior] = matchTaiwanTurn(reports[0].date, first, previous, firstReport);
  return reports.map((r, i) => {
    const before = i === 0 ? prior : reports[i - 1];
    const gap = Date.parse(r.date) - Date.parse(before.date);
    if (!(gap > 0 && gap <= 16 * elapsed)) throw Error("Broken TWSE change pair for " + r.date);
    return { date: r.date, from: before.date, sign: r.value > before.value ? 1 : r.value < before.value ? -1 : 0 };
  });
}

export async function internationalOriginals(root: string, capture = false) {
  if (capture) await durableDirectory(receiptFolder(root), 0o700);
  const { sources, read } = reader(root, capture);
  const germanJson = await read("yield-sdmx", statement("sdmx_json"), "application/vnd.sdmx.data+json");
  const germanCsv = await read("yield-csv", statement("csv"), "application/vnd.bbk.data+csv");
  let previous = await read("total-2021-12", monthly("2021-12", "MFI94U"));
  taiwanMonth(previous, "2021-12", 1);
  const taiwan: ReturnType<typeof checkedMonth> = [];
  for (let d = new Date(from); d.toISOString().slice(0, 10) <= through; d.setUTCMonth(d.getUTCMonth() + 1)) {
    const m = d.toISOString().slice(0, 7);
    const total = await read("total-" + m, monthly(m, "MFI94U"));
    const price = await read("price-" + m, monthly(m, "MI_5MINS_HIST"));
    const date = taiwanMonth(total, m, 1).reports[0].date;
    const report = await read("turn-" + m, twseSectorUrls(date).csv);
    taiwan.push(...checkedMonth(m, price, total, previous, report));
    previous = total;
    if (capture) console.error(m, sources.length, "verified source files");
  }
  if (sources.length !== 177) throw Error("Incomplete international history");
  const germany = verifiedGermanRows(germanCsv, readGermanYieldSeries({ ...sources[0], raw: germanJson }, { from, through }));
  return { sources, taiwan, germany };
}

/** Keep the original statistics intact and calculate in integer basis points.
 * A missing printed value must match a flagged SDMX absence, on that day. */
export function verifiedGermanRows(csv: string, records: ReturnType<typeof readGermanYieldSeries>) {
  const { dates, twenty, thirty, vintageAt } = records;
  const [header, names, precision, interval, category, unit, scale, updated, ...rows] = policyCsv(csv.replace(/^\uFEFF/, ""));
  const id = (years: number) => "BBSIS." + seriesKey.replace("R20XX+R30XX", "R" + years + "XX");
  const name = (y: number) => "Yields, derived from the term structure of interest rates, on listed Federal securities " +
    "with annual coupon payments / residual maturity of " + y + ".0 years / daily data";
  const both = (key: string, value: string) => [key, value, "", value, ""];
  if (!rows.length || !same(header, ["", id(20), id(20) + "_FLAGS", id(30), id(30) + "_FLAGS"]) ||
    !same(names, ["", name(20), "", name(30), ""]) || !same(precision, both("Decimals", "2")) ||
    !same(interval, both("Time format code", "P1D")) || !same(category, both("category", "ZRZS")) ||
    !same(unit?.map(x => x.toUpperCase()), both("UNIT", "PROZENT")) || !same(scale, both("unit multiplier", "One")) ||
    !same(updated, ["last update", updated?.[1], "", updated?.[3], ""]) ||
    ![dates, twenty, thirty].every(a => a.length === rows.length))
    throw Error("Wrong Bundesbank history dimensions or units");
  const berlin = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Berlin", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"
  });
  const stamp = berlin.format(new Date(vintageAt));
  for (const i of [1, 3]) {
    const value = updated[i];
    const parsed = Date.parse(value.replace(" ", "T") + "Z");
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 19).replace("T", " ") !== value ||
      Math.abs(parsed - Date.parse(stamp.replace(" ", "T") + "Z")) > 300_000) throw Error("Different German yield vintages");
  }
  return rows.flatMap(([date, y20, flag20, y30, flag30, ...extra], i) => {
    const pair = (v: number | null) => v === null ? [".", "No value available"] : [v.toFixed(2), ""];
    if (date !== dates[i] || extra.length || !same([y20, flag20], pair(twenty[i])) ||
      !same([y30, flag30], pair(thirty[i])) || (twenty[i] === null) !== (thirty[i] === null))
      throw Error("Unmatched calendar or observation at " + dates[i]);
    if (twenty[i] === null || thirty[i] === null) return [];
    if ([0, 6].includes(new Date(date).getUTCDay())) throw Error("Unexpected German yield on a weekend");
    return [{ date, twenty: Math.round(twenty[i] * 100), thirty: Math.round(thirty[i] * 100) }];
  });
}
