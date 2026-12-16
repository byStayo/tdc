import { exchangeSessions } from "./exchange-calendar.ts";
import { reviewMarketHistoryCorrections } from "./market-history-corrections.ts";

// Use exactly the window in the last completed 21-session chart. A revision
// flag calls for review of the preserved originals. Nothing here settles a price.
export async function dailyRevisions(root: string, through: string,
  review: typeof reviewMarketHistoryCorrections = reviewMarketHistoryCorrections) {
  const start = new Date(Date.parse(through) - 42 * 86400000).toISOString().slice(0, 10);
  const days = exchangeSessions(start, through).slice(-21);
  if (days.length !== 21 || days.at(-1) !== through) throw Error("Missing completed chart window");
  const from = days[0];
  const r = await review(root, { from, through }, { live: true });
  const attention = r.funds.flatMap(f => f.overlaps.flatMap(o => o.timing === "before-capture" ? [] :
    [{ fund:f.fund, timing:o.timing, timeframe:o.timeframe, fields:o.fields,
      candidateSessions:o.candidateSessions, possibleDailyOhlcSessions:o.possibleDailyOhlcSessions }]));
  return { status:r.reviewNeeded ? "review_needed" : "checked", from, through, receipt:r.sha256,
    checkedOn:r.date, fundSessions:r.fundSessions, revisions:r.revisions, overlappingRevisions:r.overlappingRevisions,
    possibleDailyOhlcRevisions:r.possibleDailyOhlcRevisions, attention };
}
