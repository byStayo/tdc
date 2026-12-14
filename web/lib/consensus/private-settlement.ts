import { join } from "node:path";
import { digest } from "./history.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { screenSettlement } from "./settlement-study.ts";

// Sealed after verify-sec-settlements.py reproduced every prediction and bound.
// Displaying a new historical result requires a fresh independent replay.
const seal = "9b926af2d8ec1dc81651c9c041e20690b259a61a2b0c4d54dec2de7f7d26927b";
export type SettlementReview = ReturnType<typeof screenSettlement>["results"] | "review" | null;

export async function settlementReview(root: string): Promise<SettlementReview> {
  const file = join(root, ".consensus/private-research/sec-failures-v1/report.json");
  const report = await readResearchReceipt<ReturnType<typeof screenSettlement>>(file);
  if (!report) return null;
  return digest(report) === seal ? report.results : "review";
}

export function renderSettlement(rows: SettlementReview) {
  if (!rows) return "";
  const title = '<h2 id="settlement-check">SEC settlement balances</h2>';
  if (rows === "review") return title + "<p>Recheck the settlement files and paired outcomes.</p>";
  return title + `<section class="settlement-check">
    <p>Do rising unsettled shares signal a weaker session? We tested 128 mornings from February 2021 to September 2026. No fund beat all three comparisons reliably.</p>
    <table aria-label="Settlement signal checks">
      <thead><tr><th scope="col">Fund</th><th scope="col">Correct</th><th scope="col">Skipped</th><th scope="col">Brier</th></tr></thead>
      <tbody>${rows.map(r => `<tr><th scope="row">${r.scope === "equal" ? "All" : r.scope}</th><td>${r.hits} / ${r.calls}</td>
        <td>${r.labels - r.calls}</td><td>${r.brier.toFixed(4)}</td></tr>`).join("")}</tbody>
    </table>
    <p>Lower Brier scores mean smaller probability errors. A 50% forecast scores 0.2500.
      Unchanged balances skip the direction check and score at 50%.</p>
    <details><summary>How we checked all 640 outcomes</summary>
    <p>We compared each half-month’s median outstanding shares with the previous half.
      A rise predicted a down session and a fall predicted an up session. Balances can reflect several days of unsettled trades.</p>
    <p>We used the first full trading day after the estimated release. Nine dates failed timing checks.
      All 640 included outcomes and their prior sessions matched on raw and split-adjusted prices.
      Two conflicting closes on November 26, 2021 fell outside the test.</p>
    <p>We compared against a 50% forecast, a constant 55% chance of a rise and the prior session’s direction.
      The check kept funds together in each of 10,000 resamples. No vote or live outcome changed.</p>
    </details></section>`;
}
