import { isDeepStrictEqual } from "node:util";
import { missingSignals } from "./registry.ts";
import { validateRegularCharts } from "./regular-chart.ts";
import { CHART_PREFIX } from "./regular-chart-labels.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { rangeInstant, validateSessionRanges } from "./regular-session-range.ts";
import type { Signal, Snapshot } from "./types.ts";

export const TLT_MOMENTUM = "tlt-regular-momentum";
const labels = ["Regular-session change", "One-session close change", "Five-session close change",
  "Twenty-session close change", "Twenty-session daily volatility"];
const gap = "daily-prices";
type View = Pick<Snapshot, "cutoff" | "signals" | "regularSessionRanges">;

export function tltMomentumSignal(chart: Signal, values: number[], retrievedAt: string,
  sha256: string, cutoff: string): Signal {
  validateRegularCharts([chart], cutoff);
  const date = priorRegularDay(cutoff);
  if (chart.id !== CHART_PREFIX + "TLT" || chart.metrics[0].date !== date ||
    values.length !== labels.length || values[3] !== chart.metrics[2].value || values[4] !== chart.metrics[3].value ||
    !values.every(v => Number.isFinite(v) && v > -100 && v === Number(v.toFixed(1)) && !Object.is(v, -0)) ||
    !rangeInstant(retrievedAt) || retrievedAt < chart.source.retrievedAt || retrievedAt > cutoff ||
    !/^[a-f0-9]{64}$/.test(sha256)) throw Error("Invalid TLT regular-session comparison");
  const change = values[0];
  const move = change === 0 ? "was flat to one decimal place" :
    (change > 0 ? "rose " : "fell ") + Math.abs(change).toFixed(1) + "%";
  return {
    id: TLT_MOMENTUM, family: "technicals", title: "TLT price momentum", shortLabel: "TLT price momentum",
    instruments: ["TLT"], directionalInstruments: [], status: "available", unit: "%",
    scores: { daily: null, weekly: null, monthly: null }, staleAfterDays: chart.staleAfterDays,
    summary: `TLT ${move} from the regular-session open to the close on ${date}.`,
    series: [{ date, value: change }],
    metrics: values.map((value, i) => ({ label: labels[i], unit: "%", date, value })),
    methodology: "Compare consolidated trades with all 26 fifteen-minute intervals from a second provider. The opening trades must agree within three basis points and give the same rounded move and opening range. Highs, lows and closes must match in the first hour and the full session. Adjust the last 21 closes for verified iShares distributions. Volatility is the root mean square of 20 daily log changes.",
    limitation: "Opening trades can differ across feeds. These comparisons describe the completed session. They cannot identify an official auction trade or settle a forecast.",
    source: {
      name: "Market History, SentiSense and iShares", url: "https://getmarkethistory.com/docs/bars/",
      attribution: "The Daily Consensus calculations from Market History, checked against SentiSense and iShares TLT distributions.",
      usage: "Only derived indicators are published. Original trades and prices remain private.",
      frequency: "completed regular sessions", observedAt: chart.source.observedAt, retrievedAt, releasedAt: null, sha256,
    },
  };
}

export function validateTltMomentum(view: View) {
  const { signals, cutoff, regularSessionRanges: ranges } = view;
  const selected = signals.filter(s => s.id === TLT_MOMENTUM);
  if (!selected.length) return;
  const [row] = selected;
  const chart = signals.find(s => s.id === CHART_PREFIX + "TLT");
  if (selected.length !== 1 || !chart || !ranges || signals.some(s => s.id === gap && s.instruments.includes("TLT")))
    throw Error("Incomplete or duplicate TLT price evidence");
  validateSessionRanges(ranges, cutoff);
  const day = priorRegularDay(cutoff);
  const range = ranges.rows.find(r => r.fund === "TLT" && r.session === day);
  const direction = signals.find(s => s.id === "mh-session-regular-TLT" && s.metrics[0]?.date === day);
  const move = row.metrics[0]?.value;
  if (!range || range.source === "firstrate" || range.verifiedAt > row.source.retrievedAt ||
    (direction && move !== 0 && direction.metrics[0].value !== Math.sign(move)) ||
    !isDeepStrictEqual(row, tltMomentumSignal(chart, row.metrics.map(m => m.value),
      row.source.retrievedAt, row.source.sha256 ?? "", cutoff)))
    throw Error("TLT momentum conflicts with its completed session");
}

// Recompute the placeholder from the remaining scopes. No equity, market
// or missing price label is cleared by a Treasury fund comparison.
export function replaceTltMomentum(snapshot: Snapshot, row: Signal | null): Snapshot {
  const old = snapshot.signals.find(s => s.id === gap);
  const held = snapshot.signals.some(s => s.id === TLT_MOMENTUM);
  if (!held && !row) return snapshot;
  if (row && row.id !== TLT_MOMENTUM) throw Error("Expected TLT price comparison");
  const missing = missingSignals(snapshot.cutoff).find(s => s.id === gap)!;
  const scopes = new Set(old?.instruments ?? []);
  if (row) scopes.delete("TLT");
  else scopes.add("TLT");
  missing.instruments = missing.instruments.filter(fund => scopes.has(fund));
  const rows = row ? [row] : [];
  if (missing.instruments.length) {
    const reason = "Full technical readings are pending for " + missing.instruments.join(", ") + ".";
    rows.push(Object.assign(missing, { reason, summary: reason, limitation: reason }));
  }
  const owns = (s: Signal) => s.id === gap || s.id === TLT_MOMENTUM;
  const pos = snapshot.signals.findIndex(owns);
  const signals = snapshot.signals.filter(s => !owns(s));
  signals.splice(pos < 0 ? signals.length : pos, 0, ...rows);
  const errors = snapshot.collectionErrors.filter(msg => !msg.startsWith(gap + ":"));
  if (missing.instruments.length) errors.push(gap + ": " + rows.at(-1)!.summary);
  const result = { ...snapshot, signals, collectionErrors: errors };
  validateTltMomentum(result);
  return result;
}
