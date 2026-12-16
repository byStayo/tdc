import type { HistoryEntry, Horizon, Instrument, Signal, Snapshot } from "./consensus/types.ts";
import type { PerformanceReport } from "./consensus/performance-types.ts";
import { editionTiming } from "./consensus/edition-timing.ts";
import { closingMoves, type ComparisonRow } from "./market-moves.ts";

// The unopened briefing is a projection, never a partially populated Snapshot.
// Include all issued verdicts so switching instrument or horizon stays local.
export function briefingSummary(snapshot: Snapshot, history: HistoryEntry[], moves: ComparisonRow[] = closingMoves(snapshot)) {
  const { id, issuedAt, cutoff, engineVersion, consensus } = snapshot;
  return {
    id, issuedAt, cutoff, engineVersion, consensus,
    moves,
    timing: editionTiming(snapshot, history),
    events: snapshot.catalysts.filter(item => item.kind !== "release")
      .map(({at, dateZone, title}) => ({at, dateZone, title})),
  };
}

// The History tab shows counts by issue, horizon and instrument. Group the
// targets here so it doesn't need a copy of every audit explanation.
export function briefingPerformance({ pending, ...report }: PerformanceReport) {
  const awaiting: Record<string, string[]> = {};
  for (const { snapshotId, horizon, instrument } of pending ?? []) {
    (awaiting[`${snapshotId}/${horizon}`] ??= []).push(instrument);
  }
  return { ...report, awaiting };
}

export async function readEdition(entry: HistoryEntry, request: typeof fetch = fetch): Promise<Snapshot> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  let next: Snapshot;
  try {
    const response = await request(`/consensus/${encodeURIComponent(entry.id)}.json`, {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("This edition could not be loaded.");
    next = (await response.json()) as Snapshot;
  } finally {
    clearTimeout(timer);
  }
  const bytes = new TextEncoder().encode(JSON.stringify(next));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    n => n.toString(16).padStart(2, "0")).join("");
  if (hash !== entry.sha256 || next.id !== entry.id) throw new Error("Edition integrity check failed.");
  return next;
}

// Only legacy issues need the scoring rules in the browser. Verify the
// unmodified archive first, then prepare a separate view using its own engine.
export async function readDisplayEdition(entry: HistoryEntry, request: typeof fetch = fetch) {
  const snapshot = await readEdition(entry, request);
  if (snapshot.consensus) return snapshot;
  const { freezeConsensus } = await import("./consensus/as-issued.ts");
  return freezeConsensus(snapshot);
}

export function issuedOutlook(edition: Pick<Snapshot, "consensus">, instrument: Instrument, horizon: Horizon) {
  const matches = edition.consensus?.filter(item => item.instrument === instrument && item.horizon === horizon);
  if (matches?.length !== 1) throw new Error("Missing or duplicate as-issued consensus");
  return matches[0];
}

// Only the server-to-browser handoff uses columns. Most market series share
// trading days, so send each date once. The publication and API keep Point[].
type DisplaySignal = Omit<Signal, "series"> & { series: [number[], number[]] };
export type DisplayEdition = Omit<Snapshot, "signals"> & { dates: string[]; signals: DisplaySignal[] };

export function packEdition(edition: Snapshot): DisplayEdition {
  const dates: string[] = [];
  const indices = new Map<string, number>();
  function day(date: string) {
    const existing = indices.get(date);
    if (existing !== undefined) return existing;
    const id = dates.length;
    dates.push(date);
    indices.set(date, id);
    return id;
  }
  const signals = edition.signals.map<DisplaySignal>(({ series, ...signal }) => ({
    ...signal, series: [series.map(p => day(p.date)), series.map(p => p.value)],
  }));
  return { ...edition, dates, signals };
}

export function unpackEdition({ signals, dates, ...edition }: DisplayEdition): Snapshot {
  return {
    ...edition,
    signals: signals.map(({ series: [days, values], ...signal }) => ({
      ...signal, series: days.map((day, i) => ({ date: dates[day], value: values[i] })),
    })),
  };
}
