import { calendarExpiresAt, calendarReadAt, issuerSchedules, quarter, scheduleIssuer } from "./distribution-schedule.ts";
import { outcomeWindowSessions } from "./evaluation.ts";
import { availableExchangeSessions, exchangeSession, EXCHANGE_CALENDAR, REVIEWED_EXCHANGE_THROUGH } from "./exchange-calendar.ts";
import { HORIZONS, INSTRUMENTS } from "./types.ts";

type Issue = { id: string; issuedAt: string };
type Target = { snapshotId: string; instrument: string; horizon: string };
type Counts = { due: number; future: number; calendarMissing: number };
const instant = (s: string) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;

/**
 * A date on a calendar is a reason to check the issuer. Only the verified
 * corporate action in the price review can change a realized return.
 * Never include raw prices, provider readings, reservations or outcomes.
 */
export function pendingDistributions(issues: readonly Issue[], targets: readonly Target[] | undefined,
  cutoff: string, asOf: string, counts: Counts) {
  if (!instant(cutoff) || !instant(asOf) || cutoff > asOf) throw Error("Invalid distribution review clock");
  if (!targets || cutoff < calendarReadAt || asOf >= calendarExpiresAt) return null;
  const sessions = availableExchangeSessions(EXCHANGE_CALENDAR.from, REVIEWED_EXCHANGE_THROUGH);
  const clocks = new Map<string,string>();
  for (const { id, issuedAt } of issues) {
    if (!instant(issuedAt) || issuedAt > asOf || id !== issuedAt.replace(/[:.]/g,"-") || clocks.has(id))
      throw Error("Invalid issue for the distribution calendar");
    clocks.set(id, issuedAt);
  }
  const seen = new Set<string>();
  const rows = quarter.map(event => {
    if (!exchangeSession(event.ex) || !exchangeSession(event.pay) || event.pay < event.ex)
      throw Error("Unreviewed ETF distribution date");
    return { ...event, issuer: scheduleIssuer(event.fund), overdue: 0, open: 0, starts: 0 };
  });
  const funds = INSTRUMENTS.filter(f => f !== "MARKET").map(fund => ({
    fund, weekly: 0, monthly: 0, overdue: 0, open: 0, starts: 0
  }));
  let due = 0, future = 0, calendarMissing = 0;
  for (const { snapshotId, instrument, horizon } of targets) {
    const at = clocks.get(snapshotId), group = funds.find(row => row.fund === instrument);
    const term = HORIZONS.find(h => h === horizon);
    const id = [snapshotId, instrument, horizon].join("/");
    if (!at || !group || !term || seen.has(id)) throw Error("Invalid distribution target");
    seen.add(id);
    const dates = outcomeWindowSessions(at, term, sessions);
    if (!dates.length) { calendarMissing++; continue; }
    const closed = exchangeSession(dates.at(-1)!)!.closeAt <= asOf;
    if (closed) due++; else future++;
    const state = closed ? "overdue" : "open";
    let exposed = false, starts = false;
    for (const row of rows) {
      if (row.fund !== group.fund) continue;
      const index = dates.indexOf(row.ex);
      if (index < 0) continue;
      // The opening trade on the ex-date does not earn this distribution.
      // It can still earn another one in the same 21-session window.
      if (index === 0) {
        row.starts++;
        if (!row.optional) starts = true;
      } else {
        row[state]++;
        if (!row.optional) exposed = true;
      }
    }
    if (starts) group.starts++;
    if (exposed) {
      if (term === "daily") throw Error("A daily target cannot cross a distribution");
      group[term]++;
      group[state]++;
    }
  }
  if (due !== counts.due || future !== counts.future || calendarMissing !== counts.calendarMissing)
    throw Error("Distribution windows differ from evaluated pending targets");
  return { asOf, reviewedAt: calendarReadAt, sources: issuerSchedules, funds,
    rows: rows.filter(row => row.open + row.overdue + row.starts > 0) };
}

export type DistributionReview = NonNullable<ReturnType<typeof pendingDistributions>>;
