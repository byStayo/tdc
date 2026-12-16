import { effectiveStatus } from "./engine.ts";
import { morningWindow, TAPE_PREFIX, validateMorningTape } from "./morning-tape.ts";
import { CHART_PREFIX, validateRegularCharts } from "./regular-chart.ts";
import { validateRegularComparisons } from "./regular-comparison.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { RANGE_FUNDS } from "./regular-session-range.ts";
import { validateTltMomentum } from "./tlt-momentum.ts";
import type { Snapshot } from "./types.ts";

/** Derive the public roadmap solely from the verified issue. A session
 * direction, provider receipt or current monitor cannot fill these fields. */
export function issuedPriceChecks(snapshot: Snapshot) {
  const { signals, cutoff, issuedAt } = snapshot;
  validateRegularCharts(signals, cutoff);
  validateRegularComparisons(snapshot);
  validateTltMomentum(snapshot);
  validateMorningTape(signals, cutoff, issuedAt);
  const session = priorRegularDay(cutoff);
  const w = morningWindow(cutoff);
  const earlySession = w && cutoff >= w.earliest && issuedAt < w.opensAt ? w.session : null;
  const available = (id: string, date: string) => signals.some(s => s.id === id &&
    s.metrics[0]?.date === date && effectiveStatus(s, issuedAt) === "available");
  const funds = RANGE_FUNDS.map(fund => {
    const adjusted = available(CHART_PREFIX + fund, session);
    const secondFeed = adjusted && !!snapshot.regularComparisons?.some(r => r.fund === fund && r.session === session);
    const early = earlySession ? available(TAPE_PREFIX + fund, earlySession) : null;
    return { fund, adjusted, secondFeed, early };
  });
  return { session, earlySession, funds };
}
