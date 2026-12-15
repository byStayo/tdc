import type { Consensus } from "./consensus/types.ts";

// Describe the recorded decision without recalculating it under today's
// rules. This percentage can only be expressed in groups for equal weights.
export function voteSummary(view: Consensus) {
  const total = view.families.length;
  const voted = view.families.filter(group=>group.score !== null).length;
  const context = view.families.filter(group=>group.score === null && group.available > 0).length;
  const missing = total - voted - context;
  const equal = total > 0 && view.families[0].weight > 0 && view.families.every(group=>group.weight === view.families[0].weight);
  const threshold = view.abstain && equal && view.directionalCoverage !== undefined &&
    view.directionalCoverage < .7 && Math.abs(view.directionalCoverage - voted/total)<1e-8 &&
    view.reasons.includes("Less than 70% of independent families can cast a directional vote for this horizon.")
      ? Math.ceil(7*total/10) : null;
  return {total,voted,context,missing,threshold};
}
