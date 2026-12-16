import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { digest } from "./history.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { readVerifiedPrivateRegularDaily } from "./free-regular-daily.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { completedListingWindow } from "./listing-comparison.ts";
import { loadListingCloses } from "./market-history-auctions.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { verifiedShortCrossCounts } from "./short-cross-volumes.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { ctaReferenceUrl, type CtaReference } from "./cta-reference.ts";

const short = "2026-11-27";
const origin = "https://trading-commodity.com";
const now = () => new Date().toISOString();
type Daily = { session: string; open: number; close: number };
type Source = {
  symbol: RangeFund; source: string; sha256: string; retrieved: string; started: string; modified: string;
  bars: Array<{ session: string; open: string; close: string }>
};
type Closing = NonNullable<Awaited<ReturnType<typeof loadListingCloses>>>;
type Volume = Parameters<typeof verifiedShortCrossCounts>[0];

function sessions(through: string) {
  const from = new Date(Date.parse(through) - 35 * 86_400_000).toISOString().slice(0, 10);
  const days = exchangeSessions(from, through).slice(-15);
  if (days.length !== 15 || days.at(-1) !== through) throw Error("Unreviewed ETF comparison dates");
  return days;
}

export class OfflinePriceReplayTimeout extends Error {}

async function capture(root: string, days: string[], online: boolean) {
  // Standard output carries the price pairs only in this private subprocess.
  // Do not forward a child error, stderr or an unvalidated object into a preparation receipt.
  return new Promise<Source[]>((resolve, reject) => {
    const args = ["-B", "scripts/trading_commodity_source.py", "--private-pipe"];
    if (online) args.push("--collect");
    const child = execFile("python3", args, {
      // A local replay can wait for CPU on the shared publishing host. The
      // provider deadline and the 15 exact exchange dates remain unchanged.
      cwd: root, timeout: online ? 158000 : 120000, maxBuffer: 64000,
      encoding: "utf8", env: { PATH: process.env.PATH, LANG: "en_US.UTF-8", NODE_ENV: "production" }
    }, (error, stdout, stderr) => {
      if (error) {
        if (!online && error.killed && error.signal === "SIGTERM") {
          reject(new OfflinePriceReplayTimeout("Offline ETF file check timed out"));
          return;
        }
        const detail = ["HTTPError", "FileNotFoundError", "TimeoutError", "ValueError", "URLError"].includes(stderr.trim())
          ? stderr.trim() : "unavailable";
        reject(Error("ETF download table check " + detail));
        return;
      }
      try { resolve(JSON.parse(stdout)); } catch { reject(Error("Unreadable daily comparison")); }
    });
    child.stdin?.on("error", () => reject(Error("Daily comparison could not read the calendar")));
    child.stdin?.end(JSON.stringify(days));
  });
}

/** Explicit historical replay uses retained private pages only. */
export async function retainedTradingCommodity(root: string, through: string, cutoff = now()) {
  return verifiedPages(await capture(root, sessions(through), false), through, cutoff);
}

/** Keep a dated table even if the regular-hours provider is late. The Python
 * reader owns the one-visit limit, terms checks and immutable first response. */
export async function currentTradingCommodity(root: string, online = false, asOf = now()) {
  const through = priorRegularDay(asOf);
  if (asOf > now() || (online && priorRegularDay(now()) !== through))
    throw Error("A live ETF download requires the current prior session");
  const sources = await capture(root, sessions(through), online);
  const checkedAt = online ? now() : asOf;
  if (priorRegularDay(checkedAt) !== through) throw Error("ETF collection crossed a New York session");
  return { through, checkedAt, pages: verifiedPages(sources, through, checkedAt) };
}

function verifiedPages(papers: Source[], through: string, cutoff: string) {
  if (!Array.isArray(papers) || papers.length !== RANGE_FUNDS.length) throw Error("Missing download pages");
  return RANGE_FUNDS.map((fund, i) => ({ fund, bars: tradingCommodityBars(papers[i], fund, through, cutoff), sha256: papers[i].sha256 }));
}

function validClock(value: string) {
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?\+00:00$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value.replace(/(?:\.(\d{3}))?\+00:00$/, (_, ms) => '.' + (ms ?? '000') + 'Z');
}

function price(value: string) {
  if (typeof value !== "string" || !/^(?:[1-9]\d{0,5}|0)\.\d\d$/.test(value) || !(Number(value) > 0))
    throw Error("Invalid private bar");
  return Number(value);
}

export function tradingCommodityBars(receipt: Source, symbol: RangeFund, through: string, cutoff: string) {
  const days = sessions(through);
  if (!receipt || receipt.symbol !== symbol || receipt.source !== origin + "/download/" + symbol.toLowerCase() + "/" ||
    !/^[a-f0-9]{64}$/.test(receipt.sha256) || !Array.isArray(receipt.bars) || receipt.bars.length !== days.length ||
    ![receipt.started, receipt.retrieved, receipt.modified].every(validClock) ||
    !Number.isFinite(Date.parse(cutoff)) || Date.parse(receipt.modified) <= Date.parse(exchangeSession(through)!.closeAt) ||
    Date.parse(receipt.started) < Date.parse(receipt.modified) ||
    Date.parse(receipt.retrieved) < Date.parse(receipt.started) ||
    Date.parse(receipt.retrieved) - Date.parse(receipt.started) > 45000 || Date.parse(receipt.retrieved) > Date.parse(cutoff))
    throw Error("Unverified history, clock or source for " + symbol);
  return days.map((session, i) => {
    const bar = receipt.bars[i];
    if (bar?.session !== session) throw Error("Nonconsecutive ETF history");
    return { session, open: price(bar.open), close: price(bar.close) };
  });
}

export function compareTradingCommodity(sample: Daily[], regular: Daily[], listing?: Closing) {
  if (sample.length !== 15 || sample.map(r => r.session).join() !== sessions(sample[14].session).join())
    throw Error("Expected the last 15 sessions");
  const rows = sample.map(row => {
    const matches = regular.filter(d => d.session === row.session);
    const ref = matches[0];
    if (matches.length !== 1 || ![row.open, row.close, ref.open, ref.close].every(n => Number.isFinite(n) && n > 0))
      throw Error("Missing or duplicate regular session");
    const opening = Math.abs(row.open / ref.open - 1) * 10000;
    const closing = Math.abs(row.close / ref.close - 1) * 10000;
    const sign = Math.sign(row.close - row.open) === Math.sign(ref.close - ref.open);
    const fills = listing?.rows.filter(r => r.session === row.session) ?? [];
    if (listing && (row.session <= listing.through && row.session >= listing.from ? fills.length !== 1 : fills.length !== 0))
      throw Error("Inconsistent listing calendar");
    return {
      day: row.session, opening, closing, sign, exactOpen: ref.open === row.open, exactClose: ref.close === row.close,
      listingClose: fills.length ? fills[0].price === row.close : null
    };
  });
  const errors = rows.filter(r => r.opening > 3 + 1e-10 || r.closing > 15 + 1e-10 || !r.sign);
  return {
    opensEqual: rows.filter(r => r.exactOpen).length, closesEqual: rows.filter(r => r.exactClose).length,
    sameDirection: rows.filter(r => r.sign).length, regularWithinLimits: rows.length - errors.length,
    exceptions: errors.map(r => ({ day: r.day, open: r.opening > 3 + 1e-10, close: r.closing > 15 + 1e-10, direction: !r.sign })),
    listingChecked: rows.filter(r => r.listingClose !== null).length,
    listingMatches: rows.filter(r => r.listingClose).length,
    listingDifferences: rows.filter(r => r.listingClose === false).map(r => r.day),
  };
}

export async function arcaCloses(root: string) {
  const bytes = await readFile(join(root, ".consensus/private-firstrate/cta-" + short + ".json"));
  if (createHash("sha256").update(bytes).digest("hex") !== "8bcdc0cb36309d4a7c9aa2c9bd30e6009e3f74439b1a4d538e04546df764c8c9")
    throw Error("The verified CTA file has changed");
  const saved: CtaReference = JSON.parse(bytes.toString("utf8"));
  if (saved.source !== ctaReferenceUrl(short) || saved.basis !== "as-traded-primary-listing-participant-eod-summary" ||
    saved.rows.map(r => r.symbol).join() !== "SPY,IWM,DIA" ||
    saved.rows.some(r => r.session !== short || r.closeAt !== exchangeSession(short)!.closeAt))
    throw Error("Unexpected CTA participant summary");
  return saved.rows;
}

type Arca = Awaited<ReturnType<typeof import("./trading-commodity-cta.ts").compareArcaHistory>>;
export function verifiedArcaTotals(receipt: { fields: Arca; sha256: string }, through: string, pages: string[]) {
  const { fields: r, sha256 } = receipt;
  const days = sessions(through);
  if (!r || sha256 !== digest(r) || !/^[a-f0-9]{64}$/.test(r.sources) || r.scope !== "private_arca_participant_summary" ||
    r.through !== through || r.pages !== digest(pages) || pages.length !== 5 || r.settlements !== 0 ||
    r.sessions !== days.length || r.byFund.map(x => x.fund).join() !== "SPY,IWM,DIA")
    throw Error("Different CTA comparison or web tables");
  return r.byFund.map(x => {
    const diff = x.differences;
    if (![x.opensEqual, x.opensWithinLimits, x.closesEqual, x.sameDirection].every(n => Number.isSafeInteger(n) && n >= 0 && n <= days.length) ||
      x.sessions !== days.length || x.opensEqual > x.opensWithinLimits || !Array.isArray(diff) ||
      new Set(diff.map(item => item.day)).size !== diff.length || diff.some(row => !days.includes(row.day) ||
        ![row.open, row.close, row.within, row.sign].every(flag => typeof flag === "boolean") ||
        (row.within && row.close && row.sign) || (row.open && !row.within)) ||
      days.length - diff.filter(d => !d.within).length !== x.opensWithinLimits ||
      days.length - diff.filter(d => !d.close).length !== x.closesEqual ||
      days.length - diff.filter(d => !d.sign).length !== x.sameDirection)
      throw Error("Inconsistent Arca summary");
    return {
      fund: x.fund, opensEqual: x.opensEqual, opensWithinLimits: x.opensWithinLimits, opensMissed: diff.filter(d => !d.within).map(d => d.day),
      listingChecked: days.length, listingMatches: x.closesEqual, listingDifferences: diff.filter(d => !d.close).map(d => d.day)
    };
  });
}

/** Research receipt only. No route to public price files, model weights, labels or a vote. */
export async function checkTradingCommodity(root: string, online = false, dayCutoff = now()) {
  const through = priorRegularDay(dayCutoff);
  const dates = sessions(through);
  if (online && priorRegularDay(now()) !== through) throw Error("Not the current prior trading date");
  const papers = await capture(root, dates, online);
  const daily = await readVerifiedPrivateRegularDaily(root, dayCutoff);
  const checkedAt = online ? now() : dayCutoff;
  if (!Array.isArray(papers) || papers.length !== RANGE_FUNDS.length || daily.length !== RANGE_FUNDS.length ||
    priorRegularDay(checkedAt) !== through) throw Error("Missing fund or New York date changed");
  const window = completedListingWindow(through);
  const special = dates.includes(short);
  const stats = special ? await readResearchReceipt<Volume>(join(root, ".consensus/private-nasdaq-crosses/volumes-" + short + ".json")) : null;
  const cta = special ? await arcaCloses(root) : [];
  const retained = await readResearchReceipt<{ fields: Arca; sha256: string }>(join(root, ".consensus/private-trading-commodity/cta", through + ".json"));
  const summaries = retained ? verifiedArcaTotals(retained, through, papers.map(p => p.sha256)) : [];
  const byFund = [];
  for (const [i, fund] of RANGE_FUNDS.entries()) {
    if (daily[i].fund !== fund) throw Error("Different funds in price controls");
    const bars = tradingCommodityBars(papers[i], fund, through, checkedAt);
    const nasdaq = fund === "QQQ" || fund === "TLT";
    const listing = nasdaq ? await loadListingCloses(root, fund, window.from, window.through, { live: false, asOf: checkedAt }) : null;
    const regular = compareTradingCommodity(bars, daily[i].bars, listing ?? undefined);
    const halfDay = bars.find(b => b.session === short);
    const tapeB = cta.find(b => b.symbol === fund);
    const execution = listing?.rows.find(b => b.session === short);
    const shortVolumeVerified = stats && listing && execution ? verifiedShortCrossCounts(stats, listing, short, checkedAt).closingVolumeMatches : null;
    byFund.push({
      fund, ...regular, arca: summaries.find(r => r.fund === fund) ?? null,
      shortenedCloseEqual: halfDay && (execution || tapeB) ? halfDay.close === (execution?.price ?? tapeB?.close) : null,
      shortVolumeVerified, sourceSha256: papers[i].sha256, referenceSha256: daily[i].receiptSha256
    });
  }
  const body = {
    source: origin, scope: "private_source_check", through, from: dates[0], sessions: dates.length,
    listedThrough: window.through, byFund, settlements: 0, trained: false
  };
  return { ...body, checkedAt, identity: digest(body) };
}
