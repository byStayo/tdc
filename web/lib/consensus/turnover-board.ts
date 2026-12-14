import { join } from "node:path";
import { digest } from "./history.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import type { RangeFund } from "./regular-session-range.ts";

type Column = {
  fund: RangeFund; scope: "fund" | "market"; active: number; correct: number;
  control: number; combined: number; trainingBase: number; passed: boolean
};
export type TurnoverBoard = Column[] | "review" | null;

// Both the roster and the scores passed a separate source and arithmetic replay.
// Only expose the aggregate comparison. No inputs, trade times or returns.
export async function privateTurnoverStatus(root: string): Promise<TurnoverBoard> {
  try {
    const dir = join(root, ".consensus/private-option-turnover/v1");
    const results = await readResearchReceipt<{ comparisons: Column[]; reservation: string }>(join(dir, "comparison.json"));
    if (!results) return null;
    const roster = await readResearchReceipt(join(dir, "roster.json"));
    if (!roster || digest(roster) !== results.reservation ||
      digest(results) !== "2b0acc3d79e9ff530df97bc1867968f27025db7ed99725e5d274329a9433a73c")
      return "review";
    return results.comparisons.map(({ fund, scope, active, correct, control, combined, trainingBase, passed }) =>
      ({ fund, scope, active, correct, control, combined, trainingBase, passed }));
  } catch { return "review"; }
}

export function renderTurnover(rows: TurnoverBoard) {
  if (!rows) return "";
  const title = '<h2 id="turnover-title">Did put trading improve the next day’s forecast?</h2>';
  const open = '<section id="turnover" aria-labelledby="turnover-title">' + title;
  if (rows === "review") return open + "<p>Check the original options files and results before using this comparison.</p></section>";
  function table(title: string, part: Column[]) {
    const right = part.reduce((s, r) => s + r.correct, 0), count = part.reduce((s, r) => s + r.active, 0);
    return `<table class="delta"><caption>${title} · ${right} of ${count} directional readings correct</caption>
      <thead><tr><th scope="col">ETF</th><th scope="col">Correct</th><th scope="col">Prior day</th>
      <th scope="col">With puts</th><th scope="col">Up rate</th></tr></thead>
      <tbody>${part.map(r => `<tr><th scope="row">${r.fund}</th><td>${r.correct} / ${r.active}</td>
        <td>${r.control.toFixed(5)}</td><td>${r.combined.toFixed(5)}</td>
        <td>${r.trainingBase.toFixed(5)}</td></tr>`).join("")}</tbody></table>`;
  }
  return open + `<p><strong>${rows.filter(r => r.passed).length} of ${rows.length} comparisons passed.</strong>
    We compared the put share of trading with the put share of outstanding options. The rule looks for a rise when puts trade unusually little and a fall when they trade unusually heavily.</p>
    <p>Correct counts use the rule on its own and omit neutral readings. The other columns show forecast error on all 25 test days per ETF. Lower is better.
    They compare the previous session’s direction, the same model with put trading added, and the training period’s up rate.</p>
    ${table("Each fund’s own options", rows.filter(r => r.scope === "fund"))}
    <details><summary>Compare the four equity funds together</summary>
    ${table("Combined equity reading", rows.filter(r => r.scope === "market"))}
    <p>This second comparison uses the balance of positive and negative readings across the four equity funds. It repeats the equity outcomes from the first table.</p></details>
    <details><summary>Which dates and checks count?</summary>
    <p>May 6 to November 2, 2026 · 75 training sessions, 25 validation and 25 test. A missing SPY date excludes every affected 65-session window. Two archived deliveries agreed on 224 readings per fund.</p>
    <p>The added signal needs a positive coefficient. Brier error must improve by more than 0.01 against the prior day, the training up rate and even odds (0.25). All three lower confidence bounds must be positive.</p>
    <p>The historical files arrived after these dates. These results add no days to the live test and carry no vote.</p></details></section>`;
}
