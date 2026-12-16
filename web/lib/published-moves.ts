import { validateMatchedHours } from "./consensus/matched-hour.ts";
import { TAPE_URL } from "./consensus/morning-tape.ts";
import { CHART_PREFIX } from "./consensus/regular-chart-labels.ts";
import type { Snapshot } from "./consensus/types.ts";
import { INSTRUMENT_REPORTS } from "./instrument-reports.ts";
import { closingMoves, type ComparisonRow } from "./market-moves.ts";

// This projection belongs to the reader. It cannot supply a closing price,
// training label or signal. Don't blend horizons, providers or editions.
export function publishedMoves(snapshot: Snapshot): ComparisonRow[] {
  if (snapshot.regularComparisons !== undefined || !snapshot.preopenHours?.length ||
      snapshot.signals.some(s => s.id.startsWith(CHART_PREFIX) && s.status === "available"))
    return closingMoves(snapshot);

  validateMatchedHours(snapshot);
  return INSTRUMENT_REPORTS.flatMap(({symbol, name}) => {
    const row = snapshot.preopenHours!.find(r => r.fund === symbol);
    if (!row) return [];
    const [first, middle, last] = row.movesBp;
    // Make each switch compare the same funds. Isolated hours are still
    // visible in the full hourly panel.
    if (first === null || middle === null || last === null) return [];
    return [{symbol, name, session:row.session, hourly:true, source:TAPE_URL,
      values:[first/100, middle/100, last/100] as const}];
  });
}
