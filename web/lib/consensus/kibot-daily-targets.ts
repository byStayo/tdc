import { createHash } from "node:crypto";
import { outcomeWindowSessions, type PriceEvidence } from "./evaluation.ts";
import { exchangeSessions } from "./exchange-calendar.ts";
import { KIBOT_PRICE_CITATION, MAX_KIBOT_RANGE_MS, collectKibotSeries } from "./kibot.ts";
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
  for (const instrument of INSTRUMENTS.filter(s => s !== "MARKET")) {
    const sessions: PriceEvidence["sessions"] = [];
    const receipts = [];
    for (const window of windows) {
      const result = await collectKibotSeries(instrument, window, { fetcher });
      sessions.push(...result.sessions);
      receipts.push({ from: window[0], through: window.at(-1)!, sha256: result.sha256 });
    }
    requests[instrument] = receipts;
    hashes[instrument] = receipts.length === 1 ? receipts[0].sha256 :
      createHash("sha256").update(JSON.stringify(receipts)).digest("hex");
    evidence.push({ instrument, source: KIBOT_PRICE_CITATION, adjustment: OUTCOME_PRICE_BASIS,
      expectedSessions, sessions });
  }
  return { evidence, hashes, through, requests };
}
