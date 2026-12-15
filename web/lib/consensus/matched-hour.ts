import { HOUR_PREFIX, priorHourWindow } from "./prior-hours.ts";
import { morningWindow, TAPE_PREFIX } from "./morning-tape.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import type { Snapshot } from "./types.ts";

export type MatchedHour = {
  fund: RangeFund;
  session: string;
  previous: string;
  moveBp: number;
  previousMoveBp: number | null;
  volumeHundredths: number | null;
  retrievedAt: string;
  sha256: string;
};
export type HourView = Pick<Snapshot, "cutoff" | "issuedAt" | "signals" | "matchedHours">;

export function chartAnchor(view: HourView, fund: RangeFund) {
  const matches = (prefix:string) => view.signals.filter(s => s.id === prefix + fund);
  const pair = matches(TAPE_PREFIX);
  // A verified two-resolution receipt always takes precedence. No substitution
  // after a disagreement, and no inference of an overnight gap from one chart.
  const rows = pair.length ? pair : matches(HOUR_PREFIX + "regular-");
  if (!rows.length) return null;
  const row = rows[0];
  if (rows.length !== 1 || row.status !== "available" || row.instruments.join() !== fund ||
      row.metrics[0].date !== (pair.length ? morningWindow(view.cutoff)?.session : priorHourWindow(view.cutoff)?.session))
    throw Error("Unexpected early-hour chart anchor");
  return { pair: pair.length === 1, source: row.source };
}

const integer = (n: number) => Number.isSafeInteger(n) && !Object.is(n, -0);
const move = (n: number) => integer(n) && n > -10_000 && n < 10_000;

export function validateMatchedHours(view: HourView) {
  const rows = view.matchedHours;
  if (rows === undefined) return;
  const w = morningWindow(view.cutoff), p = priorHourWindow(view.cutoff);
  if (!w || !p || !Array.isArray(rows) || !rows.length || rows.length > RANGE_FUNDS.length ||
      view.cutoff < w.earliest || !rangeInstant(view.issuedAt) || view.issuedAt < view.cutoff || view.issuedAt >= w.opensAt)
    throw Error("Invalid morning comparison window");
  let last = -1;
  for (const row of rows) {
    const index = RANGE_FUNDS.indexOf(row.fund);
    const anchor = chartAnchor(view, row.fund);
    if (!anchor || index <= last || Object.keys(row).sort().join() !==
        "fund,moveBp,previous,previousMoveBp,retrievedAt,session,sha256,volumeHundredths" ||
        row.session !== w.session || row.previous !== p.session || !move(row.moveBp) ||
        (row.previousMoveBp === null ? row.volumeHundredths !== null :
          !move(row.previousMoveBp) || row.volumeHundredths === null || !integer(row.volumeHundredths) || row.volumeHundredths < 0) ||
        !rangeInstant(row.retrievedAt) || row.retrievedAt < w.earliest || row.retrievedAt > view.cutoff ||
        row.retrievedAt !== anchor.source.retrievedAt || typeof row.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(row.sha256) || row.sha256 !== anchor.source.sha256)
      throw Error("Invalid linked morning comparison");
    last = index;
  }
}
