import { publicDate } from "../public-normalization.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { isMeetingTitle } from "./fomc-meeting.ts";
import { NYFED_STOCK_OUTLOOK_ID, validateNyFedStockOutlook } from "./nyfed-stock-outlook.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { eventUpcoming, newYorkDate, newYorkTimestamp } from "./time.ts";
import { INSTRUMENTS, type Instrument, type Metric, type Point, type Signal, type Snapshot } from "./types.ts";

type Input = {
  sourceDate: string;
  observedThrough: string;
  anchor: string;
  inputs: string[];
  candidate: -1 | 0 | 1;
};
const day = 86_400_000;
const fed = "pmp-fed-decision";
const calendar = "fomc-calendar";
const treasury = "treasury-retail-bond-allotments";
const calendarUrl = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
const full = (c: ReturnType<typeof exchangeSession>) =>
  !!c && Date.parse(c.closeAt) - Date.parse(c.openAt) === 390 * 60_000;
const adjacent = (a: string, b: string) =>
  a < b && Date.parse(b) - Date.parse(a) <= 10 * day && exchangeSessions(a, b).length === 2;
const metric = (m: Metric, label: string, unit: string, date: string, value: number) =>
  m.label === label && m.unit === unit && m.date === date && m.value === value;

function input(sourceDate: string, signed: number, ...rows: Signal[]): Input {
  return {
    sourceDate, observedThrough: rows.map(s => s.source.retrievedAt).sort().at(-1)!,
    anchor: rows[0].id, inputs: rows.map(s => s.id),
    candidate: signed > 0 ? 1 : signed < 0 ? -1 : 0,
  };
}

// Only the original, attributed, nonvoting context can enter a prospective comparison.
function eligible(s: Signal, family: "retail" | "events", scope: Instrument, cutoff: string, open: string) {
  const p = s.source;
  return s.family === family && s.instruments.includes(scope) && s.status === "available" &&
    s.failureKind === undefined && s.scores.daily === null && s.scores.weekly === null &&
    s.scores.monthly === null && p.approvedAt === undefined && p.vintageAt === undefined &&
    typeof p.sha256 === "string" && /^[0-9a-f]{64}$/.test(p.sha256) &&
    rangeInstant(p.retrievedAt) && p.retrievedAt <= cutoff && !!p.observedAt &&
    Date.parse(p.observedAt) <= Date.parse(p.retrievedAt) &&
    Date.parse(open) - 1 - Date.parse(p.observedAt) <= s.staleAfterDays * day;
}

function eventInput(snapshot: Snapshot, s: Signal, official: Signal, prior: string, target: string) {
  const p = s.eventOdds, source = s.source, schedule = official.source;
  if (p?.method !== "pmp-fed-decision-v2" ||
      Object.keys(p).sort().join() !== "cut,hike,kalshi,meeting,method,previous,previousDay,priorCut,priorHike" ||
      ![p.kalshi,p.previous,p.cut,p.priorCut,p.hike,p.priorHike].every(v => Number.isFinite(v) && v >= 0 && v <= 1) ||
      !full(exchangeSession(p.previousDay)) || !adjacent(p.previousDay, prior) ||
      source.observedAt !== prior || newYorkDate(source.retrievedAt) <= prior ||
      source.name !== "PredictionMarketsPicks" || source.frequency !== "Daily close" ||
      source.url !== "https://predictionmarketspicks.com/tools/fed-rate-tracker/divergence" ||
      source.usage !== "CC BY 4.0 · https://creativecommons.org/licenses/by/4.0/ · Selected probabilities converted to percentages by The Daily Consensus." ||
      source.attribution !== "PredictionMarketsPicks · Kalshi daily Fed decision probabilities. Meeting date from the Federal Reserve." ||
      schedule.url !== calendarUrl || schedule.name !== "Federal Reserve" || schedule.attribution !== schedule.name ||
      schedule.usage !== "Selected public schedule facts with attribution and direct source link." ||
      schedule.frequency !== "scheduled events" || schedule.observedAt !== schedule.retrievedAt ||
      schedule.sha256 === source.sha256 || official.staleAfterDays !== 3 || official.unit !== "events" ||
      [s, official].some(r => r.instruments.length !== INSTRUMENTS.length ||
        !INSTRUMENTS.every((id,i) => r.instruments[i] === id) || r.directionalInstruments !== undefined ||
        r.source.releasedAt !== null || r.series.length) ||
      snapshot.signals.some(r => r.id === "prediction-markets" ||
        (r.id !== fed && (r.source.url === source.url || r.eventOdds?.method.startsWith("pmp-fed-decision-"))))) return null;

  const decisions = snapshot.catalysts.filter(c => c.id.startsWith("fomc-") || c.url === calendarUrl)
    .sort((a,b) => a.at.localeCompare(b.at));
  if (!decisions.length || decisions[0].at !== p.meeting || p.meeting <= target ||
      decisions.some((c,i) => c.id !== "fomc-" + c.at || c.url !== calendarUrl || c.kind !== "scheduled" ||
        !isMeetingTitle(c.title) || c.source !== "Federal Reserve" || c.importance !== "major" || publicDate(c.at) !== c.at ||
        !eventUpcoming(c.at, schedule.retrievedAt) || (i > 0 && c.at === decisions[i-1].at)) ||
      official.metrics.length !== 1 ||
      !metric(official.metrics[0], "Upcoming events · 70 days", "events", schedule.retrievedAt, decisions.length))
    return null;

  // The decision is strictly after the target, so the first of the provider's
  // deadlines is midnight ET after the target or five days after observation.
  const after = new Date(Date.parse(target) + day).toISOString().slice(0,10);
  const midnight = newYorkTimestamp(after.replaceAll("-", "") + "T000000");
  if (!midnight || s.staleAfterDays !== (Math.min(Date.parse(midnight) - Date.parse(prior), 5*day) - 1) / day)
    return null;

  // Match the provider transform at its published precision. The separate
  // markets are never normalized, and no side may be inferred from HOLD.
  const shift = Number((100 * ((p.cut - p.hike) - (p.priorCut - p.priorHike))).toFixed(4));
  const prices = [p.previous,p.kalshi,p.priorCut,p.cut,p.priorHike,p.hike];
  if (s.unit !== "%" || s.metrics.length !== 7 || !prices.every((v,i) =>
    metric(s.metrics[i], (i%2 ? "Latest" : "Prior") + " close · " + ["hold","25 bp cut","25 bp hike"][Math.floor(i/2)],
      "%", i%2 ? prior : p.previousDay, Number((v*100).toFixed(4)))) ||
    !metric(s.metrics[6], "Change in 25 bp cut minus hike", "pp", prior, shift)) return null;
  return input(prior, shift, s, official);
}

function householdInput(s: Signal, prior: string) {
  validateNyFedStockOutlook(s);
  const previousEnd = new Date(Date.parse(prior.slice(0,7) + "-01") - day).toISOString().slice(0,10);
  if (s.source.name !== "New York Fed · Survey of Consumer Expectations" ||
      s.source.releasedAt !== prior || s.source.observedAt !== previousEnd || s.metrics.length !== 1)
    return null;
  // The publicly issued date is day precision. Private replay checks the
  // independent release clock, both first releases and the explicit change.
  return input(prior, s.metrics[0].value, s);
}

const share = (p: Point) => publicDate(p.date) === p.date && [1,2,3,4,5].includes(new Date(p.date).getUTCDay()) &&
  Number.isFinite(p.value) && p.value >= 0 && p.value < 10_000 && Math.round(100*p.value)/100 === p.value;
const month = (d: string) => 12*Number(d.slice(0,4)) + Number(d.slice(5,7));
const median = (rows: Point[]) => rows.slice(0,3).map(p => p.value).sort((a,b) => a-b)[1];

function bondInput(s: Signal, prior: string) {
  const p = s.source, bonds = s.series, m = s.metrics;
  const close = newYorkTimestamp(prior.replaceAll("-", "") + "T130000");
  if (!close || p.retrievedAt < close || p.observedAt !== prior || p.releasedAt !== null ||
      p.name !== "U.S. Treasury · Auction results" || p.frequency !== "monthly" ||
      p.url !== "https://www.treasurydirect.gov/auctions/announcements-data-results/" ||
      p.attribution !== "The Daily Consensus calculations from TreasuryDirect nominal 30-year bond and 10-year note awards." ||
      p.usage !== "Public U.S. Treasury auction results. Figures are shares of par awarded." ||
      s.instruments.length !== 1 || s.directionalInstruments?.length !== 0 || s.unit !== "bp" ||
      s.staleAfterDays !== 42 || bonds.length !== 4 || m.length !== 7 || bonds[3].date !== prior) return null;
  const notes = [...m.slice(4),m[2]];
  if (![...bonds,...notes].every(share) || bonds.some((b,i) => month(prior) - month(b.date) !== (3-i)*3 ||
      month(notes[i].date) !== month(b.date) || notes[i].date >= b.date ||
      Date.parse(b.date) - Date.parse(notes[i].date) > 7*day) ||
      !metric(m[0], "30-year retail share", "bp", prior, bonds[3].value) ||
      !metric(m[1], "30-year median at the same issue stage", "bp", bonds[2].date, median(bonds)) ||
      m[2].label !== "10-year retail share" || m[2].unit !== "bp" ||
      !metric(m[3], "10-year median at the same issue stage", "bp", notes[2].date, median(notes)) ||
      m.slice(4).some((r,i) => r.label !== "10-year reference " + (i+1) || r.unit !== "bp")) return null;
  // Work in hundredths of a basis point so an equal change stays exactly flat.
  const [long, longBase, control, controlBase] = m.slice(0,4).map(r => Math.round(100*r.value));
  return input(prior, (long - longBase) - (control - controlBase), s);
}

/** Prospective daily inputs only. No earlier release rolls into a second opening. */
export function crowdDailyInput(
  family: "events" | "retail", snapshot: Snapshot, scope: Instrument, priorSession: string, targetOpenAt: string,
): Input | null {
  try {
    const { cutoff, issuedAt, signals } = snapshot;
    if (snapshot.origin !== "prospective" || !INSTRUMENTS.includes(scope) ||
        ![cutoff, issuedAt, targetOpenAt].every(rangeInstant) || cutoff > issuedAt || issuedAt >= targetOpenAt)
      return null;
    const prior = exchangeSession(priorSession), target = exchangeSession(newYorkDate(targetOpenAt));
    if (!prior || !target || !full(prior) || !full(target) || prior.closeAt > cutoff ||
        target.openAt !== targetOpenAt || !adjacent(priorSession, target.session)) return null;
    const rows = new Map(signals.map(s => [s.id,s]));
    if (rows.size !== signals.length) return null;
    const read = (id: string) => {
      const s = rows.get(id);
      return s && eligible(s, family, scope, cutoff, targetOpenAt) ? s : null;
    };
    if (family === "events") {
      const s = read(fed), official = read(calendar);
      return s && official ? eventInput(snapshot, s, official, priorSession, target.session) : null;
    }
    if (family !== "retail") return null;
    const s = read(scope === "TLT" ? treasury : NYFED_STOCK_OUTLOOK_ID);
    if (!s || s.source.retrievedAt <= prior.openAt) return null;
    return scope === "TLT" ? bondInput(s, priorSession) : householdInput(s, priorSession);
  } catch {
    // Invalid calendar dates or malformed public evidence cannot produce even a neutral candidate.
    return null;
  }
}
