import { publicDate } from "../public-normalization.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";

const day = 86_400_000;
export const twiceWeekly = "twice weekly";

// CFTC 9316-26 announces Monday/Wednesday observations, reported two
// days later at 15:30 ET. No date in the announcement proves cutover.
// December 8 was still a Tuesday observation in the confirmed weekly file.
// This predicate names a possible interval. It never qualifies an input.
export function shorterReportPair(from: string, through: string) {
  if (publicDate(from) !== from || publicDate(through) !== through || from <= "2026-12-08") return false;
  const days = (Date.parse(through) - Date.parse(from)) / day;
  const weekday = new Date(from).getUTCDay();
  return (weekday === 1 && days === 2) || (weekday === 3 && days === 5);
}

// Require both native creation clocks. Never infer availability from
// retrieval time, a later update, or two nearby observation dates.
export function publishedAtNewCadence(observed: string, created: unknown) {
  if (typeof created !== "string" || !Number.isFinite(Date.parse(created)) ||
      new Date(created).toISOString() !== created || publicDate(observed) !== observed ||
      observed <= "2026-12-08" || ![1,3].includes(new Date(observed).getUTCDay())) return false;
  const release = new Date(Date.parse(observed) + 2 * day).toISOString().slice(0,10);
  const earliest = newYorkTimestamp(release.replaceAll("-", "") + "T153000");
  return !!earliest && created >= earliest && newYorkDate(created) === release;
}

export function reportFrequency(from: string, through: string, first: unknown, last: unknown) {
  return shorterReportPair(from, through) && publishedAtNewCadence(from, first) &&
    publishedAtNewCadence(through, last) ? twiceWeekly : "weekly";
}
