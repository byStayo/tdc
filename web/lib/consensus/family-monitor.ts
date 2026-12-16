import { resolve } from "node:path";
import { asIssuedConsensus } from "./as-issued.ts";
import { directionalPanel } from "./directional-panel.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { occCapturePrecedesOutcome, previousOccSession, validateOccVolumeCapture, type OccVolumeCapture } from "./occ-volume.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { FAMILIES } from "./registry.ts";
import { INSTRUMENTS, type Family, type Instrument, type Snapshot } from "./types.ts";

type PairCount = { instrument: Instrument; family: Family; paired: number; neutral: number;
  directional: number; correct: number; abstained: number };
type Stage = "vote" | "comparison" | "input" | "absent" | "current-only";

export function scopeOf(snapshot: Snapshot, instrument: Instrument) {
  const daily = asIssuedConsensus(snapshot, instrument, "daily");
  const panel = directionalPanel(snapshot, instrument);
  const cells = FAMILIES.map(({ id }) => {
    const signal = daily.families.find(f => f.id === id);
    const reading = panel.find(f => f.id === id);
    if (!signal || !reading || (signal.score !== null) !== (reading.kind === "issued"))
      throw Error("Daily vote cannot be reproduced for " + id + "/" + instrument);
    if (id === "social" && (signal.score !== null || reading.score !== null))
      throw Error("Social may not enter the archived family monitor");
    const stage: Stage = id === "social" ? "current-only" : signal.score !== null ? "vote" :
      reading.score !== null ? "comparison" : signal.available > 0 ? "input" : "absent";
    return { family:id, instrument, stage, available:signal.available, expected:signal.expected,
      matchedOptionPair:reading.rule === "matched-options-volume" };
  });
  return { instrument, cells, voting: cells.filter(c => c.stage === "vote").length,
    measured: cells.filter(c => c.stage === "vote" || c.stage === "comparison").length };
}

// Use one already verified edition and only the eligible, training-prefix counts.
// Never mix pooled market observations into an individual fund or consume test values.
export function familyMonitor(snapshot: Snapshot, pairs: readonly PairCount[]) {
  const scopes = INSTRUMENTS.map(instrument => scopeOf(snapshot, instrument));
  const byCell = new Map(pairs.map(row => [row.family + "/" + row.instrument, row]));
  const expected = (INSTRUMENTS.length - 1) * FAMILIES.length;
  if (pairs.length !== expected || byCell.size !== expected) throw Error("Incomplete or duplicate family counts");
  const slots = new Map<Instrument, number>();
  const rows = FAMILIES.map(({ id }) => {
    const cells = scopes.map(s => {
      const cell = s.cells.find(c => c.family === id)!;
      if (cell.instrument === "MARKET") return { ...cell, replay:null };
      const p = byCell.get(id + "/" + cell.instrument);
      if (!p || ![p.paired, p.directional, p.neutral, p.correct, p.abstained].every(n => Number.isSafeInteger(n) && n >= 0) ||
          p.paired !== p.directional + p.neutral || p.correct > p.directional || (id === "social" && p.paired !== 0))
        throw Error("Invalid eligible counts for " + id + "/" + cell.instrument);
      const eligible = p.paired + p.abstained;
      if (slots.has(cell.instrument) && slots.get(cell.instrument) !== eligible)
        throw Error("Inconsistent eligible daily slots for " + cell.instrument);
      slots.set(cell.instrument, eligible);
      return { ...cell, replay:{ paired:p.paired, directional:p.directional, correct:p.correct } };
    });
    return { family:id, cells };
  });
  return { edition:snapshot.id, issuedAt:snapshot.issuedAt, cutoff:snapshot.cutoff, rows,
    scopes:scopes.map(({ instrument, voting, measured }) => ({ instrument, voting, measured })) };
}

export type FamilyMonitor = ReturnType<typeof familyMonitor>;

// Only the receipt status leaves this method. OCC customer totals cover all
// series. They cannot complete an absent OPRA pair or supply a model input.
export async function privateOptionIntake(root: string, session: string | null, cutoff: string, asOf: string) {
  const entry = session ? exchangeSession(session) : null;
  if (!entry || entry.openAt <= asOf || cutoff > asOf) return null;
  const day = previousOccSession(entry.openAt);
  try {
    const receipt = await readResearchReceipt<OccVolumeCapture>(
      resolve(root, ".consensus/private-occ-volume", day + ".json"));
    if (!receipt) return { day, status:"missing" } as const;
    const capture = validateOccVolumeCapture(receipt,day);
    if (capture.capturedAt > asOf) throw Error("Receipt postdates check");
    const status = occCapturePrecedesOutcome(capture,cutoff,entry.openAt) ? "before_cutoff" : "after_cutoff";
    return { day, status } as const;
  } catch { return { day, status:"review" } as const; }
}
