import { outcomeWindowSessions, type PriceEvidence } from "./evaluation.ts";
import { exchangeSessions } from "./exchange-calendar.ts";
import { KIBOT_PRICE_CITATION, MAX_KIBOT_RANGE_MS, collectKibotWindows, kibotRequestWindows } from "./kibot.ts";
import { digest } from "./history.ts";
import { OUTCOME_PRICE_BASIS } from "./price-basis.ts";
import { newYorkDate } from "./time.ts";
import { INSTRUMENTS, type Snapshot } from "./types.ts";

/** Private evaluation only. Plan the requests from issue times before seeing any returns.
 * Keep the entire reviewed calendar for evaluation so gaps cannot shift a target. */
export async function collectKibotDailyTargets(from: string, cutoff: string,
  editions: readonly Pick<Snapshot, "issuedAt">[], fetcher: typeof fetch = fetch) {
  const yesterday = new Date(Date.parse(newYorkDate(cutoff)) - 86400000).toISOString().slice(0, 10);
  if (Date.parse(yesterday) - Date.parse(from) > MAX_KIBOT_RANGE_MS)
    throw new Error("Private daily evaluation requires a bounded exchange calendar");
  const expectedSessions = exchangeSessions(from, yesterday);
  const targets = new Set(editions.flatMap(({ issuedAt }) => newYorkDate(issuedAt) < from
    ? [] : outcomeWindowSessions(issuedAt, "daily", expectedSessions)));
  const windows: string[][] = [];
  for (const [index, day] of expectedSessions.entries()) {
    if (!targets.has(day)) continue;
    if (index && targets.has(expectedSessions[index - 1])) windows.at(-1)!.push(day);
    else windows.push([day]);
  }
  const through = windows.at(-1)?.at(-1);
  if (!through) throw new Error("No elapsed daily forecast in the collection window");
  const evidence: PriceEvidence[] = [];
  const hashes: Record<string, string> = {};
  const requests: Record<string, { from: string; through: string; sha256: string }[]> = {};
  // A provider can update the funds at different times. Check the most recent
  // requested block across every fund first, with no probe or extra requests.
  const older = windows.flatMap(kibotRequestWindows);
  const latest = older.pop()!;
  const delivered = [];
  for (const instrument of INSTRUMENTS.filter(s => s !== "MARKET")) {
    const last = await collectKibotWindows(instrument, [latest], { fetcher });
    delivered.push({ instrument, last });
  }
  // Preserve the original chronological receipts, evidence and digests.
  for (const { instrument, last } of delivered) {
    const prior = older.length ? await collectKibotWindows(instrument, older, { fetcher }) : null;
    const sessions = prior ? [...prior.sessions, ...last.sessions] : last.sessions;
    const receipts = prior ? [...prior.receipts, ...last.receipts] : last.receipts;
    requests[instrument] = receipts;
    hashes[instrument] = prior ? digest(receipts) : last.sha256;
    evidence.push({ instrument, source: KIBOT_PRICE_CITATION, adjustment: OUTCOME_PRICE_BASIS,
      expectedSessions, sessions });
  }
  return { evidence, hashes, through, requests };
}
