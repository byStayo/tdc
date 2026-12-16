import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { privateStudyPacket } from "./private-study-packet.ts";

type Row = {
  fund: string; fields: number; splitMatches: number; contractOpens: number; contractCloses: number;
  exAfterFirstSession: number; sameAdjustmentAcrossExDate: number;
  current: number; currentStepMatches: number; earlier: number; earlierStepMatches: number;
};
type Packet = { data: { reports: Row[] }; files: Record<string,string> };
export type WeeklyAdjustments = Row[] | "review" | null;
const file = "private-research/weekly-adjustments-2026-12-15.json";
const seal = "3ae4f0f11b4d108345c581d3b1f4442209f51559268fd1579572fe72bbd950a6";

export async function weeklyAdjustments(root: string): Promise<WeeklyAdjustments> {
  const base = join(root, ".consensus");
  try {
    if (!(await lstat(join(base, "private-research"))).isDirectory()) return "review";
    await lstat(join(base, file));
  } catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : "review"; }
  // Read paths only from the exact, independently replayed comparison.
  const packet = await privateStudyPacket<Packet>(base, { [file]: seal }, file);
  if (!packet || packet === "review") return "review";
  const result = await privateStudyPacket<Packet>(base, { ...packet.files, [file]: seal }, file);
  return result && result !== "review" ? result.data.reports : "review";
}

export function renderWeeklyAdjustments(rows?: WeeklyAdjustments) {
  if (!rows) return "";
  if (rows === "review") return "<p>The December 15 dividend check needs review.</p>";
  const sum = (f: (row: Row) => number) => rows.reduce((n, row) => n + f(row), 0);
  const fields = sum(r => r.fields);
  const matches = (row: Row) => row.contractOpens + row.contractCloses;
  return `<details id="weekly-comparison"><summary>Why do we adjust daily prices ourselves?</summary>
    <p id="weekly-adjustments">SentiSense’s weekly prices before dividends matched ${sum(r => r.splitMatches)} of ${fields}
    daily opening and closing prices. Its dividend-adjusted chart matched our calculation on
    ${sum(matches)} of ${fields}. We keep the issuer payments separate.</p>
    <table aria-label="Dividend checks through December 15, 2026">
      <thead><tr><th scope="col">ETF</th><th scope="col">Payments reflected</th><th scope="col">Adjusted prices matched</th></tr></thead>
      <tbody>${rows.map(r => `<tr><th scope="row">${r.fund}</th>
        <td>${r.currentStepMatches+r.earlierStepMatches} / ${r.current+r.earlier}</td>
        <td>${matches(r)} / ${r.fields}</td></tr>`).join("")}</tbody>
    </table>
    <p>In ${sum(r => r.sameAdjustmentAcrossExDate)} of ${sum(r => r.exAfterFirstSession)} weeks when a fund went
    ex-dividend after the first session, the chart applied one adjustment to both ends of the week.
    On December 15, IWM went ex-dividend. A position carried from Monday earned the payment.
    A position opened on Tuesday did not.</p>
    <p>We checked 50 weeks per fund, including the week in progress, and tested an extra December 2025
    payment per fund. The adjusted SPY chart ended December 14. The others ended December 15.
    This comparison changes no forecast scores.</p>
  </details>`;
}
