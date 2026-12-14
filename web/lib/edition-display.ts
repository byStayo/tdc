import type { Signal, Snapshot } from "./consensus/types.ts";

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
