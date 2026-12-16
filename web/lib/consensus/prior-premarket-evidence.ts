import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { immutableSourceReceipt } from "../publication-storage.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { MARKET_HISTORY_ETF_IDS } from "./market-history-boundaries.ts";
import { marketHistoryPreview } from "./market-history-preview.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";
import { nextPremarketOpen } from "./tlt-premarket-signal.ts";

const minute = 60_000, day = 1440 * minute;
const iso = (n: number) => new Date(n).toISOString();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const now = () => new Date().toISOString();
const method = "prior-premarket-observed-trades-v1";
type Original = { path: string; text: string; sha256: string; headers: Record<string, string | null>; retrievedAt: string };
type Receipt = { method: typeof method; fund: RangeFund; session: string; originals: Original[] };
type Identity = { fund: RangeFund; session: string; expiresAt: string };
export type PriorPremarketEvidence = Identity & (
  | { status: "unavailable"; reason: string }
  | { status: "observed"; changePct: number; activeMinutes: number; firstMinute: string; lastMinute: string;
      retrievedAt: string; sha256: string }
);

function windowFor(fund: RangeFund, session: string) {
  const clock = exchangeSession(session);
  if (!clock) throw Error("Premarket requires a reviewed session");
  const bell = Date.parse(clock.openAt), start = bell - 330 * minute;
  // Fixed offsets place midnight at the desired boundary, including across a DST weekend.
  const winter = new Date(bell).getUTCHours() === 14;
  const zones = winter ? ["UTC-09:00", "UTC+09:30"] : ["UTC-08:00", "UTC+10:30"];
  const paths = zones.map(tz => "bars/stocks/us/" + fund + "/1d?" +
    new URLSearchParams({ hours: "extended", tz, adjust: "raw" }));
  paths.push("stocks/us/" + fund + "/gaps?" + new URLSearchParams({
    timeframe: "1m", hours: "extended", start: iso(start), end: iso(bell - minute),
  }));
  return { bell, start, zones, paths, expiresAt: nextPremarketOpen(session) };
}

function verifiedSlots(text: string, fund: RangeFund, start: number, bell: number) {
  const data = JSON.parse(text);
  if (data.ticker !== fund || data.dataset !== "stocks/us" || data.timeframe !== "1m" ||
      data.feed !== "consolidated" || data.hours !== "extended" || data.reliable !== true || data.witness !== "iex" ||
      Date.parse(data.start) !== start || Date.parse(data.end) !== bell - minute || data.bars !== 330 ||
      !Number.isInteger(data.present) || data.present < 2 || data.present > 330 ||
      !Array.isArray(data.ranges) || data.missing?.traded !== 0 || data.missing?.reasons?.missing_data)
    throw Error("Premarket coverage map unavailable");
  const slots = new Set(Array.from({ length: 330 }, (_, i) => start + i * minute));
  const tally = new Map([["this_ticker", 0], ["market_wide", 0], ["venue_break", 0]]);
  let last = start;
  for (const gap of data.ranges) {
    const a = Date.parse(gap.start), b = Date.parse(gap.end);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a % minute || b % minute || a < last || b > bell ||
        a >= b || gap.bars !== (b - a) / minute || !tally.has(gap.kind) ||
        gap.traded !== 0 || gap.reason === "missing_data") throw Error("Unverified premarket gap");
    for (let t = a; t < b; t += minute) slots.delete(t);
    last = b;
    tally.set(gap.kind, tally.get(gap.kind)! + gap.bars);
  }
  if (slots.size !== data.present || [...tally].some(([key, n]) => data.missing[key] !== n))
    throw Error("Premarket minute totals disagree");
  return slots;
}

function recordedMinutes(text: string, fund: RangeFund, start: number, bell: number) {
  const slots = verifiedSlots(text, fund, start, bell);
  return { firstMinute: iso(Math.min(...slots)), lastMinute: iso(Math.max(...slots)), activeMinutes: slots.size };
}

// Each day contains prices outside the premarket. Use ONLY the open of the day
// starting at 04:00 and ONLY the close of the day ending at 09:30 (exclusive).
function edge(doc: Original, fund: RangeFund, zone: string, bucket: number, field: "open" | "close") {
  const h = doc.headers;
  const lines = doc.text.trim().split(/\r?\n/);
  if (h["x-hours"] !== "extended" || h["x-session"] !== zone + " 00:00" ||
      h["x-format"] !== "jsonl" || h["x-preview-limit"] !== "100" ||
      lines.length > 100 || h["x-row-count"] !== String(lines.length))
    throw Error("Unexpected premarket price window");
  const rows = lines.map(line => JSON.parse(line)).filter(r => Date.parse(r.timestamp) === bucket);
  const r = rows[0];
  if (rows.length !== 1 || r.symbol !== fund || r.symbol_id !== MARKET_HISTORY_ETF_IDS[fund] ||
      r.gap_fill_method !== 0 || r.is_gap !== false || !Number.isSafeInteger(r.trade_count) || r.trade_count < 1 ||
      !Number.isFinite(r[field]) || r[field] <= 0) throw Error("Missing premarket boundary");
  return r[field] as number;
}

function verify(receipt: Receipt, fund: RangeFund, session: string, cutoff: string): PriorPremarketEvidence {
  const { expiresAt, bell, start, paths, zones } = windowFor(fund, session);
  const originals = receipt.originals;
  if (receipt.method !== method || receipt.fund !== fund || receipt.session !== session ||
      !Array.isArray(originals) || originals.length !== 3 || !rangeInstant(cutoff) || cutoff >= expiresAt)
    throw Error("Invalid or expired premarket receipt");
  for (const [i, doc] of originals.entries()) {
    const h = doc.headers, served = Date.parse(h.date ?? "");
    if (doc.path !== paths[i] || sha(doc.text) !== doc.sha256 || h["x-feed"] !== "consolidated" ||
        !rangeInstant(doc.retrievedAt) || doc.retrievedAt > cutoff ||
        !Number.isFinite(served) || served > Date.parse(doc.retrievedAt) || served < bell ||
        (i < 2 && !(Date.parse(h["x-data-through"] ?? "") >= bell && Date.parse(h["x-data-through"]!) <= served)))
      throw Error("Invalid premarket source or timing");
  }
  if (originals[0].headers["x-data-through"] !== originals[1].headers["x-data-through"])
    throw Error("Premarket price deliveries differ");
  const minutes = recordedMinutes(originals[2].text, fund, start, bell);
  const first = edge(originals[0], fund, zones[0], start, "open");
  const last = edge(originals[1], fund, zones[1], bell - day, "close");
  return { fund, session, expiresAt, status: "observed", ...minutes,
    changePct: Number((100 * (last / first - 1)).toFixed(1)) || 0,
    retrievedAt: originals.map(r => r.retrievedAt).sort().at(-1)!, sha256: sha(JSON.stringify(receipt)) };
}

/** Offline control for the 04:00–07:00 charts. Verify the entire prior
 * delivery, including all 330 minutes and both boundaries, before slicing.
 * Only minute offsets leave this function. No prices enter the comparison. */
export async function readEarlyMinuteOffsets(root: string, fund: RangeFund, session: string, cutoff: string) {
  const offsets = await readPremarketMinuteOffsets(root, fund, session, cutoff);
  return offsets?.filter(n => n < 180) ?? null;
}

export async function readPremarketMinuteOffsets(root: string, fund: RangeFund, session: string, cutoff: string) {
  if (!root.trim() || !RANGE_FUNDS.includes(fund) || !/^\d{4}-\d{2}-\d{2}$/.test(session))
    throw Error("Invalid earlier session");
  const { start, bell } = windowFor(fund, session);
  const receipt = await readResearchReceipt<Receipt>(
    resolve(root, ".consensus/private-market-history/prior-premarket-observed-v1", fund + "-" + session + ".json"));
  if (!receipt) return null;
  verify(receipt, fund, session, cutoff);
  const slots = verifiedSlots(receipt.originals[2].text, fund, start, bell);
  return [...slots].map(t => (t - start) / minute);
}

/** Dated, nonvoting first-to-last observed premarket trade. A missing first or
 * last minute changes the stated interval. No inference about unobserved trades.
 * The two raw prices come from one trading morning on the same share basis. */
export async function collectPriorPremarketEvidence(root?: string, fetcher: typeof fetch = fetch,
  clock: () => string = now): Promise<PriorPremarketEvidence[]> {
  return premarketRows(root, fetcher, clock);
}

/** Replay only owner-private originals present at the requested cutoff. A
 * missing or damaged file never triggers collection or an attempted repair. */
export async function loadPriorPremarketEvidence(root: string, cutoff: string): Promise<PriorPremarketEvidence[]> {
  if (!root.trim()) throw Error("Expected the project root for premarket replay");
  return premarketRows(root, null, () => cutoff);
}

async function premarketRows(root: string | undefined, fetcher: typeof fetch | null,
  clock: () => string): Promise<PriorPremarketEvidence[]> {
  const at = clock();
  if (!rangeInstant(at)) throw Error("Invalid premarket collection clock");
  const local = newYorkDate(at);
  let session = local;
  do { session = iso(Date.parse(session) - day).slice(0, 10); } while (!exchangeSession(session));
  const expiresAt = nextPremarketOpen(session);
  const directory = root ? resolve(root, ".consensus/private-market-history/prior-premarket-observed-v1") : undefined;
  return Promise.all(RANGE_FUNDS.map(async (fund): Promise<PriorPremarketEvidence> => {
    const identity = { fund, session, expiresAt };
    if (at >= expiresAt) return { ...identity, status: "unavailable", reason: "expired" };
    const filename = fund + "-" + session + ".json";
    try {
      if (fetcher === null) {
        const receipt = await readResearchReceipt<Receipt>(resolve(directory!, filename));
        if (!receipt) return { ...identity, status: "unavailable", reason: "Missing premarket receipt" };
        return verify(receipt, fund, session, at);
      }
      const { paths } = windowFor(fund, session);
      const receipt = await immutableSourceReceipt<Receipt>(directory, filename, async () => {
        const originals = [];
        for (const path of paths) {
          const doc = await marketHistoryPreview(path, fetcher);
          const headers = Object.fromEntries(["date", "x-hours", "x-session", "x-data-through", "x-feed",
            "x-format", "x-preview-limit", "x-row-count"].map(name => [name, doc.headers.get(name)]));
          originals.push({ path, headers, text: doc.text, sha256: doc.sha256, retrievedAt: clock() });
        }
        return { method, fund, session, originals };
      }, r => { verify(r, fund, session, clock()); });
      return verify(receipt, fund, session, clock());
    } catch (e) {
      const reason = e instanceof Error && /^(Invalid|Missing|Premarket|Unexpected|Unverified) premarket |^Premarket (price|minute|coverage) |^Source HTTP \d{3}$/.test(e.message)
        ? e.message : "Premarket evidence unavailable";
      return { ...identity, status: "unavailable", reason };
    }
  }));
}
