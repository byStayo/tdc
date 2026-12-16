import { calendarReadAt, iSharesOpenings2027, quarter } from "./distribution-schedule.ts";
import { morningWindow, TAPE_PREFIX } from "./morning-tape.ts";
import { rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import type { Snapshot } from "./types.ts";

export type MorningDistribution = {
  fund: RangeFund;
  session: string;
  pay: string;
  retrievedAt: string;
  sha256: string;
  gapAfterCash: number;
};

export function openingEvents(at: string) {
  const window = morningWindow(at);
  if (!window || at < calendarReadAt || at >= window.opensAt) return [];
  const schedule = window.session.startsWith("2027-") ? iSharesOpenings2027 : quarter;
  return schedule.filter(event => event.ex === window.session);
}

export function validateMorningDistributions(view: Pick<Snapshot,
  "cutoff" | "issuedAt" | "signals" | "morningDistributions">) {
  const rows = view.morningDistributions;
  if (rows === undefined) return;
  const window = morningWindow(view.cutoff), events = openingEvents(view.cutoff);
  if (!Array.isArray(rows) || !rows.length || rows.length > events.length || !window ||
      view.cutoff < window.earliest || !rangeInstant(view.issuedAt) ||
      view.issuedAt < view.cutoff || view.issuedAt >= window.opensAt)
    throw Error("Invalid opening distribution window");
  let previous = -1;
  for (const row of rows) {
    const index = events.findIndex(e => e.fund === row.fund && e.ex === row.session && e.pay === row.pay);
    const matching = view.signals.filter(s => s.id === TAPE_PREFIX + row.fund);
    const gap = matching[0]?.metrics[0];
    if (index <= previous || Object.keys(row).sort().join() !== "fund,gapAfterCash,pay,retrievedAt,session,sha256" ||
        typeof row.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(row.sha256) ||
        !rangeInstant(row.retrievedAt) || row.retrievedAt > view.cutoff || newYorkDate(row.retrievedAt) !== row.session ||
        matching.length !== 1 || matching[0].status !== "available" || !gap || gap.date !== row.session ||
        !Number.isFinite(row.gapAfterCash) || row.gapAfterCash < gap.value || row.gapAfterCash >= 100 ||
        Object.is(row.gapAfterCash, -0) || Number(row.gapAfterCash.toFixed(1)) !== row.gapAfterCash)
      throw Error("Unmatched opening distribution comparison");
    previous = index;
  }
}
