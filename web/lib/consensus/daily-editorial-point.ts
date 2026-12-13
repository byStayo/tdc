import { publicDate } from "../public-normalization.ts";
import { allFunds, equities, type RuleFund } from "./daily-rule-protocol.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { isPriorExchangeSession } from "./option-activity-clock.ts";
import { newYorkDate } from "./time.ts";
import type { Instrument, Metric, Signal, Snapshot } from "./types.ts";

export type EditorialFamily = "news" | "analysts";
type Input = {
  sourceDate: string;
  observedThrough: string;
  anchor: string;
  inputs: string[];
  candidate: -1 | 0 | 1;
};

const day = 86_400_000;
const instant = (value: unknown): value is string => typeof value === "string" &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const sign = (n: number) => n > 0 ? 1 : n < 0 ? -1 : 0;
const whole = (n: number, low: number, high: number) => Number.isSafeInteger(n) && n >= low && n <= high;
const metric = (m: Metric, label: string, unit: string, date: string) =>
  m.label === label && m.unit === unit && m.date === date && Number.isFinite(m.value);
const full = (session: ReturnType<typeof exchangeSession>) =>
  !!session && Date.parse(session.closeAt) - Date.parse(session.openAt) === 390 * 60_000;

function newsPoint(rows: Signal[], scope: Instrument, prior: string): Input | null {
  let balance = 0;
  for (const s of rows) {
    const { source, metrics } = s;
    const [stories, sites, dates, siteDays] = metrics;
    const tone = s.series[0].value;
    if (source.name !== "SentiSense · Financial news" || source.url !== "https://sentisense.ai/docs/api/documents/" ||
        source.frequency !== "five trading dates" || source.observedAt !== prior ||
        !isPriorExchangeSession(prior, source.retrievedAt) || metrics.length !== 4 ||
        !metric(stories, "Included articles", "articles", prior) || !metric(sites, "Publishing sites", "sites", prior) ||
        !metric(dates, "Dates with coverage", "days", prior) ||
        !metric(siteDays, "Site and date combinations", "site-days", prior) ||
        !whole(dates.value, 3, 5) || !whole(stories.value, 6, 199 * dates.value) ||
        !whole(sites.value, 3, Math.min(29, stories.value)) ||
        !whole(siteDays.value, Math.max(sites.value, dates.value), Math.min(stories.value, sites.value * dates.value)) ||
        Math.abs(tone) > 100 || Math.round(tone * 10) / 10 !== tone) return null;
    // The issued tone already weights sites equally. The market uses one sign per equity ETF.
    balance += sign(tone);
  }
  return {
    sourceDate: prior, observedThrough: rows.map(s => s.source.retrievedAt).sort().at(-1)!,
    anchor: scope === "MARKET" ? "daily-news-equity-breadth" : rows[0].id,
    inputs: rows.map(s => s.id), candidate: sign(balance),
  };
}

const median = (values: number[]) => values.sort((a,b) => a-b)[1];
function analystPoint(rows: Signal[], target: string): Input | null {
  const { observedAt, retrievedAt, sha256 } = rows[0].source;
  if (!instant(observedAt) || observedAt > retrievedAt || newYorkDate(observedAt) !== target) return null;
  for (const row of rows) {
    const { source, metrics } = row;
    const [low, high, bottom, top, coverage] = metrics;
    if (source.name !== "SentiSense · Fund holdings" || source.url !== "https://sentisense.ai/docs/api/etfs/" ||
        source.frequency !== "at calculation" || source.observedAt !== observedAt ||
        source.retrievedAt !== retrievedAt || source.sha256 !== sha256 || metrics.length !== 5 ||
        !metric(low, "Lowest possible balance", "points", target) ||
        !metric(high, "Highest possible balance", "points", target) ||
        !metric(bottom, "Peer median lower bound", "points", target) ||
        !metric(top, "Peer median upper bound", "points", target) ||
        !metric(coverage, "Minimum portfolio coverage", "%", coverage.date) ||
        publicDate(coverage.date) !== coverage.date || coverage.date > target ||
        Date.parse(target) - Date.parse(coverage.date) > 14 * day ||
        !whole(coverage.value / 10, 5, 10) || !whole(low.value, -100, high.value) ||
        !whole(high.value, low.value, 100) ||
        !whole(high.value - low.value, Math.max(0, 180 - 2 * coverage.value), 202 - 2 * coverage.value)) return null;
  }
  // All four bounds are sealed together. Rebuild each reported peer interval,
  // including those of peers whose own ratings happen to overlap.
  for (const row of rows) {
    const peers = rows.filter(other => other !== row);
    const bottom = median(peers.map(s => s.metrics[0].value));
    const top = median(peers.map(s => s.metrics[1].value));
    const [low, high] = row.metrics;
    const gap = low.value > top ? low.value - top : high.value < bottom ? high.value - bottom : 0;
    if (row.metrics[2].value !== bottom || row.metrics[3].value !== top || row.series[0].value !== gap) return null;
  }
  const fund = rows[0];
  const candidate = sign(fund.series[0].value);
  if (!candidate) return null; // Touching bands and overlap cannot establish a direction.
  return { sourceDate: target, observedThrough: retrievedAt, anchor: fund.id, inputs: rows.map(s => s.id), candidate };
}

/** Public arithmetic for the exact issue. Enrollment also requires offline original verification. */
export function editorialDailyInput(family: EditorialFamily, snapshot: Snapshot, scope: Instrument,
  priorSession: string, targetOpenAt: string): Input | null {
  try {
    const { issuedAt, cutoff } = snapshot;
    if ((family !== "news" && family !== "analysts") ||
        !instant(issuedAt) || !instant(cutoff) || !instant(targetOpenAt) ||
        cutoff > issuedAt || issuedAt >= targetOpenAt) return null;
    const target = newYorkDate(targetOpenAt);
    const previous = exchangeSession(priorSession), next = exchangeSession(target);
    if (!previous || !next || !full(previous) || !full(next) || next.openAt !== targetOpenAt ||
        previous.closeAt > cutoff || !isPriorExchangeSession(priorSession, targetOpenAt)) return null;

    const news = family === "news";
    // A four-fund peer rank is relative by construction. There is no
    // broad-market rating in this feed, and TLT holds no rated stocks.
    if (!news && (scope === "MARKET" || scope === "TLT")) return null;
    if (scope !== "MARKET" && !allFunds.includes(scope)) return null;
    const funds: readonly RuleFund[] = scope === "MARKET" ? equities :
      news ? [scope] : [scope, ...equities.filter(f => f !== scope)];
    const date = news ? priorSession : target;
    const staleDays = news ? 5 : 4;
    if (Date.parse(targetOpenAt) - 1 - Date.parse(date) > staleDays * day) return null;
    const index = new Map(snapshot.signals.map(s => [s.id, s]));
    if (index.size !== snapshot.signals.length) return null;
    const rows: Signal[] = [];
    for (const fund of funds) {
      const s = index.get((news ? "etf-news-tone-" : "etf-analyst-range-") + fund.toLowerCase());
      if (!s || s.family !== family || s.status !== "available" || s.failureKind !== undefined ||
          s.collectionNote !== undefined || s.instruments.length !== 1 || s.instruments[0] !== fund ||
          s.directionalInstruments?.length !== 0 || s.scores.daily !== null || s.scores.weekly !== null ||
          s.scores.monthly !== null || s.unit !== "points" || s.staleAfterDays !== staleDays ||
          s.series.length !== 1 || s.series[0].date !== date || !Number.isFinite(s.series[0].value)) return null;
      const p = s.source;
      if (typeof p.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(p.sha256) ||
          !instant(p.retrievedAt) || p.retrievedAt > cutoff || p.retrievedAt < previous.closeAt ||
          newYorkDate(p.retrievedAt) !== newYorkDate(cutoff) ||
          p.releasedAt !== null || p.vintageAt !== undefined || p.approvedAt !== undefined) return null;
      rows.push(s);
    }
    return news ? newsPoint(rows, scope, priorSession) : analystPoint(rows, target);
  } catch { return null; }
}
