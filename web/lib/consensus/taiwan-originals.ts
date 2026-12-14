import { isDeepStrictEqual } from "node:util";
import {
  equityFunds, originalSignal, replayPublicOriginal, signed,
  type OriginalChange, type OriginalSnapshot,
} from "./public-original-receipt.ts";
import { taiexCloseAt, taiwanObservations, TWSE_SERIES, twseURL, validateTaiwan } from "./taiwan.ts";
import type { Instrument } from "./types.ts";

const spec = TWSE_SERIES[1];

/** Broad total-return index only, over two verified consecutive observations.
 * The Taiwan close is a lower bound on receipt. The feed supplies no publication time. */
export function extractTaiwanReturn(snapshot: OriginalSnapshot, instrument: Instrument): OriginalChange | null {
  try {
    if (instrument !== "MARKET" && !equityFunds.some(fund => fund === instrument)) return null;
    const row = originalSignal(snapshot, spec.id, 7);
    if (!row) return null;
    const { signal, through, receivedAt, sourceHash } = row;
    validateTaiwan(signal);
    const prior = signal.series.at(-2)!, current = signal.series.at(-1)!;
    const value = (current.value / prior.value - 1) * 100;
    if (receivedAt < taiexCloseAt(through) || signal.source.name !== `Taiwan Stock Exchange · ${spec.title}` ||
        signal.source.vintageAt !== undefined || signal.source.approvedAt !== undefined ||
        !Number.isFinite(value) || signal.metrics.at(-1)?.value !== value) return null;
    return { releaseKey: `twse-taiex-return:${instrument}:${through}`, from: prior.date, through,
      receivedAt, releasedAt: null, sourceHash, value, direction: signed(value) };
  } catch { return null; }
}

export async function verifyTaiwanOriginal(root: string, snapshot: OriginalSnapshot, instrument: Instrument): Promise<boolean> {
  try {
    const change = extractTaiwanReturn(snapshot, instrument);
    if (!change) return false;
    const signal = snapshot.signals.find(s => s.id === spec.id)!;
    if (signal.twseDated) {
      const { verifyTaiwanDated } = await import("./taiwan-close-source.ts");
      await verifyTaiwanDated(root, signal, snapshot.cutoff);
      return true;
    }
    if (signal.twseMonthStart) {
      const { verifyTaiwanTurn } = await import("./taiwan-month-source.ts");
      await verifyTaiwanTurn(root, signal, snapshot.cutoff);
      return true;
    }
    const text = await replayPublicOriginal(root, "twse-taiex-return", twseURL(spec), change);
    const native = taiwanObservations(text, spec, change.receivedAt);
    return isDeepStrictEqual(signal.series, native);
  } catch { return false; }
}
