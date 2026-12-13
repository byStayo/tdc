import {join} from "node:path";
import {digest} from "./history.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {rangeInstant} from "./regular-session-range.ts";
import type {measureInternational} from "./international-equity-study.ts";

// A review covers one historical result, including the exact five deliveries,
// price control hashes, study design, sample splits and recalculated losses.
const verified = "81a32c7b6b432d575061fac490eb990c1aaeee7cdc76ddd43b40f4440e23e2a8";
type Comparison = ReturnType<typeof measureInternational>;
type Record = {originals: {receivedAt: string}[]; comparisons: Comparison[]};
export type InternationalScores = Pick<Comparison, "fund"|"control"|"international"|"improvement"|"researchPass">[];

export async function privateInternationalStatus(root: string, asOf: string): Promise<InternationalScores | null | "review"> {
  const file = join(root,".consensus/private-market-history/prelaunch-international-regular-v1/comparison.json");
  const report = await readResearchReceipt<Record>(file);
  if (!report) return null;
  if (digest(report) !== verified || !rangeInstant(asOf) ||
      report.originals.some(source => source.receivedAt > asOf)) return "review";
  return report.comparisons.map(({fund,control,international,improvement,researchPass}) =>
    ({fund,control,international,improvement,researchPass}));
}
