import { link, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { acquirePublicationLock, finishPublicationLock } from "../publication-lock.ts";
import { durableDirectory, durableJSON, syncDirectory } from "../publication-storage.ts";
import { FIRST_PUBLIC_FORECAST } from "./cftc-release-clocks.ts";
import { exchangeSession, exchangeSessions, trailingExchangeSessions } from "./exchange-calendar.ts";
import { digest } from "./history.ts";
import { freeMarketHistoryBalance, MARKET_HISTORY_ETF_IDS } from "./market-history-boundaries.ts";
import {
  decodeMarketHistoryHours,
  type DeliveredMarketHistoryHours,
  type MarketHistoryAdjustment,
  type MarketHistoryGrid,
} from "./market-history-closes.ts";
import {
  authenticatedFreeMarketHistoryResponse,
  etfHourSource,
  fetchFreeEtfHours,
  type FreeHourlyAccount,
} from "./market-history-hourly-access.ts";
import { marketHistoryPreview } from "./market-history-preview.ts";
import {
  RANGE_ATTRIBUTION,
  RANGE_FUNDS,
  RANGE_MAX_AGE,
  RANGE_POLICY,
  RANGE_SOURCE,
  rangeInstant,
  validateSessionRanges,
  type RangeFund,
  type SessionRange,
  type MarketHistoryRanges,
} from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { newYorkDate } from "./time.ts";

const HOUR = 3_600_000,
  DAY = 24 * HOUR;
const home = (root: string) => resolve(root, ".consensus/private-market-history");
const own = (root: string) => join(home(root), "regular-session-ranges-v1");
const grids = ["Asia/Kolkata", "exchange"] as const,
  bases = ["raw", "splits"] as const;
const now = () => new Date().toISOString();
type FileRef = { file: string; pointer?: true; originalSha256?: string };
type Native = DeliveredMarketHistoryHours;
type Loaded = {
  file: string;
  delivery: Native;
  parsed: Map<number, { open: number; high: number; low: number; close: number }>;
  through: number;
  capturedAt: string;
};
type LegTuple = [Loaded, Loaded, Loaded, Loaded];
type Review = {
  method: typeof RANGE_POLICY;
  fund: RangeFund;
  session: string;
  recordedAt: string;
  native: [string, string, string, string];
  closeFifth: number;
};
type Catalogue = {
  dataset: string;
  ticker: string;
  contract: { exchange: string; status: string };
  bars: { timeframes: { timeframe: string; feed: string; venue: string; last: string; updated: string }[] };
};
type Group = { from: string; through: string; legs: Partial<Record<MarketHistoryGrid, FileRef[]>> };
const objectHash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const otherFile = (e: unknown) => (e as NodeJS.ErrnoException).code === "EEXIST";
const side = (grid: MarketHistoryGrid) => (grid === "exchange" ? "close" : "open");

async function files(path: string) {
  try {
    return await readdir(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
async function first<T>(filename: string, value: T) {
  try {
    await durableJSON(filename, value, true);
  } catch (e) {
    if (!otherFile(e)) throw e;
  }
  const stored = await readResearchReceipt<T>(filename);
  if (!stored) throw Error("Missing immutable range evidence");
  return stored;
}

function loadLeg(
  file: string,
  delivery: Native,
  fund: RangeFund,
  grid: MarketHistoryGrid,
  basis: MarketHistoryAdjustment,
  cutoff: string,
  hours?: "extended",
): Loaded {
  if (
    Object.keys(delivery.headers).some((h) =>
      /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key)$/i.test(h),
    )
  )
    throw Error("Unexpected private header in the hourly receipt");
  freeMarketHistoryBalance(new Headers(delivery.headers));
  const { capture, rows } = decodeMarketHistoryHours(delivery, fund, cutoff, grid, basis, hours);
  if (rows[0].symbol_id !== MARKET_HISTORY_ETF_IDS[fund]) throw Error("Hourly source lists another security");
  return {
    file,
    delivery,
    through: Date.parse(capture.through),
    capturedAt: capture.capturedAt,
    parsed: new Map(rows.map((r) => [Date.parse(r.timestamp), r])),
  };
}

function completeLeg(leg: Loaded, grid: MarketHistoryGrid, day: string) {
  const clock = exchangeSession(day);
  if (!clock) return false;
  const open = Date.parse(clock.openAt),
    close = Date.parse(clock.closeAt);
  if (close - open !== 6.5 * HOUR || leg.through < close || Date.parse(leg.capturedAt) < close) return false;
  if (grid === "Asia/Kolkata") return leg.parsed.has(open);
  for (let start = close - HOUR; start >= open; start -= HOUR) if (!leg.parsed.has(start)) return false;
  return true;
}

function completeRange(early: Loaded, late: Loaded, day: string) {
  const clock = exchangeSession(day);
  if (!clock) return null;
  const start = Date.parse(clock.openAt),
    end = Date.parse(clock.closeAt);
  const a = new URL(early.delivery.source).searchParams,
    b = new URL(late.delivery.source).searchParams;
  if (
    a.get("start") !== b.get("start") ||
    a.get("end") !== b.get("end") ||
    a.get("start")! > day ||
    a.get("end")! < day ||
    end - start !== 6.5 * HOUR ||
    Math.min(early.through, late.through, Date.parse(early.capturedAt), Date.parse(late.capturedAt)) < end
  )
    return null;
  const firstBar = early.parsed.get(start);
  if (!firstBar) return null;
  let high = firstBar.high,
    low = firstBar.low,
    close = 0,
    covered = start + HOUR;
  // Every exchange-clock hour in the core session, in ascending order. The first overlaps the opening half-hour.
  const starts = [];
  for (let t = end - HOUR; t >= start; t -= HOUR) starts.unshift(t);
  for (const t of starts) {
    const bar = late.parsed.get(t);
    if (!bar || t > covered || t < start || t + HOUR > end) return null;
    high = Math.max(high, bar.high);
    low = Math.min(low, bar.low);
    close = bar.close;
    covered = Math.max(covered, t + HOUR);
  }
  return covered === end && high > low ? { open: firstBar.open, high, low, close } : null;
}

/** Compute the exact fifth using the quoted decimal values, including points mathematically on a boundary. */
export function closeFifth(high: number, low: number, close: number) {
  if (
    ![high, low, close].every((n) => Number.isFinite(n) && n > 0) ||
    high <= low ||
    close < low ||
    close > high
  )
    throw Error("Indeterminate session range");
  const decimal = (n: number) => {
    const [mantissa, exponent] = String(n).split("e"),
      dot = mantissa.indexOf(".");
    return {
      value: BigInt(mantissa.replace(".", "")),
      scale: (dot === -1 ? 0 : mantissa.length - dot - 1) - Number(exponent ?? 0),
    };
  };
  const prices = [high, low, close].map(decimal),
    scale = Math.max(...prices.map((p) => p.scale));
  const [h, l, c] = prices.map((p) => p.value * 10n ** BigInt(scale - p.scale));
  return Math.min(5, 1 + Number((5n * (c - l)) / (h - l)));
}
function verifiedFifth(values: LegTuple, day: string) {
  const raw = completeRange(values[0], values[1], day),
    split = completeRange(values[2], values[3], day);
  if (!raw || !split || raw.high !== split.high || raw.low !== split.low || raw.close !== split.close)
    return null;
  return closeFifth(raw.high, raw.low, raw.close);
}
/** A full-day file can also contain the seven exact core buckets. Require the
 * raw and split-only OHLC for every selected bucket, then the full daily bar.
 * The 09:00 and 15:30 straddlers and outside-session trades cannot contribute.
 * This path produces a fifth only. No hourly or price evidence is promoted. */
export function checkedTltCoreFifth(day:string, originals:Native[], at:string,
  daily:{session:string;open:number;high:number;low:number;close:number}) {
  const clock=exchangeSession(day);
  if (originals.length!==4 || !rangeInstant(at) || !clock || day!==daily.session ||
      Date.parse(clock.closeAt)-Date.parse(clock.openAt)!==6.5*HOUR)
    throw Error("Expected one full TLT core session");
  const legs=originals.map((d,i)=>{
    const q=new URL(d.source).searchParams;
    if (q.get("start")!==day || q.get("end")!==day || q.get("limit")!=="5000" ||
        q.get("format")!=="jsonl" || q.get("tz")!==grids[i%2]) throw Error("Wrong TLT core delivery");
    return loadLeg("",d,"TLT",grids[i%2],bases[Math.floor(i/2)],at,"extended");
  }) as LegTuple;
  const fields=["open","high","low","close"] as const;
  const raw=completeRange(legs[0],legs[1],day);
  const fifth=verifiedFifth(legs,day);
  if (!raw || fifth===null || fields.some(k=>raw[k]!==daily[k]))
    throw Error("TLT core range disagrees with the regular daily delivery");
  const times=[Date.parse(clock.openAt)];
  for(let t=Date.parse(clock.closeAt)-HOUR;t>=times[0];t-=HOUR) times.push(t);
  for(const [i,t] of times.entries()){
    const grid=i===0 ? 0 : 1;
    const a=legs[grid].parsed.get(t), b=legs[grid+2].parsed.get(t);
    if (!a || !b || fields.some(k=>a[k]!==b[k])) throw Error("TLT hourly share bases differ");
  }
  return fifth;
}

/** Recheck the seven wholly regular buckets on each share basis before
 * using the one from 09:30 through 10:29. Overlapping volumes are never
 * summed. This private chart input grants no new price-control status. */
export function checkedOpeningHour(fund:RangeFund, day:string, originals:Native[], at:string,
  daily:{session:string;open:number;high:number;low:number;close:number}, extended:boolean) {
  const clock=exchangeSession(day);
  if(!clock || day!==daily.session || originals.length!==4 || !rangeInstant(at) ||
      Date.parse(clock.closeAt)-Date.parse(clock.openAt)!==6.5*HOUR || (extended && fund!=="TLT"))
    throw Error("Expected four original hourly deliveries for one full session");
  const legs=originals.map((d,i)=>{
    const query=new URL(d.source).searchParams;
    if (extended && (query.get("start")!==day || query.get("end")!==day || query.get("hours")!=="extended"))
      throw Error("Different extended TLT window");
    return loadLeg("",d,fund,grids[i%2],bases[Math.floor(i/2)],at,extended?"extended":undefined);
  }) as LegTuple;
  const fields=["open","high","low","close"] as const;
  for(const leg of [0,2] as const){
    const verified=completeRange(legs[leg],legs[leg+1],day);
    if(!verified||fields.some(k=>verified[k]!==daily[k]))throw Error("Hourly and daily session ranges differ");
  }
  const start=Date.parse(clock.openAt),end=Date.parse(clock.closeAt);
  for(let t=start;t<end;t+=t===start?HOUR/2:HOUR){
    const i=t===start?0:1;
    const a=legs[i].parsed.get(t),b=legs[i+2].parsed.get(t);
    if(!a||!b||fields.some(k=>a[k]!==b[k]))throw Error("Unverified hourly chart bucket");
  }
  const {open,high,low,close}=legs[0].parsed.get(start)!;
  return {open,high,low,close};
}

/** Offline source qualification. Only the coarse derived observation is returned. */
export function rangeFromSignedMarketHistory(
  fund: RangeFund,
  days: string[],
  originals: [Native, Native, Native, Native],
  cutoff: string,
) {
  const legs = originals.map((d, i) =>
    loadLeg("", d, fund, grids[i % 2], bases[Math.floor(i / 2)], cutoff),
  ) as LegTuple;
  return days.map((session) => ({ session, closeFifth: verifiedFifth(legs, session) }));
}
function fullSessions(left: string, at: string) {
  return trailingExchangeSessions(left, newYorkDate(at)).filter(day => {
    const clock = exchangeSession(day)!;
    return clock.closeAt <= at && Date.parse(clock.closeAt) - Date.parse(clock.openAt) === 6.5 * HOUR;
  }).reverse();
}

export const recentRangeSessions = (at: string) => {
  const left = new Date(Date.parse(at) - RANGE_MAX_AGE - DAY).toISOString().slice(0, 10);
  return fullSessions(left, at).filter(day => Date.parse(at) - Date.parse(exchangeSession(day)!.closeAt) <= RANGE_MAX_AGE);
};

// The private settlement check looks back 35 calendar days. A repaired session can
// become input to that check without ever becoming eligible for today's display.
function recoverySessions(at: string) {
  const left = new Date(Date.parse(newYorkDate(at)) - 35 * DAY).toISOString().slice(0, 10);
  const first = newYorkDate(FIRST_PUBLIC_FORECAST);
  return fullSessions(left, at).filter(day => day >= first || Date.parse(at) - Date.parse(exchangeSession(day)!.closeAt) <= RANGE_MAX_AGE);
}

export async function reviewedMarketHistoryRangeSources(
  root: string,
  fund: RangeFund,
  day: string,
  at: string,
) {
  const dir = own(root),
    review = await readResearchReceipt<Review>(join(dir, "reviews", fund, day + ".json"));
  if (!review || review.recordedAt > at) return null;
  if (
    review.method !== RANGE_POLICY ||
    review.fund !== fund ||
    review.session !== day ||
    !rangeInstant(review.recordedAt) ||
    !Array.isArray(review.native) ||
    review.native.length !== 4 ||
    !review.native.every(objectHash)
  )
    throw Error("Invalid saved session range");
  const legs = (await Promise.all(
    review.native.map(async (id, i) => {
      const path = join(dir, "objects", id + ".json"),
        d = await readResearchReceipt<Native>(path);
      if (!d || digest(d) !== id) throw Error("Hourly range original differs from its receipt");
      return loadLeg(path, d, fund, grids[i % 2], bases[Math.floor(i / 2)], review.recordedAt);
    }),
  )) as LegTuple;
  if (verifiedFifth(legs, day) !== review.closeFifth)
    throw Error("Saved session range does not match its four original deliveries");
  const row: SessionRange = {
    fund,
    session: day,
    closeFifth: review.closeFifth,
    observedAt: exchangeSession(day)!.closeAt,
    verifiedAt: review.recordedAt,
    receiptSha256: digest(review),
  };
  return { row, native: legs.map(leg => leg.delivery) };
}
/** Keep price-control consumers on the original authenticated range path. */
export async function observedMarketHistoryRange(root:string,fund:RangeFund,day:string,at:string) {
  const primary=await reviewedMarketHistoryRangeSources(root,fund,day,at);
  if (fund!=="TLT") return primary?.row ?? null;
  const {readTltCoreRange}=await import("./tlt-core-range.ts");
  const supplemental=await readTltCoreRange(root,day,at);
  if (primary && supplemental && primary.row.closeFifth!==supplemental.closeFifth)
    throw Error("Differing verified TLT range observations");
  return primary?.row ?? supplemental;
}

export async function loadMarketHistoryRanges(
  root: string,
  at: string,
  warn: (message: string) => void = () => {},
): Promise<MarketHistoryRanges | undefined> {
  if (!rangeInstant(at)) throw Error("Invalid session range cutoff");
  const dates = recentRangeSessions(at),
    rows: SessionRange[] = [];
  for (const fund of RANGE_FUNDS)
    for (const day of dates) {
      try {
        const row = await observedMarketHistoryRange(root, fund, day, at);
        if (row) {
          rows.push(row);
          break;
        }
      } catch (e) {
        warn(fund + " " + day + ": " + (e instanceof Error ? e.message : "range evidence unavailable"));
      }
    }
  if (!rows.length) return undefined;
  const result = { method: RANGE_POLICY, url: RANGE_SOURCE, attribution: RANGE_ATTRIBUTION, rows } as const;
  validateSessionRanges(result, at);
  return result;
}

/** Reuse saved authorized hourly bodies only. The historical qualification store also contains other,
 * research-only controls, so enumerate its two named hourly response formats explicitly. */
async function buildInventory(root: string, dates: string[], cutoff: string) {
  const base = home(root),
    found = new Map<string, Group[]>();
  function add(
    fund: string,
    basis: MarketHistoryAdjustment,
    from: string,
    through: string,
    grid: MarketHistoryGrid,
    ref: FileRef,
  ) {
    if (!RANGE_FUNDS.includes(fund as RangeFund)) return;
    const key = fund + "/" + basis,
      groups = found.get(key) ?? [];
    let group = groups.find((g) => g.from === from && g.through === through);
    if (!group) {
      group = { from, through, legs: {} };
      groups.push(group);
      found.set(key, groups);
    }
    (group.legs[grid] ??= []).push(ref);
  }
  for (const dir of [
    join(own(root), "legs"),
    join(base, "firstrate-controls"),
    join(base, "five-etf-qualification"),
    join(base, "tlt-settlement"),
  ]) {
    const listing = await files(dir);
    for (const name of listing) {
      const dated =
        /^(SPY|QQQ|IWM|DIA|TLT)-(\d{4}-\d\d-\d\d)-(\d{4}-\d\d-\d\d)-(raw|splits)-(open|close)\.json$/.exec(
          name,
        );
      const pair = /^(SPY|QQQ|IWM|DIA|TLT)-(\d{4}-\d\d-\d\d)-(\d{4}-\d\d-\d\d)-(opening|closing)\.json$/.exec(
        name,
      );
      const pointer = /^(\d{4}-\d\d-\d\d)-(\d{4}-\d\d-\d\d)-(opening|closing)\.json$/.exec(name);
      const file = join(dir, name);
      if (dated && (dir === join(own(root), "legs") || dir === join(base, "firstrate-controls")))
        add(
          dated[1],
          dated[4] as MarketHistoryAdjustment,
          dated[2],
          dated[3],
          dated[5] === "open" ? "Asia/Kolkata" : "exchange",
          { file },
        );
      else if (pair && dir === join(base, "five-etf-qualification"))
        add(pair[1], "raw", pair[2], pair[3], pair[4] === "opening" ? "Asia/Kolkata" : "exchange", { file });
      else if (pointer && dir === join(base, "tlt-settlement"))
        add("TLT", "raw", pointer[1], pointer[2], pointer[3] === "opening" ? "Asia/Kolkata" : "exchange", {
          file,
          pointer: true,
        });
    }
  }
  // A TLT settlement manifest can pin a complete response even when a convenience pointer is absent.
  // Only use its two signed hourly source addresses. This range never opens settlement prices or external controls.
  const settlement = join(base, "tlt-settlement"),
    manifests = join(settlement, "settlements");
  for (const name of await files(manifests)) {
    const match = /^(\d{4}-\d\d-\d\d)_(\d{4}-\d\d-\d\d)_([a-f0-9]{64})\.json$/.exec(name);
    if (!match || !dates.some((day) => day >= match[2] && day <= match[1])) continue;
    try {
      const entry = await readResearchReceipt<{
        review: {
          from: string;
          through: string;
          opening: string;
          closing: string;
          windowFrom: string;
          windowThrough: string;
        };
        reviewedAt: string;
        sha256: string;
      }>(join(manifests, name));
      if (
        !entry ||
        entry.review.windowFrom !== match[2] ||
        entry.review.windowThrough !== match[1] ||
        digest(entry.review) !== match[3] ||
        !rangeInstant(entry.reviewedAt) ||
        entry.reviewedAt > cutoff ||
        digest({ review: entry.review, reviewedAt: entry.reviewedAt }) !== entry.sha256
      )
        continue;
      const { from, through, opening, closing } = entry.review;
      for (const [i, id] of [opening, closing].entries())
        if (objectHash(id))
          add("TLT", "raw", from, through, grids[i], {
            file: join(settlement, id + ".json"),
            originalSha256: id,
          });
    } catch {
      continue;
    }
  }
  return found;
}
async function responseFile(ref: FileRef) {
  if (!ref.pointer) return ref.file;
  const ptr = await readResearchReceipt<{ id: string }>(ref.file);
  if (!ptr || !objectHash(ptr.id)) throw Error("Invalid TLT hourly pointer");
  return resolve(ref.file, "../" + ptr.id + ".json");
}
async function cachedPair(
  groups: Group[],
  fund: RangeFund,
  basis: MarketHistoryAdjustment,
  day: string,
  cutoff: string,
  cache: Map<string, Loaded | null>,
) {
  const candidates = groups
    .filter((g) => g.from <= day && g.through >= day && g.legs.exchange && g.legs["Asia/Kolkata"])
    .sort((a, b) => Date.parse(a.through) - Date.parse(a.from) - Date.parse(b.through) + Date.parse(b.from));
  for (const g of candidates) {
    const pair: Loaded[] = [];
    for (const grid of grids) {
      for (const ref of g.legs[grid] ?? []) {
        const token = [fund, basis, grid, ref.file].join("|");
        try {
          if (!cache.has(token)) {
            const file = await responseFile(ref),
              value = await readResearchReceipt<Native>(file);
            if (
              !value ||
              (ref.originalSha256 && digest(value) !== ref.originalSha256) ||
              (ref.pointer && !file.endsWith(digest(value) + ".json"))
            )
              throw Error("Incomplete range source pointer");
            const query = new URL(value.source).searchParams;
            if (query.get("start") !== g.from || query.get("end") !== g.through)
              throw Error("Dated cache and original query differ");
            cache.set(token, loadLeg(file, value, fund, grid, basis, cutoff));
          }
          const item = cache.get(token);
          if (item && completeLeg(item, grid, day)) {
            pair.push(item);
            break;
          }
        } catch {
          cache.set(token, null);
        }
      }
    }
    if (pair.length === 2 && completeRange(pair[0], pair[1], day)) return pair as [Loaded, Loaded];
  }
  return null;
}
async function pinReview(root: string, fund: RangeFund, day: string, legs: LegTuple, recordedAt: string) {
  const value = verifiedFifth(legs, day);
  if (value === null) return false;
  const dir = own(root),
    objects = join(dir, "objects");
  await durableDirectory(objects, 0o700);
  const ids: string[] = [];
  for (const leg of legs) {
    const id = digest(leg.delivery),
      dest = join(objects, id + ".json");
    // Existing production caches are immutable files on the same publisher volume.
    // Hard links retain their original receipts without making another copy of the provider data.
    try {
      await link(leg.file, dest);
      await syncDirectory(objects);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EXDEV") await first(dest, leg.delivery);
      else if (!otherFile(e)) throw e;
    }
    const retained = await readResearchReceipt<Native>(dest);
    if (!retained || digest(retained) !== id)
      throw Error("Hourly capture changed before its range was sealed");
    ids.push(id);
  }
  const out = join(dir, "reviews", fund);
  await durableDirectory(out, 0o700);
  await first<Review>(join(out, day + ".json"), {
    method: RANGE_POLICY,
    fund,
    session: day,
    recordedAt,
    native: ids as Review["native"],
    closeFifth: value,
  });
  const verified = (await reviewedMarketHistoryRangeSources(root, fund, day, recordedAt))?.row;
  if (!verified || verified.closeFifth !== value) throw Error("Competing range review disagrees");
  return true;
}
export function catalogueThrough(text: string, fund: RangeFund, at: string) {
  const c = JSON.parse(text) as Catalogue,
    venue = fund === "TLT" || fund === "QQQ" ? "NASDAQ" : "ARCA";
  const frames = c.bars?.timeframes?.filter(
    (f) => f.timeframe === "1m" && f.venue === "US consolidated tape" && f.feed === "consolidated",
  );
  if (
    c.dataset !== "stocks/us" ||
    c.ticker !== fund ||
    c.contract?.status !== "active" ||
    c.contract.exchange !== venue ||
    frames?.length !== 1
  )
    throw Error("Invalid official ETF catalogue");
  const { last, updated } = frames[0],
    t = Date.parse(last),
    u = Date.parse(updated);
  if (!Number.isFinite(t) || !Number.isFinite(u) || t > u || u > Date.parse(at))
    throw Error("Invalid hourly catalogue availability");
  return t;
}

// Remember the first delivered target even if quota ended before the first
// leg. This is scheduling metadata only, never evidence of a price or review.
async function trackingStart(dir: string, fund: RangeFund, target: string | undefined, cutoff: string) {
  const file = join(dir, "tracking", fund + ".json");
  type Start = { fund: RangeFund; session: string; recordedAt: string };
  let saved = await readResearchReceipt<Start>(file);
  if (!saved && target) {
    await durableDirectory(join(dir, "tracking"), 0o700);
    saved = await first(file, { fund, session: target, recordedAt: cutoff });
  }
  if (!saved) return undefined;
  const session = exchangeSession(saved.session);
  if (saved.fund !== fund || !rangeInstant(saved.recordedAt) || !session || session.closeAt > saved.recordedAt ||
    Date.parse(session.closeAt) - Date.parse(session.openAt) !== 6.5 * HOUR)
    throw Error("Invalid hourly tracking start");
  return saved.recordedAt <= cutoff ? saved.session : undefined;
}

type RequestWindow = { from: string; through: string; hours?: "regular" };
type RangePlan = {
  fund: RangeFund;
  latest?: string;
  lastChance: boolean;
  request?: RequestWindow;
  missing: string[];
};

// Default requests cover at most four UTC dates. Where several verified gaps would fall
// outside that window, the provider's explicit regular-session filter and 100-row limit
// can recover them together without a second daily claim or another billing block.
function planRange(fund: RangeFund, dates: string[], known: Set<string>, started: string | undefined,
  delivered: string[], recent: string[], blocked: Set<string>): RangePlan {
  const latest = dates.find(day => known.has(day));
  const through = delivered[0];
  const missing = delivered.filter(day => started && day >= started && !known.has(day)).reverse();
  const plan: RangePlan = { fund, latest, missing, lastChance: false };
  const actionable = missing.filter(day => !blocked.has(day));
  if (!actionable.length) return plan;
  const start = delivered.filter(day => Date.parse(through) - Date.parse(day) <= 3 * DAY).at(-1)!;
  // Friday drops out on the next delivery after Monday. TLT needs each date
  // for settlement, even if a later range is already on display.
  plan.lastChance = fund === "TLT" && actionable.includes(start) &&
    Date.parse(through) - Date.parse(start) === 3 * DAY;
  const oldest = actionable[0], newest = actionable.at(-1)!;
  if (Date.parse(newest) - Date.parse(oldest) > 3 * DAY && exchangeSessions(oldest, newest).length <= 12) {
    plan.request = { from: oldest, through: newest, hours: "regular" };
    return plan;
  }
  const fresh = latest && recent.includes(latest) && Date.parse(through) - Date.parse(latest) <= DAY;
  // Work through older holes when caught up or only one day behind. Otherwise
  // restore current coverage first. No second window spends the same daily claim.
  if (known.has(through) || blocked.has(through) || (oldest < start && fresh && !plan.lastChance)) {
    const end = actionable.filter(day => Date.parse(day) - Date.parse(oldest) <= 3 * DAY).at(-1)!;
    plan.request = { from: oldest, through: end };
  } else {
    plan.request = { from: start, through };
  }
  return plan;
}

function priorityOrder(plans: RangePlan[], at: string) {
  const groups = new Map<string, RangePlan[]>();
  for (const plan of plans) {
    const key = (plan.latest ?? "0000-00-00") + (plan.lastChance ? "0" : "1");
    const group = groups.get(key) ?? [];
    group.push(plan);
    groups.set(key, group);
  }
  const day = Math.floor(Date.parse(newYorkDate(at)) / DAY);
  return [...groups.keys()].sort().flatMap(key => {
    const group = groups.get(key)!;
    const offset = day % group.length;
    return [...group.slice(offset), ...group.slice(0, offset)];
  });
}

type PreparationOptions = {
  live: boolean;
  fetcher?: typeof fetch;
  environmentKey?: string;
  signal?: AbortSignal;
  clock?: () => string;
};
export async function prepareMarketHistoryRanges(root: string, opts: PreparationOptions) {
  const clock = opts.clock ?? now,
    cutoff = clock(),
    recent = recentRangeSessions(cutoff),
    dates = recoverySessions(cutoff),
    dir = own(root),
    local = new Map<string, Loaded | null>();
  const lock = await acquirePublicationLock(dir, "daily-regular-session-range");
  let failure: { error: unknown } | undefined;
  try {
    // The public catalogue has its own 15s deadline, and the caller can
    // always cancel. Replaying retained evidence spends no request time.
    const fetcher = opts.fetcher ?? fetch;
    const publicRequest: typeof fetch = async (url, init) => {
      opts.signal?.throwIfAborted();
      if (!opts.signal) return fetcher(url, init);
      const signal = init?.signal ? AbortSignal.any([opts.signal, init.signal]) : opts.signal;
      return fetcher(url, { ...init, signal });
    };
    const stockKey = opts.live
      ? (opts.environmentKey ??
        process.env.MARKET_HISTORY_KEY ??
        (await readResearchReceipt<{ apiKey: string }>(join(home(root), "credentials.json")))?.apiKey)
      : undefined;
    const inventory = await buildInventory(root, dates, cutoff),
      diagnostics: Record<string, string> = {},
      failures: Partial<Record<RangeFund, string>> = {},
      pending: Partial<Record<RangeFund, string[]>> = {};
    const describe = (error: unknown) => error instanceof Error ? error.message : "hourly source unavailable";
    const verified = new Map<RangeFund, Set<string>>();
    const added = new Map<RangeFund, Set<string>>();
    const blocked = new Map<RangeFund, Set<string>>();
    const pairFor = (fund: RangeFund, basis: MarketHistoryAdjustment, day: string) =>
      cachedPair(inventory.get(fund + "/" + basis) ?? [], fund, basis, day, cutoff, local);
    async function seal(fund: RangeFund, day: string, raw: [Loaded, Loaded], splits: [Loaded, Loaded]) {
      if (!await pinReview(root, fund, day, [...raw, ...splits], clock())) return false;
      verified.get(fund)!.add(day);
      added.get(fund)!.add(day);
      return true;
    }
    // Public catalogues are cheap and independent. Each security has a separate delivery clock.
    const catalogue = stockKey
      ? await Promise.allSettled(
          RANGE_FUNDS.map(async (fund) =>
            catalogueThrough((await marketHistoryPreview("stocks/us/" + fund, publicRequest)).text, fund, clock()),
          ),
        )
      : [];
    // Replay originals before scheduling. A retained review, an unpaired
    // response and a failed request have different implications for the next run.
    const plans: RangePlan[] = [];
    for (const [index, fund] of RANGE_FUNDS.entries()) {
      const known = new Set<string>();
      const immutable = new Set<string>();
      blocked.set(fund, immutable);
      verified.set(fund, known);
      added.set(fund, new Set());
      try {
        const names = (await files(join(dir, "reviews", fund))).filter(name => /^\d{4}-\d\d-\d\d\.json$/.test(name));
        const existing = new Set(names.map(name => name.slice(0, 10)));
        const result = catalogue[index];
        const delivered = result?.status === "fulfilled"
          ? dates.filter(day => Date.parse(exchangeSession(day)!.closeAt) <= result.value)
          : [];
        const initial = await trackingStart(dir, fund, delivered[0], cutoff);
        let firstReview = [...existing, ...(initial ? [initial] : [])].sort()[0];
        // Before tracking was introduced a short raw delivery could survive
        // without either split grid. Only a revalidated pair may extend the
        // recovery window. Long historical studies are outside this path.
        const prior = (inventory.get(fund + "/raw") ?? []).filter(group =>
          Date.parse(group.through) - Date.parse(group.from) <= 3 * DAY);
        for (const day of dates.toReversed()) {
          if (firstReview && day >= firstReview) break;
          if (await cachedPair(prior, fund, "raw", day, cutoff, local)) {
            firstReview = day;
            break;
          }
        }
        for (const day of dates) {
          if (!recent.includes(day) && (!firstReview || day < firstReview)) continue;
          try {
            if (existing.has(day)) {
              immutable.add(day);
              if (await reviewedMarketHistoryRangeSources(root, fund, day, cutoff)) known.add(day);
              continue;
            }
            const raw = await pairFor(fund, "raw", day);
            if (!raw) continue;
            const splits = await pairFor(fund, "splits", day);
            if (splits && !await seal(fund, day, raw, splits)) {
              immutable.add(day);
              failures[fund] ??= "Range disagreement on " + day;
            }
          } catch (error) {
            immutable.add(day);
            failures[fund] ??= day + " " + describe(error);
          }
        }
        if (result?.status === "rejected") failures[fund] = "catalogue unavailable";
        if (!delivered.length) continue;
        const started = [...known, ...(firstReview ? [firstReview] : [])].sort()[0];
        const plan = planRange(fund, dates, known, started, delivered, recent, immutable);
        if (plan.request) plans.push(plan);
        pending[fund] = plan.missing;
      } catch (error) {
        failures[fund] = describe(error);
      }
    }
    // Give the signed fee check and all requested grids ONE 102s deadline,
    // including any provider-directed pause. Never reset it per fund or retry.
    const abort = AbortSignal.timeout(42_000 + 60_000),
      slot = opts.signal ? AbortSignal.any([abort, opts.signal]) : abort;
    const account: FreeHourlyAccount | undefined = stockKey ? { key: stockKey, signal: slot } : undefined;
    let allowanceError: Error | undefined;
    async function requireFreeBalance(active: FreeHourlyAccount, day: string) {
      if (allowanceError) throw allowanceError;
      if (active.remaining === undefined) {
        try {
          const fee = await authenticatedFreeMarketHistoryResponse(
            "https://getmarkethistory.com/query/v1/fee-rules?dataset=stocks%2Fus&scheme=regulatory_levy&at=" +
              day,
            active.key,
            fetcher,
            slot,
          );
          try {
            if (fee.headers.has("x-bars-charged") && fee.headers.get("x-bars-charged") !== "0")
              throw Error("Unexpected charge on free account preflight");
            active.remaining = freeMarketHistoryBalance(fee.headers);
          } finally {
            await fee.body?.cancel();
          }
        } catch (e) {
          allowanceError = e instanceof Error ? e : Error("Free balance unavailable");
          throw allowanceError;
        }
      }
      if (active.remaining < 100) throw Error("Insufficient free bars for a bounded range request");
    }
    async function fetchBasis(fund: RangeFund, basis: MarketHistoryAdjustment, window: RequestWindow) {
      const { from, through: day, hours } = window;
      const pair: Loaded[] = [];
      for (const grid of grids) {
        const stem = [fund, from, day, basis, side(grid)].join("-") + ".json",
          legs = join(dir, "legs"),
          file = join(legs, stem);
        let delivery = await readResearchReceipt<Native>(file);
        if (!delivery) {
          if (!account) throw Error("Market History free account unavailable");
          if (slot.aborted) throw Error("Hourly collection window ended");
          await requireFreeBalance(account, day);
          if (slot.aborted) throw Error("Hourly collection window ended");
          const url = etfHourSource(fund, from, day, grid, basis, hours),
            claim = join(dir, "requests", newYorkDate(clock()));
          await durableDirectory(claim, 0o700);
          // Reserve at most one billable call per fund, grid and basis on this NY day. A crash may
          // leave a charge ambiguous. The original daily claim bounds subsequent automatic runs.
          const request = join(claim, [fund, basis, side(grid)].join("-") + ".json");
          try {
            await durableJSON(request, { source: url, startedAt: clock(), maxFreeBars: 100 }, true);
          } catch (e) {
            if (otherFile(e)) throw Error("Today's hourly request was already reserved");
            throw e;
          }
          if (slot.aborted) throw Error("Hourly collection window ended");
          const fresh = await fetchFreeEtfHours(fund, from, day, grid, account, fetcher, basis, hours);
          if (fresh.source !== url) throw Error("Unexpected signed hourly source");
          if (Number(fresh.headers["x-bars-charged"]) > 100) throw Error("Unexpected free range charge");
          await durableDirectory(legs, 0o700);
          // A partial response is a real point-in-time delivery. Keep it by its content, but do
          // not occupy the canonical date range and prevent a subsequent completed delivery.
          const parsed = loadLeg(file, fresh, fund, grid, basis, clock());
          if (!completeLeg(parsed, grid, day)) {
            await first(join(legs, digest(fresh) + ".json"), fresh);
            // Use an earlier completed day in the same delivered range when the top day has a gap.
            pair.push({ ...parsed, file: join(legs, digest(fresh) + ".json") });
            continue;
          }
          delivery = await first(file, fresh);
        }
        const query = new URL(delivery.source);
        if (
          delivery.source !== etfHourSource(fund, from, day, grid, basis, hours) ||
          query.searchParams.get("start") !== from
        )
          throw Error("Stored request changed");
        pair.push(loadLeg(file, delivery, fund, grid, basis, clock()));
      }
      return pair as [Loaded, Loaded];
    }
    for (const { fund, request } of priorityOrder(plans, cutoff)) {
      if (!request) continue;
      const { from, through } = request;
      try {
        const controls = async (basis: MarketHistoryAdjustment) => {
          const pair = await pairFor(fund, basis, through);
          if (pair && request.hours) {
            for (const day of dates) {
              if (day < from || day >= through || verified.get(fund)!.has(day) || blocked.get(fund)!.has(day)) continue;
              if (!await pairFor(fund, basis, day)) return fetchBasis(fund, basis, request);
            }
          }
          return pair ?? fetchBasis(fund, basis, request);
        };
        const raw = await controls("raw"), splits = await controls("splits");
        for (const day of dates) {
          if (day < from || day > through || verified.get(fund)!.has(day) || blocked.get(fund)!.has(day)) continue;
          const first = await pairFor(fund, "raw", day) ?? raw;
          const second = await pairFor(fund, "splits", day) ?? splits;
          if (!await seal(fund, day, first, second))
            failures[fund] ??= "Incomplete or inconsistent hourly range on " + day;
        }
      } catch (error) {
        const message = describe(error);
        failures[fund] = through + " " + (slot.aborted && !message.startsWith("Source HTTP ")
          ? "Hourly collection window ended" : message);
      }
    }
    const evidence = await loadMarketHistoryRanges(root, clock());
    for (const fund of RANGE_FUNDS) {
      const latest = evidence?.rows.find(row => row.fund === fund)?.session;
      diagnostics[fund] = latest
        ? (added.get(fund)!.has(latest) ? "verified " : "retained ") + latest
        : failures[fund] ?? (account ? "awaiting complete native range" : "no fresh cached range");
      if (pending[fund]) pending[fund] = pending[fund].filter(day => !verified.get(fund)!.has(day));
    }
    return {
      mode: opts.live ? (account ? "free-account" : "no-free-account") : "cached-only",
      rows: evidence?.rows.map(({ fund, session }) => ({ fund, session })) ?? [],
      funds: diagnostics,
      failures,
      verifiedSessions: Object.fromEntries(RANGE_FUNDS.map(fund => [fund, [...added.get(fund)!].sort()])),
      pending,
    };
  } catch (error) {
    failure = { error };
    throw error;
  } finally {
    await finishPublicationLock(lock, failure);
  }
}
