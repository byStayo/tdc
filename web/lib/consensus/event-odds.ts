import { isMeetingTitle } from "./fomc-meeting.ts";
import { isDeepStrictEqual } from "node:util";
import { publicDate } from "../public-normalization.ts";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";
import { INSTRUMENTS, type Signal, type Snapshot } from "./types.ts";
import type { ReviewedSource } from "./reviewed.ts";

export const CORE_ODDS = "pmp-core-cpi-yoy";
export const FED_ODDS = "pmp-fed-decision";
export const ODDS_IDS = [CORE_ODDS, FED_ODDS] as const;
export type OddsId = typeof ODDS_IDS[number];
export const ODDS_CITATIONS = {
  [CORE_ODDS]: "https://predictionmarketspicks.com/tools/inflation-tracker",
  [FED_ODDS]: "https://predictionmarketspicks.com/tools/fed-rate-tracker/divergence",
};
export const FOMC_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
export const dayMs = 86_400_000;
const publisher = "PredictionMarketsPicks";
const names = { [CORE_ODDS]:"Core inflation odds", [FED_ODDS]:"Fed decision odds" };
const usage = "CC BY 4.0 · https://creativecommons.org/licenses/by/4.0/ · Selected probabilities converted to percentages by The Daily Consensus.";
const utcMonth = new Intl.DateTimeFormat("en-US", { month:"long",year:"numeric",timeZone:"UTC" });
const meetingDate = new Intl.DateTimeFormat("en-US", { month:"long",day:"numeric",year:"numeric",timeZone:"UTC" });
export const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
export const isClock = (s: string) => typeof s === "string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
const price = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
const percent = (p: number) => Number((p * 100).toFixed(4));
const date = (s: string) => typeof s === "string" && publicDate(s) === s && s.length === 10;
const hash = (s: string) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const scores = { daily:null, weekly:null, monthly:null };

export type CoreAnchor = {
  source: ReviewedSource;
  month: string;
  threshold: number;
  nextRelease: string;
};
export type CorePrice = { method:"pmp-core-price-v1"; anchor:CoreAnchor; contract:string; probability:number; volume24h:number };
type Hold = {meeting:string; kalshi:number; previousDay:string; previous:number};
export type QuarterPointPrices = Hold & {
  method:"pmp-fed-decision-v2"; cut:number; hike:number; priorCut:number; priorHike:number;
};
export type FedPrice = (Hold & {method:"pmp-fed-decision-v1"}) | QuarterPointPrices;
// The prices are separate markets. Their sum need not be 100 and the 50+
// contracts are intentionally outside this symmetric comparison.
export const quarterPointShift = (p:QuarterPointPrices) =>
  Number((100*((p.cut-p.hike)-(p.priorCut-p.priorHike))).toFixed(4)) || 0;
export type EventOdds = CorePrice | FedPrice;
type Meta = { observedAt:string; retrievedAt:string; sha256:string };
type Clock = Pick<Snapshot,"cutoff"|"signals"|"catalysts">;

export function lastOddsSession(at: string) {
  // Use a closed US trading day that is also over in UTC. A weekend snapshot
  // or an intraday Fed update must never be used as yesterday's observation.
  const d = newYorkDate(at);
  for (let i=1; i<=10; i++) {
    const day = new Date(Date.parse(d)-dayMs*i).toISOString().slice(0,10);
    if (!hasReviewedCalendar(day)) break;
    if (exchangeSession(day)) return day;
  }
  throw Error("No reviewed preceding session for event probabilities");
}

// The previous-session comparison is superseded at midnight ET after the
// next exchange day. Count non-trading days only through a reviewed calendar.
function fedRollover(observation:string) {
  for (let i=1; i<=10; i++) {
    const d = new Date(Date.parse(observation)+i*dayMs).toISOString().slice(0,10);
    if (hasReviewedCalendar(d) && !exchangeSession(d)) continue;
    const midnight = new Date(Date.parse(d)+(hasReviewedCalendar(d) ? dayMs : 0)).toISOString().slice(0,10);
    const clock = newYorkTimestamp(midnight.replaceAll("-","")+"T000000");
    if (clock) return Date.parse(clock);
    break;
  }
  throw Error("The next daily comparison deadline is unverified");
}

export function nextDecision(snapshot: Clock) {
  const official = snapshot.signals.find(s => s.id === "fomc-calendar");
  const observed = official?.source.retrievedAt;
  if (!official || official.status !== "available" || official.family !== "events" ||
      official.source.url !== FOMC_URL || !hash(official.source.sha256 ?? "") || !observed ||
      !isClock(observed) || observed > snapshot.cutoff ||
      Date.parse(snapshot.cutoff)-Date.parse(observed) > official.staleAfterDays*dayMs)
    throw Error("Missing current FOMC calendar");
  const today = newYorkDate(snapshot.cutoff);
  const events = snapshot.catalysts.filter(c => c.id.startsWith("fomc-") && c.at >= today && date(c.at))
    .sort((a,b) => a.at.localeCompare(b.at));
  const first = events[0];
  if (!first || first.at <= today || first.url !== FOMC_URL || first.id !== "fomc-"+first.at ||
      first.kind !== "scheduled" || first.source !== "Federal Reserve" || !isMeetingTitle(first.title) ||
      events[1]?.at === first.at) throw Error("Unconfirmed future FOMC decision");
  return first.at;
}

export function coreThreshold(a: CoreAnchor, at: string) {
  const { month, threshold, source:s, nextRelease } = a;
  const day = s.publishedAt?.slice(0,10);
  const [year, mm, dd] = day.split("-");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !date(day) || month !== day.slice(0,7) ||
      !isClock(nextRelease) || newYorkDate(nextRelease).slice(0,7) !== new Date(
        Date.UTC(+year, +mm, 1)).toISOString().slice(0,7) ||
      !isClock(s.publishedAt) || !isClock(s.retrievedAt) || !isClock(at) ||
      s.id !== "release-cpi-" + day || s.name !== "Bureau of Labor Statistics · Consumer Price Index" ||
      s.url !== "https://www.bls.gov/news.release/archives/cpi_" + mm + dd + year + ".htm" ||
      !hash(s.sha256) || s.publishedAt > s.retrievedAt || s.publishedAt > at || at >= nextRelease ||
      !Number.isSafeInteger(threshold*10) || Math.abs(threshold) > 100 ||
      Object.keys(a).sort().join() !== "month,nextRelease,source,threshold" ||
      Object.keys(s).sort().join() !== "id,name,publishedAt,retrievedAt,sha256,url")
    throw Error("Invalid core CPI reference release");
  const token = year.slice(-2)+MONTHS[+mm-1].slice(0,3).toUpperCase();
  return { contract:"KXCPICOREYOY-"+token+"-T"+threshold.toFixed(1),
    label:"Core >"+threshold.toFixed(1)+"% ("+token+")" };
}

export function missingOdds(id: OddsId, at:string, kind:"transport"|"validation"): Signal {
  const summary = id === CORE_ODDS ? "No current core CPI contract passed the release, time and volume checks." :
    "Two consecutive daily observations are required for the same Fed decision.";
  return { id, family:"events", title:names[id], shortLabel:names[id], instruments:[...INSTRUMENTS],
    status:"unavailable", summary, failureKind:kind, limitation:summary, methodology:"Requires a verified event and dated provider evidence.",
    series:[], metrics:[], scores:{...scores}, staleAfterDays:1, unit:"%",
    source:{ name:publisher, url:ODDS_CITATIONS[id], retrievedAt:at, observedAt:null, releasedAt:null,
      frequency:"unavailable", attribution:publisher, usage, sha256:null } };
}

export function oddsSignal(info: EventOdds, meta:Meta): Signal {
  const { observedAt, retrievedAt, sha256 } = meta;
  if (!hash(sha256) || !isClock(retrievedAt)) throw Error("Invalid odds source receipt");
  const common = { family:"events" as const, instruments:[...INSTRUMENTS], status:"available" as const,
    scores:{...scores}, series:[], unit:"%", eventOdds:info };
  const origin = { name:publisher, retrievedAt, observedAt, releasedAt:null, sha256, usage };
  if (info.method === "pmp-core-price-v1") {
    const { anchor, contract, probability, volume24h } = info;
    if (!isClock(observedAt) || observedAt > retrievedAt || anchor.source.retrievedAt > retrievedAt ||
        Date.parse(retrievedAt)-Date.parse(observedAt) >= dayMs || !price(probability) ||
        !Number.isSafeInteger(volume24h) || volume24h <= 0 || contract !== coreThreshold(anchor,observedAt).contract ||
        retrievedAt >= anchor.nextRelease || Object.keys(info).sort().join() !== "anchor,contract,method,probability,volume24h")
      throw Error("Unverified CPI contract or volume");
    const month = utcMonth.format(Date.parse(anchor.month+"-01"));
    const change = anchor.threshold.toFixed(1)+"%";
    const pct = percent(probability);
    return { ...common, id:CORE_ODDS, title:month+" core inflation odds", shortLabel:names[CORE_ODDS],
      summary:`Kalshi implied a ${pct}% chance that U.S. core CPI would exceed ${change} year over year in ${month}. The prior reading was ${change}.`,
      metrics:[{label:"Above "+change,value:pct,unit:"%",date:observedAt},
        {label:"24-hour volume",value:volume24h,unit:"contracts",date:observedAt}],
      methodology:`${contract} asks whether the first reported 12-month change in CPI excluding food and energy exceeds ${change}. We select the threshold equal to the previous BLS reading. An unchanged reading does not count as an increase.`,
      limitation:"Volume measures trading activity. It does not show bid depth, the spread or the direction of an ETF.",
      source:{ ...origin, url:ODDS_CITATIONS[CORE_ODDS], frequency:"Dated contract snapshot",
        attribution:"PredictionMarketsPicks · Kalshi core CPI market. Prior rate and next release from the U.S. Bureau of Labor Statistics." },
      staleAfterDays:(Math.min(dayMs,Date.parse(anchor.nextRelease)-Date.parse(observedAt))-1)/dayMs };
  }
  const pair=info.method==="pmp-fed-decision-v2" ? info : null;
  const keys=pair ? "cut,hike,kalshi,meeting,method,previous,previousDay,priorCut,priorHike" :
    "kalshi,meeting,method,previous,previousDay";
  if ((!pair && info.method !== "pmp-fed-decision-v1") ||
      (pair && ![pair.cut,pair.hike,pair.priorCut,pair.priorHike].every(price)) ||
      !date(info.meeting) || !price(info.kalshi) || !price(info.previous) ||
      observedAt !== lastOddsSession(retrievedAt) || info.meeting <= newYorkDate(retrievedAt) ||
      info.previousDay !== lastOddsSession(observedAt+"T16:00:00.000Z") ||
      Object.keys(info).sort().join() !== keys)
    throw Error("Invalid Fed probability comparison");
  const expiry = newYorkTimestamp(info.meeting.replaceAll("-","")+"T000000")!;
  const label = meetingDate.format(Date.parse(info.meeting));
  const kalshi = percent(info.kalshi), previous = percent(info.previous);
  const shift=pair ? quarterPointShift(pair) : 0;
  const extra=pair ? [
    {label:"Prior close · 25 bp cut",value:percent(pair.priorCut),unit:"%",date:info.previousDay},
    {label:"Latest close · 25 bp cut",value:percent(pair.cut),unit:"%",date:observedAt},
    {label:"Prior close · 25 bp hike",value:percent(pair.priorHike),unit:"%",date:info.previousDay},
    {label:"Latest close · 25 bp hike",value:percent(pair.hike),unit:"%",date:observedAt},
    {label:"Change in 25 bp cut minus hike",value:shift,unit:"pp",date:observedAt},
  ] : [];
  return { ...common, id:FED_ODDS, title:"Fed rate decision on "+label, shortLabel:names[FED_ODDS],
    summary:`Kalshi priced the chance of no change on ${label} at ${previous}% on ${meetingDate.format(Date.parse(info.previousDay))} and ${kalshi}% on ${meetingDate.format(Date.parse(observedAt))}.`+
      (pair ? ` The price of a quarter-point hike moved from ${percent(pair.priorHike)}% to ${percent(pair.hike)}%, and a cut from ${percent(pair.priorCut)}% to ${percent(pair.cut)}%.` : ""),
    metrics:[{label:"Prior close · hold",value:previous,unit:"%",date:info.previousDay},
      {label:"Latest close · hold",value:kalshi,unit:"%",date:observedAt},...extra],
    source:{ ...origin,url:ODDS_CITATIONS[FED_ODDS],frequency:"Daily close",
      attribution:"PredictionMarketsPicks · Kalshi daily Fed decision probabilities. Meeting date from the Federal Reserve." },
    methodology:"The Kalshi KXFEDDECISION market prices an unchanged target range for this meeting. We compare the provider’s daily closes for the two most recent completed U.S. trading dates, excluding rate-level contracts, other venues and futures."+
      (pair ? " For a quarter-point move, subtract hike from cut on each date and compare the spreads. Separately traded outcomes can sum to more or less than 100%. Larger changes are excluded." : ""),
    limitation:"The provider supplies daily dates without execution times or liquidity. The comparison has no directional vote.",
    staleAfterDays:(Math.min(Date.parse(expiry),fedRollover(observedAt),Date.parse(observedAt)+5*dayMs)-Date.parse(observedAt)-1)/dayMs };
}

export function validateEventOdds(s:Signal, snapshot:Clock) {
  const id = ODDS_IDS.find(key => key === s.id);
  if (!id) {
    if (s.eventOdds !== undefined || Object.values(ODDS_CITATIONS).includes(s.source.url))
      throw Error("Unrecognized event probability source");
    return;
  }
  const { observedAt, retrievedAt, sha256 } = s.source;
  const info = s.eventOdds;
  const expected = info ? oddsSignal(info,{observedAt:observedAt!,retrievedAt,sha256:sha256!}) :
    missingOdds(id,retrievedAt,s.failureKind === "transport" ? "transport" : "validation");
  if (!isDeepStrictEqual(s,expected) || retrievedAt > snapshot.cutoff ||
      snapshot.signals.some(x=>x.id==="prediction-markets") ||
      (info && Date.parse(snapshot.cutoff) - Date.parse(observedAt!) > s.staleAfterDays*dayMs) ||
      (info && info.method !== "pmp-core-price-v1" && (info.meeting !== nextDecision(snapshot) ||
        observedAt !== lastOddsSession(snapshot.cutoff))))
    throw Error("Event probability differs from its date, source, release or nonvoting policy");
}
