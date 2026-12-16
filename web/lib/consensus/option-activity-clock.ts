import { exchangeSession } from "./exchange-calendar.ts";
import { newYorkDate } from "./time.ts";

const DAY = 86_400_000;
export const ORIGINAL_OPTIONS = "opra-matched-monthly-volume-v1";
export const PRIOR_SESSION_OPTIONS = "opra-matched-monthly-volume-v2";
export type OptionMethod = typeof ORIGINAL_OPTIONS | typeof PRIOR_SESSION_OPTIONS;
// Switch only new collections after the provider's next-day delivery was verified.
// An earlier edition always retains its original freshness test at both clocks.
export const OPTIONS_REVIEWED_AT = "2026-12-13T03:15:00.000Z";
export const optionMethod = (at: string): OptionMethod =>
  Date.parse(at) >= Date.parse(OPTIONS_REVIEWED_AT) ? PRIOR_SESSION_OPTIONS : ORIGINAL_OPTIONS;

/** Only complete exchange dates before today's New York date can supply this daily sample. */
export function latestOptionSession(cutoff: string, through: number): string {
  const before = Date.parse(newYorkDate(cutoff));
  for (let i = 1; i <= 10; i++) {
    const day = new Date(before - i * DAY).toISOString().slice(0, 10);
    const session = exchangeSession(day);
    if (session && Date.parse(session.closeAt) <= through) return day;
  }
  throw new Error("No recent completed exchange session in the options delivery window");
}

/** Check the same strictly preceding trading session for newly dated
 * issuer evidence and current option windows. */
export function isPriorExchangeSession(session:string, cutoff:string) {
  try {
    const now=Date.parse(cutoff);
    return Number.isFinite(now) && session===latestOptionSession(cutoff,now);
  } catch { return false; }
}

/** V2 requires the immediately preceding trading date, even on holidays.
 * Transport delay never grants an older pair another eligible entry day. */
export function currentOptionActivity(session: string, cutoff: string, method: OptionMethod = optionMethod(cutoff)): boolean {
  try {
    const now = Date.parse(cutoff);
    if (!Number.isFinite(now) || !exchangeSession(session) || session >= newYorkDate(cutoff)) return false;
    if (method === PRIOR_SESSION_OPTIONS)
      return optionMethod(cutoff) === method && session === latestOptionSession(cutoff, now);
    return method === ORIGINAL_OPTIONS && session >= latestOptionSession(cutoff, now - 2 * DAY);
  } catch { return false; }
}
