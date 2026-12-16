import { publicDate } from "../public-normalization.ts";
import { ECB_FIXES, FX_CURRENCIES } from "./ecb-fixes.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import { fxInputSet, validateCurrencyEffect } from "./tlt-currency.ts";
import { INSTRUMENTS, type Metric, type Signal, type Snapshot } from "./types.ts";

export type BondFamily = "analysts" | "liquidity" | "fx";
export const bondFxAnchor = "daily-tlt-unhedged-ecb-effect";
type Input = {
  sourceDate: string;
  observedThrough: string;
  anchor: string;
  inputs: string[];
  candidate: -1 | 0 | 1;
};
const dealer = "treasury-dealer-supply-expectations";
const buyback = "treasury-20-30-year-buybacks";
const dealerUrl = "https://home.treasury.gov/policy-issues/financing-the-government/quarterly-refunding/quarterly-refunding-archives/primary-dealer-auction-size-survey";
const buybackUrl = "https://www.treasurydirect.gov/research-center/history-of-marketable-securities/buybacks/";
const day = 86_400_000;
const sign = (n: number): -1 | 0 | 1 => n > 0 ? 1 : n < 0 ? -1 : 0;
const full = (c: ReturnType<typeof exchangeSession>) =>
  !!c && Date.parse(c.closeAt) - Date.parse(c.openAt) === 390 * 60_000;
const field = (m: Metric, label: string, unit: string, date: string) =>
  m.label === label && m.unit === unit && m.date === date && Number.isFinite(m.value);

function eligible(s: Signal, cutoff: string, open: string) {
  const p = s.source;
  return s.status === "available" && s.failureKind === undefined && s.scores.daily === null &&
    s.scores.weekly === null && s.scores.monthly === null && s.instruments.includes("TLT") &&
    p.releasedAt === null && p.approvedAt === undefined && p.vintageAt === undefined &&
    typeof p.sha256 === "string" && /^[a-f0-9]{64}$/.test(p.sha256) && !/^0+$/.test(p.sha256) &&
    rangeInstant(p.retrievedAt) && p.retrievedAt <= cutoff && !!p.observedAt &&
    Date.parse(p.observedAt) <= Date.parse(p.retrievedAt) &&
    Date.parse(open) - 1 - Date.parse(p.observedAt) <= s.staleAfterDays * day;
}

const categories = ["20-year new issue", "20-year reopening", "30-year new issue", "30-year reopening"];
function supply(fields: Metric[], date: string, target: number) {
  const [firms, year, ...means] = fields;
  if (!field(firms, "Responding primary dealers", "firms", date) || !Number.isInteger(firms.value) ||
      firms.value < 10 || firms.value > 60 || !field(year, "Target fiscal year", "FY", date) ||
      year.value !== target || means.some((m,i) =>
        !field(m, categories[i] + " · FY" + target, "USD bn", date) || m.value < 1 || m.value > 100 ||
        Math.round(10*m.value)/10 !== m.value) ||
      means[1].value >= means[0].value || means[3].value >= means[2].value) return null;
  return means.reduce((sum,m) => sum + Math.round(10*m.value), 0);
}

function surveyInput(s: Signal, priorOpen: string, target: string): Input | null {
  const p = s.source, date = p.observedAt, first = s.dealerFirstSeenAt;
  // Treasury gives the survey month, not a publication time. The immutable
  // first sighting of its PDF determines the opening. A fresh index cannot.
  if (!date || !/^20\d\d-(04-30|10-31)$/.test(date) || !rangeInstant(first) ||
      first.slice(0,10) <= date || first <= priorOpen || first > p.retrievedAt ||
      p.name !== "US Treasury · Primary Dealer Auction Size Survey" || p.frequency !== "twice yearly" ||
      p.attribution !== "The Daily Consensus calculations from the US Treasury Office of Debt Management survey." ||
      p.usage !== "Treasury aggregate expectations only. Exact publication times are unknown. Observations enter on verified retrieval." ||
      s.staleAfterDays !== 213 || s.unit !== "USD bn" || s.metrics.length !== 12) return null;
  const year = Number(date.slice(0,4)), fall = date.endsWith("-10-31");
  const priorDate = fall ? year + "-04-30" : (year-1) + "-10-31";
  const fiscalYear = year + (fall ? 1 : 0);
  if (target >= fiscalYear + "-09-30") return null;
  const before = supply(s.metrics.slice(0,6), priorDate, fiscalYear);
  const after = supply(s.metrics.slice(6), date, fiscalYear);
  if (before === null || after === null || s.series[0].value !== (after - before)/40) return null;
  return { sourceDate: date, observedThrough: p.retrievedAt, anchor: s.id, inputs: [s.id],
    candidate: sign(before - after) };
}

const dollars = (n: number) => Number.isSafeInteger(n) && n > 0 && n < 1e14 && n % 1_000_000 === 0;
const rounded = (n: number) => Number(n.toFixed(2));
function acceptance(fields: Metric[]) {
  const [offered, accepted, cap, eligible, count, share, settled] = fields;
  const date = offered.date;
  if (!exchangeSession(date) || !exchangeSession(settled.date) || date >= settled.date ||
      Date.parse(settled.date) - Date.parse(date) > 7*day ||
      !field(offered, "Offered par", "USD", date) || !field(accepted, "Accepted par", "USD", date) ||
      !field(cap, "Operation cap", "USD", date) || ![offered,accepted,cap].every(m => dollars(m.value)) ||
      accepted.value > Math.min(cap.value, offered.value) ||
      !field(eligible, "Eligible securities", "issues", date) || !Number.isInteger(eligible.value) ||
      !field(count, "Accepted securities", "issues", date) || !Number.isInteger(count.value) ||
      count.value < 1 || count.value > eligible.value || eligible.value > 100 ||
      !field(settled, "Settled par", "USD", settled.date) || settled.value !== accepted.value) return null;
  const value = 100 * accepted.value / offered.value;
  return field(share, "Share accepted", "%", date) && share.value === rounded(value) ? value : null;
}

function buybackInput(s: Signal, prior: string, target: string): Input | null {
  const m = s.metrics, p = s.source;
  // The result follows the 14:00 ET operation close. Require the very next
  // opening and its settlement date. A new query for an old pair never counts.
  if (s.dealerFirstSeenAt !== undefined || p.name !== "US Treasury · Buyback operations" ||
      p.frequency !== "per operation" || p.observedAt !== prior || newYorkDate(p.retrievedAt) !== target ||
      p.attribution !== "The Daily Consensus calculations from US Treasury Fiscal Data, final announcements and buyback results." ||
      p.usage !== "Public Treasury statistics. The announcement clock precedes results. Collection and settlement dates are checked independently." ||
      s.staleAfterDays !== 60 || s.unit !== "pp" || m.length !== 14 ||
      m[7].date !== prior || m[13].date !== target || m[6].date > prior ||
      Date.parse(prior) - Date.parse(m[0].date) > 120*day || m[2].value !== m[9].value) return null;
  const before = acceptance(m.slice(0,7)), after = acceptance(m.slice(7));
  if (before === null || after === null) return null;
  const difference = rounded(after - before);
  if (s.series[0].value !== difference) return null;
  return { sourceDate: prior, observedThrough: p.retrievedAt, anchor: s.id, inputs: [s.id],
    candidate: sign(difference) };
}

const labels = ["One-session close change", "Five-session close change",
  "Twenty-session close change", "Twenty-session daily volatility"];
function closingReturn(s: Signal, prior: string, close: string) {
  const p = s.source;
  return s.family === "technicals" && s.instruments.length === 1 && s.directionalInstruments?.length === 0 &&
    s.staleAfterDays === 5 && s.unit === "%" && s.series.length === 1 && s.series[0].date === prior &&
    p.name === "Market History and iShares" && p.url === "https://getmarkethistory.com/docs/auction-close/" &&
    p.attribution === "Nasdaq closing trades via Market History and iShares TLT distributions. Calculations by The Daily Consensus." &&
    p.usage === "Derived statistics only. The underlying trades and regular bars stay private." &&
    p.frequency === "completed Nasdaq closing auctions" && rangeInstant(p.observedAt) && p.observedAt >= close &&
    Date.parse(p.observedAt) - Date.parse(close) < 15*60_000 && [2,4].includes(s.metrics.length) &&
    s.metrics.every((m,i) => field(m, labels[i], "%", prior) && m.value > -100 &&
      Number(m.value.toFixed(1)) === m.value && (i !== 3 || m.value >= 0)) && s.series[0].value === s.metrics[0].value;
}

function referenceRate(s: Signal, currency: string, dates: string[]) {
  const p = s.source, a = s.series.at(-2), b = s.series.at(-1);
  return !!a && !!b && s.instruments.length === INSTRUMENTS.length &&
    INSTRUMENTS.every((id,i) => s.instruments[i] === id) && s.directionalInstruments === undefined &&
    p.url === ECB_FIXES && p.name === "European Central Bank" && p.frequency === "daily" &&
    p.attribution === "Source: ECB. USD cross rates and percentage changes calculated by The Daily Consensus." &&
    p.usage === "Official public observations; modifications attributed to The Daily Consensus" &&
    s.staleAfterDays === 7 && s.series.length === dates.length && s.series.every((row,i) =>
      row.date === dates[i] && Number.isFinite(row.value) && row.value > 0) &&
    s.metrics.length === 2 && field(s.metrics[0], "1 " + currency + " in USD", "USD", b.date) &&
    s.metrics[0].value === b.value && field(s.metrics[1], "Daily change", "%", b.date) &&
    s.metrics[1].value === (b.value/a.value - 1)*100;
}

function fxInput(snapshot: Snapshot, prior: string, close: string, open: string): Input | null {
  const effect = snapshot.tltCurrencyEffect;
  if (!effect || effect.through !== prior || snapshot.signals.some(s =>
    s.id === "market-history-tlt-closes" || s.id === bondFxAnchor)) return null;
  const rows = fxInputSet(snapshot.signals), [auction, ...rates] = rows;
  if (!rows.every(s => eligible(s, snapshot.cutoff, open) && s.dealerFirstSeenAt === undefined) ||
      !closingReturn(auction, prior, close) || effect.archiveHash === effect.auctionHash) return null;
  const dates = rates[0].series.map(r => r.date);
  if (dates.length < 2 || dates.length > 90 || dates.some((d,i) =>
      publicDate(d) !== d || (i > 0 && d <= dates[i-1])) ||
      !rates.every((s,i) => referenceRate(s, FX_CURRENCIES[i], dates))) return null;
  // Recompute the same seven unhedged conversions, both full session dates,
  // Frankfurt availability, source hashes, counts and three-decimal median.
  validateCurrencyEffect(snapshot);
  // A retained ECB copy can predate or postdate the matching public XML.
  // Both clocks must clear this cutoff. The last required proof sets availability.
  const clocks = [effect.verifiedAt, ...rows.map(s => s.source.retrievedAt)];
  return { sourceDate: prior, observedThrough: clocks.sort().at(-1)!,
    anchor: bondFxAnchor, inputs: rows.map(s => s.id), candidate: sign(effect.medianPoints) };
}

/** A TLT-only research input, using the original pre-open edition. */
export function dailyBondInput(
  family: BondFamily, snapshot: Snapshot, priorSession: string, targetOpenAt: string,
): Input | null {
  try {
    const { signals, cutoff, issuedAt } = snapshot;
    if (snapshot.schemaVersion !== 1 || snapshot.origin !== "prospective" ||
        ![cutoff,issuedAt,targetOpenAt].every(rangeInstant) || cutoff > issuedAt || issuedAt >= targetOpenAt ||
        new Set(signals.map(s => s.id)).size !== signals.length) return null;
    const prior = exchangeSession(priorSession), target = exchangeSession(newYorkDate(targetOpenAt));
    if (!prior || !target || !full(prior) || !full(target) || prior.closeAt > cutoff ||
        target.openAt !== targetOpenAt || Date.parse(target.session) - Date.parse(priorSession) > 10*day ||
        exchangeSessions(priorSession, target.session).length !== 2) return null;
    if (family === "fx") return fxInput(snapshot, priorSession, prior.closeAt, targetOpenAt);
    if (family !== "analysts" && family !== "liquidity") return null;
    const [id,url] = family === "analysts" ? [dealer,dealerUrl] : [buyback,buybackUrl];
    const matched = signals.filter(s => s.id === id || s.source.url === url);
    const [s] = matched;
    if (matched.length !== 1 || s.id !== id || s.source.url !== url || s.family !== family ||
        !eligible(s, cutoff, targetOpenAt) || s.instruments.length !== 1 || s.directionalInstruments?.length !== 0 ||
        s.series.length !== 1 || s.series[0].date !== s.source.observedAt ||
        newYorkDate(s.source.retrievedAt) !== newYorkDate(cutoff)) return null;
    return family === "analysts" ? surveyInput(s, prior.openAt, target.session) :
      buybackInput(s, priorSession, target.session);
  } catch {
    // Malformed sources and uncovered exchange dates supply no observation.
    return null;
  }
}
