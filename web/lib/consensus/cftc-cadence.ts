import { publicDate } from "../public-normalization.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";

const day = 86_400_000;
export const twiceWeekly = "twice weekly";

// CFTC 9336-26 confirms the December 14 observation for December 16.
// https://www.cftc.gov/PressRoom/PressReleases/9336-26
// All 6 futures rows and 14 futures/combined rows had this same native
// creation clock in the confirmed last weekly delivery. No new timestamp
// is assumed for the transition, even if an old report is later revised.
const weekly = "2026-12-08", initial = "2026-12-14";
const lastWeeklyClock = "2026-12-11T20:30:10.527Z";

// This predicate names a possible interval. It never qualifies an input.
export function shorterReportPair(from: string, through: string) {
  if (from === weekly && through === initial) return true;
  if (publicDate(from) !== from || publicDate(through) !== through || from < initial) return false;
  const days = (Date.parse(through) - Date.parse(from)) / day;
  const weekday = new Date(from).getUTCDay();
  return (weekday === 1 && days === 2) || (weekday === 3 && days === 5);
}

// Require both native creation clocks. Never infer availability from
// retrieval time, a later update, or two nearby observation dates.
export function publishedAtNewCadence(observed: string, created: unknown) {
  if (typeof created !== "string" || !Number.isFinite(Date.parse(created)) ||
      new Date(created).toISOString() !== created || publicDate(observed) !== observed ||
      observed < initial || ![1,3].includes(new Date(observed).getUTCDay())) return false;
  const release = new Date(Date.parse(observed) + 2 * day).toISOString().slice(0,10);
  const earliest = newYorkTimestamp(release.replaceAll("-", "") + "T153000");
  return !!earliest && created >= earliest && newYorkDate(created) === release;
}

// During the single six-day transition only the earlier observation used
// the old calendar. Never apply its clock as a generic Tuesday exception.
export function pairRelease(from:string, through:string, observed:string, created:unknown) {
  if (!shorterReportPair(from,through) || (observed!==from && observed!==through)) return false;
  if (observed===weekly) return created===lastWeeklyClock;
  return publishedAtNewCadence(observed,created);
}

export function reportFrequency(from: string, through: string, first: unknown, last: unknown) {
  return pairRelease(from,through,from,first) && pairRelease(from,through,through,last) ? twiceWeekly : "weekly";
}
