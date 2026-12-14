import { CHART_PREFIX } from "./regular-chart-labels.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { TLT_MOMENTUM } from "./tlt-momentum.ts";
import type { Snapshot } from "./types.ts";

// The 20-session move and volatility are already in each verified chart.
// Only the three additional calculations travel alongside them.
export type RegularComparison = {
  fund: RangeFund;
  session: string;
  openToClose: number;
  oneSession: number;
  fiveSessions: number;
  firstHourMoveAgrees: boolean;
  latestInputAt: string;
  sha256: string;
};
const fields = ["firstHourMoveAgrees", "fiveSessions", "fund", "latestInputAt", "oneSession", "openToClose", "session", "sha256"];
const valid = (n: number) => Number.isFinite(n) && n > -100 && n === Number(n.toFixed(1)) && !Object.is(n, -0);

export function validateRegularComparisons(view: Pick<Snapshot, "signals" | "cutoff" | "regularComparisons">) {
  const { regularComparisons: rows, signals, cutoff } = view;
  const tlt = signals.find(s => s.id === TLT_MOMENTUM);
  if (rows === undefined && !tlt) return;
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > RANGE_FUNDS.length ||
    (tlt && !rows.some(r => r.fund === "TLT"))) throw Error("Incomplete regular-session comparison");
  let index = -1;
  const session = priorRegularDay(cutoff);
  for (const row of rows) {
    const position = RANGE_FUNDS.indexOf(row.fund);
    const chart = signals.find(s => s.id === CHART_PREFIX + row.fund);
    if (position <= index || Object.keys(row).sort().join() !== fields.join() ||
      row.session !== session || !chart || chart.metrics[0].date !== session ||
      !valid(row.openToClose) || !valid(row.oneSession) || !valid(row.fiveSessions) ||
      typeof row.firstHourMoveAgrees !== "boolean" || !rangeInstant(row.latestInputAt) ||
      row.latestInputAt < chart.source.retrievedAt || row.latestInputAt > cutoff ||
      typeof row.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(row.sha256))
      throw Error("Invalid consolidated return comparison");
    const prior = signals.find(s => s.id === "mh-session-regular-" + row.fund && s.metrics[0]?.date === session);
    if (prior && row.openToClose !== 0 && prior.metrics[0].value !== Math.sign(row.openToClose))
      throw Error("Inconsistent regular-session direction");
    if (tlt && row.fund === "TLT" &&
      [row.openToClose, row.oneSession, row.fiveSessions].some((v, i) => v !== tlt.metrics[i].value))
      throw Error("TLT calculations disagree");
    index = position;
  }
}
