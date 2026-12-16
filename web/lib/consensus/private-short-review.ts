import { join } from "node:path";
import { privateStudyPacket } from "./private-study-packet.ts";

const folder = "private-marketparquet-short-review";
const funds = ["SPY", "QQQ", "IWM", "DIA", "TLT"] as const;
type Match = "regular" | "later" | "both" | "neither";
type Pair = { matches: [Match, Match] };
type Comparison = {
  changed: number;
  originalWithin: number;
  repeatedWithin: number;
  missingListingOpens: string[];
  checks: Record<typeof funds[number], {
    listingClose: boolean;
    controls: { first: Pair; repeat: Pair };
  }>;
};
export type ShortReview = Comparison | "review" | null;

// The two pins are the exact outputs of the fixed offline November 27 replay.
// Only resolve relative paths from a manifest once its byte fingerprint matches.
const seal = "d4ebc5a4a710fead45fe5d04f5cd5aeca57311a013ae9157e8e40dceada9b6b3";
const result = "427552b4495843d45c2f7aa78f7e61a368030932fc9dcdd6fa0cbbfab173e461";
export async function shortReview(root: string): Promise<ShortReview> {
  const base = join(root, ".consensus");
  const entries = await privateStudyPacket<Record<string, string>>(join(base, folder),
    { "originals.json": seal }, "originals.json");
  if (!entries || entries === "review") return entries;
  const path = folder + "/comparison.json";
  return privateStudyPacket<Comparison>(base, { ...entries, [path]: result }, path);
}

export function renderShortReview(report?: ShortReview) {
  if (!report) return "";
  const title = "November 27 · Which close did the files match?";
  if (report === "review") return `<p>${title} The saved comparison needs review.</p>`;
  const label = { regular: "1 pm", later: "4 pm", both: "Both", neither: "Neither" };
  const pair = (p: Pair) => p.matches.map(m => label[m]).join(" / ");
  const matched = funds.filter(f => report.checks[f].listingClose).length;
  const missing = funds.filter(f => report.missingListingOpens.includes(f)).join(" and ");
  return `<details id="short-close-check"><summary>${title}</summary>
    <p>Trading ended at 1 pm in New York. We checked the final minute of each period for the four equity funds
      and the final hour for TLT. Each cell shows which period matched the Kibot close in each file,
      raw first and split-adjusted second.</p>
    <table aria-label="Matching end times on November 27, 2026">
      <thead><tr><th scope="col">ETF</th><th scope="col">First check</th><th scope="col">Dec 15 check</th></tr></thead>
      <tbody>${funds.map(f => {
        const { first, repeat } = report.checks[f].controls;
        return `<tr><th scope="row">${f}</th><td>${pair(first)}</td><td>${pair(repeat)}</td></tr>`;
      }).join("")}</tbody>
    </table>
    <p>${report.changed} of 10 files changed. Equal prices alone cannot establish the time of a trade.</p>
    <p>MarketParquet matched ${matched} of 5 listing closes. Its sample passed both vendors’ daily comparisons for
      ${report.originalWithin} funds initially and ${report.repeatedWithin} on repeat. We still need the final
      ${missing} opening records and correction history. This private sample settles no forecasts.</p>
  </details>`;
}
