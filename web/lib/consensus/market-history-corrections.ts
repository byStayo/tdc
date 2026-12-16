import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { exchangeCalendarVersion, exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { marketHistoryPreview } from "./market-history-preview.ts";
import { priorRegularDay, type DailyDelivery } from "./regular-daily-delivery.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkTimestamp } from "./time.ts";

const method = "market-history-regular-bar-corrections-v1";
const origin = "https://getmarkethistory.com/api/v1/";
const references = {
  corrections: "https://getmarkethistory.com/docs/reliability/#corrections-and-changes",
  aggregation: "https://getmarkethistory.com/docs/changelog/",
  close: "https://getmarkethistory.com/docs/auction-close/",
  rights: "https://getmarkethistory.com/docs/terms/#5-data-license",
};
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();
const endpoint = (fund: RangeFund) => "corrections?dataset=stocks/us&ticker=" + fund;
const fields = ["open", "high", "low", "close", "volume", "trade_count", "vwap"];
type Window = { from: string; through: string };
type Daily = { packet: { method: string; session: string; deliveries: DailyDelivery<RangeFund>[] }; sha256: string };
type Log = { fund: RangeFund; source: string; retrievedAt: string; sent: string | null; type: string | null;
  charged: string | null; status: number; text: string; sha256: string };
type Packet = Window & { method: string; calendar: string; date: string; dailySha256: string; logs: Log[] };
type Receipt = { packet: Packet; sha256: string };
type Revision = { id: string | number; dataset: string; ticker: string; feed: string; timeframe: "1m" | "1h" | "1d";
  published_at: string; start: string; end: string; fields: string[]; change: "added" | "replaced" | "withdrawn"; rows: number };

function utc(stamp: string, milliseconds = false) {
  const time = Date.parse(stamp);
  if (typeof stamp !== "string" || !Number.isFinite(time) ||
      new Date(time).toISOString() !== (milliseconds ? stamp : stamp.replace(/(T\d\d:\d\d:\d\d)Z$/, "$1.000Z")))
    throw Error("Invalid corrections UTC timestamp");
  return time;
}

function sentAt(date: string | null, received: number) {
  const sent = Date.parse(date ?? "");
  if (!Number.isFinite(sent) || new Date(sent).toUTCString() !== date || sent > received || received - sent > 60_000)
    throw Error("Missing, stale or future source clock");
  return sent;
}

// Bind only the identity, response hashes and clocks of the existing daily packet.
// No prices are decoded, recomputed or copied into this receipt.
async function dailyMetadata(home: string, through: string, count: number, cutoff: number) {
  const daily = await readResearchReceipt<Daily>(join(home, "free-regular-daily-v1", through + ".json"));
  if (!daily || daily.sha256 !== sha(JSON.stringify(daily.packet)) || daily.packet.method !== "keyless-regular-us-equity-daily-v1" ||
      daily.packet.session !== through || daily.packet.deliveries.length !== RANGE_FUNDS.length)
    throw Error("Missing or changed five-fund daily packet");
  const clocks = RANGE_FUNDS.map((fund, i) => {
    const doc = daily.packet.deliveries[i], h = doc.headers;
    const received = utc(doc.retrievedAt, true), sent = sentAt(h.date, received), watermark = utc(h["x-data-through"]!);
    if (doc.fund !== fund || doc.source !== origin + "bars/stocks/us/" + fund + "/1d?hours=regular&adjust=raw" ||
        doc.sha256 !== sha(doc.text) || received > cutoff || priorRegularDay(doc.retrievedAt) !== through ||
        watermark < Date.parse(exchangeSession(through)!.closeAt) || watermark > sent ||
        h["x-feed"] !== "consolidated" || h["x-hours"] !== "regular" || h["x-format"] !== "jsonl" ||
        h["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/x-ndjson" ||
        !["exchange America/New_York 00:00", "venue America/New_York 00:00"].includes(h["x-session"] ?? "") ||
        h["x-preview-limit"] !== "100" || !/^(?:[1-9]\d?|100)$/.test(h["x-row-count"] ?? "") ||
        Number(h["x-row-count"]) < count || h["x-next-cursor"] != null ||
        ![null, "0"].includes(h["x-bars-charged"]) || [h["x-adjust"],h["x-adjustment"]].some(v => v != null && v !== "raw"))
      throw Error("Invalid daily capture metadata for " + fund);
    return { fund, sent, received, retrievedAt: doc.retrievedAt };
  });
  return { clocks, sha256: daily.sha256 };
}

async function fetchLog(fund: RangeFund, fetcher: typeof fetch): Promise<Log> {
  const path = endpoint(fund);
  const { headers, text, sha256 } = await marketHistoryPreview(path, async (url, init) => {
    const response = await fetcher(url, init);
    if (response.status === 200 && !response.redirected && (!response.url || response.url === url) &&
        !response.headers.has("x-next-cursor") && !response.headers.has("content-range")) return response;
    await response.body?.cancel();
    throw Error("Incomplete corrections response");
  });
  return { fund, source: origin + path, retrievedAt: now(), status: 200, sent: headers.get("date"),
    type: headers.get("content-type"), charged: headers.get("x-bars-charged"), text, sha256 };
}

function revisions(log: Log, fund: RangeFund, date: string, cutoff: number, dailyReceived: number) {
  const received = utc(log.retrievedAt, true), sent = sentAt(log.sent, received);
  if (log.fund !== fund || log.source !== origin + endpoint(fund) || log.status !== 200 ||
      log.type?.split(";")[0].trim().toLowerCase() !== "application/json" || ![null, "0"].includes(log.charged) ||
      log.retrievedAt.slice(0, 10) !== date || received > cutoff || received < dailyReceived ||
      sent + 1000 <= dailyReceived || Buffer.byteLength(log.text) > 128_000 || sha(log.text) !== log.sha256)
    throw Error("Unverified corrections response for " + fund);
  const body = JSON.parse(log.text);
  // One complete, unfiltered ticker page only. Never interpret an incomplete page as a clean audit.
  if (body.next_cursor !== null || !Array.isArray(body.corrections) || body.corrections.length > 100)
    throw Error("Partial or unbounded corrections log");
  const seen = new Set<string>();
  let previous = received;
  for (const row of body.corrections as Revision[]) {
    const publication = utc(row.published_at), start = utc(row.start), end = utc(row.end);
    if (row.ticker !== fund || row.dataset !== "stocks/us" || row.feed !== "consolidated" ||
        !(typeof row.id === "string" && /^[a-zA-Z0-9._:-]{1,160}$/.test(row.id) || Number.isSafeInteger(row.id)) ||
        seen.has(String(row.id)) || publication > previous || publication >= sent + 1000 || end <= start || start > publication ||
        !["1m", "1h", "1d"].includes(row.timeframe) || !["added", "withdrawn", "replaced"].includes(row.change) ||
        !Number.isSafeInteger(row.rows) || row.rows <= 0 || !Array.isArray(row.fields) || !row.fields.length ||
        new Set(row.fields).size !== row.fields.length || row.fields.some(field => !fields.includes(field)))
      throw Error("Invalid corrections identity, range or fields for " + fund);
    previous = publication;
    seen.add(String(row.id));
  }
  return body.corrections as Revision[];
}

function sessionClock(session: string) {
  const clock = exchangeSession(session)!;
  return { session, open: Date.parse(clock.openAt), close: Date.parse(clock.closeAt),
    daily: Date.parse(newYorkTimestamp(session.replaceAll("-", "") + "T000000")!) };
}

function compare(row: Revision, days: ReturnType<typeof sessionClock>[], daily: { sent: number; received: number }) {
  const start = utc(row.start), end = utc(row.end), published = utc(row.published_at);
  // The range can span gaps. These are possible intersections, never an assertion
  // that every session inside a multi-day envelope actually changed.
  const candidates = days.filter(day => row.timeframe === "1d"
    ? start <= day.daily && day.daily < end : day.open < end && day.close > start);
  if (!candidates.length) return [];
  const timing = published > daily.received ? "after-capture" :
    published + (row.published_at.includes(".") ? 1 : 1000) <= daily.sent ? "before-capture" : "uncertain";
  const ohlc = row.fields.filter(field => ["open", "high", "low", "close"].includes(field));
  // Daily OHLC comes from regular minutes. Hourly auction backfills affect
  // activity aggregates only. A changed intraday open/close can touch a daily
  // boundary only in the first/last regular minute. Additions/removals can
  // change extrema or move either boundary even when fields are incomplete.
  const possibleDailyOhlc = candidates.filter(day => row.timeframe !== "1h" &&
    (row.change !== "replaced" || ohlc.some(field => row.timeframe === "1d" || field === "high" || field === "low" ||
      (field === "open" && start < day.open + 60_000) || (field === "close" && end > day.close - 60_000))));
  return [{ id: row.id, publishedAt: row.published_at, timing, timeframe: row.timeframe, change: row.change,
    start: row.start, endExclusive: row.end, fields: row.fields, sourceRows: row.rows,
    candidateSessions: candidates.map(d => d.session), possibleDailyOhlcSessions: possibleDailyOhlc.map(d => d.session) }];
}

/** Private revision metadata only. No authority to settle prices or attest to tape corrections. */
export async function reviewMarketHistoryCorrections(root: string, { from, through }: Window,
  { live = false, asOf, fetcher = fetch }: { live?: boolean; asOf?: string; fetcher?: typeof fetch } = {}) {
  const started = now(), cutoff = utc(asOf ?? started, true);
  if (cutoff > Date.parse(started) || (live && asOf !== undefined)) throw Error("Use an as-of clock only for offline replay");
  const calendar = exchangeCalendarVersion(from, through), days = exchangeSessions(from, through).map(sessionClock);
  if (days[0]?.session !== from || days.at(-1)?.session !== through || days.length > 100)
    throw Error("Use one to 100 consecutive exchange sessions");
  const home = join(root, ".consensus/private-market-history"), directory = join(home, "corrections-v1");
  const daily = await dailyMetadata(home, through, days.length, cutoff);
  const suffix = "-" + from + "-" + through + ".json";
  if (live) await durableDirectory(directory, 0o700);
  const info = await lstat(directory);
  if (!info.isDirectory() || (info.mode & 0o077)) throw Error("Expected a private corrections directory");
  const day = (asOf ?? started).slice(0, 10);
  const date = live ? day : (await readdir(directory)).filter(name => name.endsWith(suffix))
    .map(name => name.slice(0, -suffix.length)).filter(stamp => /^\d{4}-\d\d-\d\d$/.test(stamp) && stamp <= day).sort().at(-1);
  if (!date) throw Error("No matching corrections receipt");
  const path = join(directory, date + suffix);
  let saved = await readResearchReceipt<Receipt>(path);
  if (!saved && !live) throw Error("Missing corrections receipt");
  const fresh = !saved;
  if (!saved) {
    const logs: Log[] = [];
    for (const fund of RANGE_FUNDS) logs.push(await fetchLog(fund, fetcher));
    const packet = { method, from, through, date, dailySha256: daily.sha256, calendar, logs };
    saved = { packet, sha256: sha(JSON.stringify(packet)) };
  }
  const { packet, sha256 } = saved;
  if (sha256 !== sha(JSON.stringify(packet)) || packet.method !== method || packet.calendar !== calendar ||
      packet.from !== from || packet.through !== through || packet.date !== date ||
      packet.dailySha256 !== daily.sha256 || packet.logs.length !== RANGE_FUNDS.length)
    throw Error("Corrections or daily receipt changed");
  const latest = live ? Date.now() : cutoff;
  const funds = daily.clocks.map((clock, i) => {
    const log = packet.logs[i];
    const entries = revisions(log, clock.fund, date, latest, clock.received);
    const overlaps = entries.flatMap(row => compare(row, days, clock));
    const possible = overlaps.filter(row => row.possibleDailyOhlcSessions.length);
    return { fund: clock.fund, source: log.source, sha256: log.sha256, dailyRetrievedAt: clock.retrievedAt,
      logRetrievedAt: log.retrievedAt, entries: entries.length, overlaps,
      status: !overlaps.length ? "no-overlapping-revision" : !possible.length ? "no-applicable-daily-ohlc-revision" :
        possible.some(row => row.timing !== "before-capture") ? "daily-ohlc-review-needed" : "daily-ohlc-revision-before-capture" };
  });
  if (fresh) await durableJSON(path, saved, true);
  const changes = funds.flatMap(fund => fund.overlaps);
  return { method, from, through, date, calendar, references, sha256, dailySha256: daily.sha256,
    scope: "regular bar revisions only", fundSessions: funds.length * days.length,
    revisions: funds.reduce((sum, row) => sum + row.entries, 0), overlappingRevisions: changes.length,
    possibleDailyOhlcRevisions: changes.filter(row => row.possibleDailyOhlcSessions.length).length,
    reviewNeeded: changes.some(row => row.timing !== "before-capture"), funds };
}
