import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { immutableSourceReceipt } from "../publication-storage.ts";
import type { PublicDocument } from "./calendars.ts";
import { policyCsv } from "./policy.ts";
import { publicText } from "./public-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { inTaiwanWindow } from "./taiwan-month-turn.ts";
import { taiwanObservations, TWSE_SERIES, validateTaiwan } from "./taiwan.ts";
import {
  calendarAllowsTaiwan, datedSectorCsv, TWSE_SECTOR_DIRECTORY, twseIndexBucket, twseSectorUrls,
} from "./twse-sector.ts";
import type { Signal } from "./types.ts";

// These are additional dated exchange publications. Neither of the study's OpenAPI inputs is replaced.
export class TaiwanCloseConflict extends Error {}

type Original = { url: string; document: PublicDocument };
type Pair = [Original, Original];
type Receipt = {
  date: string; calendar: Original; current: Pair; daily: Original;
  carry?: { calendar: Original; month: Pair }
};
type Reader = (url: string) => Promise<PublicDocument>;
const wall = () => new Date().toISOString();
const names = ["發行量加權股價指數", "發行量加權股價報酬指數"];
const headings = [["日期", "開盤指數", "最高指數", "最低指數", "收盤指數"], ["日　期", names[1]]];
const dir = (root: string) => join(root, ".consensus/private-twse-early/v1");
const monthUrl = (day: string, i: number) =>
  "https://www.twse.com.tw/indicesReport/" + TWSE_SERIES[i].path + "?response=open_data&date=" + day.slice(0, 7).replace("-", "") + "01";
const iso = (at: string) => Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at;

function checked(row: Original, url: string, date: string, cutoff: string, calendar = false) {
  const doc = row.document;
  if (row.url !== url || !doc || typeof doc.text !== "string" || Buffer.byteLength(doc.text) > 2_000_000 ||
    !iso(cutoff) || !iso(doc.retrievedAt) || doc.retrievedAt > cutoff ||
    !calendar && !inTaiwanWindow(date, doc.retrievedAt) ||
    createHash("sha256").update(doc.text).digest("hex") !== doc.sha256)
    throw Error("TWSE confirmation delivery, date or checksum differs");
  return doc.text;
}
function schedule(calendar: Original, date: string, at: string) {
  return checked(calendar, twseSectorUrls(date).calendar, date, at, true);
}
function dates(calendar: string, through: string) {
  const result: string[] = [];
  for (let d = 1; d <= Number(through.slice(-2)); d++) {
    const day = through.slice(0, 8) + String(d).padStart(2, "0");
    if (calendarAllowsTaiwan(calendar, day)) result.push(day);
  }
  return result;
}
function previousMonthEnd(date: string) {
  return new Date(Date.parse(date.slice(0, 7) + "-01") - 86400000).toISOString().slice(0, 10);
}
function readMonth(original: Original, i: 0 | 1, expected: string[], date: string, at: string) {
  const text = checked(original, monthUrl(expected[0], i), date, at);
  const [heading, ...rows] = policyCsv(text.replace(/^\uFEFF/, ""));
  if (!expected.length || heading?.join("|") !== headings[i].join("|") || rows.length !== expected.length)
    throw Error("TWSE dated file is incomplete or has unexpected columns");
  const json = rows.map((r, k) => {
    if (r.length !== heading.length || !/^\d{7}$/.test(r[0]) || k > 0 && rows[k - 1][0] >= r[0] ||
      r.slice(1).some(v => !/^\d{1,8}\.\d\d$/.test(v))) throw Error("Malformed dated TWSE row");
    const [Date, open, high, low, close] = r;
    return i === 1 ? { Date, TAIEXTotalReturnIndex: open } :
      { Date, OpeningIndex: open, HighestIndex: high, LowestIndex: low, ClosingIndex: close };
  });
  const reports = taiwanObservations(JSON.stringify(json), TWSE_SERIES[i], original.document.retrievedAt);
  if (reports.some((row, k) => row.date !== expected[k])) throw Error("TWSE dates and official trading calendar differ");
  return reports;
}
// Before other index providers deliver, the live exchange file can contain exactly empty
// vendor placeholders. None is the TAIEX. Never supply them with a date or a value.
const blanks = new Set(["臺灣50報酬指數", "臺灣50權重上限30%報酬指數", "臺灣中型100報酬指數",
  "臺灣資訊科技報酬指數", "臺灣發達報酬指數", "臺灣高股息報酬指數", "臺灣永續報酬指數"]);
function datedRows(text: string, date: string) {
  const [head, ...rows] = policyCsv(text.replace(/^\uFEFF/, ""));
  const empty = rows.filter(r => r.length === 6 && blanks.has(r[0]) && r.slice(1).every(v => v === ""));
  if (!empty.length) return { daily: datedSectorCsv(text, date), unrelatedBlanks: 0 };
  if (rows.length > 700 || empty.some(r => rows.filter(x => x[0] === r[0] || x[1] === r[0]).length !== 1))
    throw Error("Unexpected TWSE placeholder");
  const dated = [head, ...rows.filter(r => !empty.includes(r))];
  const csv = dated.map(row => row.map(v => '"' + v.replaceAll('"', '""') + '"').join(",")).join("\n");
  return { daily: datedSectorCsv(csv, date), unrelatedBlanks: empty.length };
}

function checkedReceipt(receipt: Receipt, date: string, at: string) {
  if (receipt.date !== date || receipt.current.length !== 2 || receipt.carry && receipt.carry.month.length !== 2)
    throw Error("Wrong TWSE confirmation record");
  const current = dates(schedule(receipt.calendar, date, at), date);
  if (current.at(-1) !== date || (current.length === 1) !== !!receipt.carry)
    throw Error("Invalid TWSE session or month boundary");
  const priorEnd = previousMonthEnd(date);
  const prior = receipt.carry ? dates(schedule(receipt.carry.calendar, priorEnd, at), priorEnd) : [];
  const { daily, unrelatedBlanks } = datedRows(checked(receipt.daily, twseSectorUrls(date).csv, date, at), date);
  const series = ([0, 1] as const).map(i => {
    const month = readMonth(receipt.current[i], i, current, date, at);
    const previous = receipt.carry ? readMonth(receipt.carry.month[i], i, prior, date, at).at(-1)! : month.at(-2)!;
    const today = month.at(-1)!;
    const rows = daily.filter(row => row[0] === names[i]);
    if (rows.length !== 1) throw Error("Dated TWSE daily report lacks a unique price or return row");
    let bucket: ReturnType<typeof twseIndexBucket>;
    try { bucket = twseIndexBucket(rows[0]); }
    catch { throw new TaiwanCloseConflict("Inconsistent TWSE close, signed move or change percentage"); }
    if (Math.round(today.value * 100) !== bucket.close || Math.round(previous.value * 100) !== bucket.close - bucket.change)
      throw new TaiwanCloseConflict("Dated TWSE close or signed point change differs from the monthly record");
    return { month, previous, today };
  });
  const clocks = [receipt.calendar, ...receipt.current, receipt.daily, ...(receipt.carry ? [receipt.carry.calendar, ...receipt.carry.month] : [])]
    .map(row => row.document.retrievedAt);
  return {
    date, unrelatedBlanks, previous: series[0].previous.date, verifiedThrough: [...clocks].sort().at(-1)!, series,
    priceAt: clocks[1], totalReturnAt: clocks[2], dailyReportAt: clocks[3]
  };
}

async function readConfirmation(root: string, date: string) {
  const path = join(dir(root), date + ".json");
  const saved = await readResearchReceipt<Receipt>(path);
  if (saved !== null) return saved;
  try { await lstat(path); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  throw Error("Invalid TWSE confirmation");
}

async function getCalendar(root: string, date: string, read: Reader, now: () => string) {
  const folder = join(root, TWSE_SECTOR_DIRECTORY, "calendars"), file = date.slice(0, 4) + ".json";
  const url = twseSectorUrls(date).calendar;
  const validate = (row: Original) => { calendarAllowsTaiwan(schedule(row, date, now()), date); };
  const existing = await readResearchReceipt<Original>(join(folder, file));
  if (existing) { validate(existing); return existing; }
  return immutableSourceReceipt(folder, file, async () => ({ url, document: await read(url) }), validate);
}

export async function prepareTaiwanClose(root: string, read: Reader = publicText, now = wall, space = 3150) {
  const start = now(), date = start.slice(0, 10);
  if (!inTaiwanWindow(date, start)) return { date, status: "outside_window" } as const;
  const file = date + ".json";
  const existing = await readConfirmation(root, date);
  let sources = 0;
  const acquire = async (url: string) => {
    if (sources++ && space) await delay(space);
    return { url, document: await read(url) };
  };
  const month = async (day: string): Promise<Pair> => [await acquire(monthUrl(day, 0)), await acquire(monthUrl(day, 1))];
  const calendar = existing?.calendar ?? await getCalendar(root, date, async url => (await acquire(url)).document, now);
  const expected = dates(schedule(calendar, date, now()), date);
  if (!existing && expected.at(-1) !== date) return { date, status: "exchange_closed" } as const;
  async function capture(): Promise<Receipt> {
    const current = await month(date);
    const daily = await acquire(twseSectorUrls(date).csv);
    if (expected.length > 1) return { date, calendar, current, daily };
    const end = previousMonthEnd(date);
    const priorCalendar = end.slice(0, 4) === date.slice(0, 4) ? calendar :
      await getCalendar(root, end, async url => (await acquire(url)).document, now);
    return { date, calendar, current, daily, carry: { calendar: priorCalendar, month: await month(end) } };
  }
  const receipt = existing ?? await immutableSourceReceipt(dir(root), file, capture, r => checkedReceipt(r, date, now()));
  const { series, ...report } = checkedReceipt(receipt, date, now());
  return { ...report, status: "confirmed", sourceReads: sources } as const;
}

export async function verifyTaiwanClose(root: string, signals: readonly Signal[], cutoff: string) {
  const date = cutoff.slice(0, 10);
  if (!inTaiwanWindow(date, cutoff)) return { date, status: "outside_window" } as const;
  const receipt = await readConfirmation(root, date);
  if (!receipt) return { date, status: "no_confirmation" } as const;
  const { series, ...report } = checkedReceipt(receipt, date, cutoff);
  const confirmed: string[] = [], pending: string[] = [];
  for (const [i, spec] of TWSE_SERIES.entries()) {
    const matches = signals.filter(s => s.id === spec.id);
    if (matches.length > 1) throw Error("Duplicate TWSE publication series");
    const signal = matches[0];
    if (!signal || signal.status !== "available" || signal.source.observedAt !== date || signal.collectionNote !== undefined ||
      signal.failureKind !== undefined) { pending.push(spec.id); continue; }
    validateTaiwan(signal);
    const { month, previous, today } = series[i];
    const expected = signal.twseMonthStart ? [previous, ...month] : month;
    if (!inTaiwanWindow(date, signal.source.retrievedAt) || signal.source.retrievedAt > cutoff ||
      expected.length > 1 && signal.metrics.at(-1)?.value !== (today.value / previous.value - 1) * 100 ||
      signal.series.length !== expected.length || signal.series.some((p, k) => p.date !== expected[k].date || p.value !== expected[k].value) ||
      i === 0 && (!("open" in today) || [today.open, today.high, today.low].some((v, k) => v !== signal.metrics[k + 1]?.value)))
      throw new TaiwanCloseConflict(spec.id + " differs from the independently dated TWSE records");
    if (i === 1 && signal.series.length === 1) pending.push(spec.id);
    else confirmed.push(spec.id);
  }
  return { ...report, status: pending.length ? "awaiting_api" : "matched", confirmed, pending } as const;
}
