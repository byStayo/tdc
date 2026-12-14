import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";

// SHA-256 of the December 14, 2026 offline projection. A new filing, period,
// amendment or change in the comparison needs review before the table changes.
const reviewed = "075f17c12bb5955de5f8a8e7e23b7cde5ab88fcff039fc713ad05735514afac1";
const run = promisify(execFile);

type Concentration = {
  fund: string; period: string; acceptedAt: string; filed: string; short: boolean;
  form: string; buy: number; sell: number;
};
type Review = {
  funds: Concentration[];
  firstHalf: string;
  secondHalf: string;
  salesGap: string;
  redemptionGap: string;
  netGap: string;
};

export type PrivateFlowReview = Review | null | "review";

export function verifiedFlowReview(raw: string, asOf: string): Review {
  if (createHash("sha256").update(raw).digest("hex") !== reviewed) throw Error("Unreviewed SEC comparison");
  const result = JSON.parse(raw) as Review;
  if (!Number.isFinite(Date.parse(asOf)) || result.funds.some(f => Date.parse(f.acceptedAt) > Date.parse(asOf)))
    throw Error("The filing was not public on this date");
  return result;
}

export async function privateFlowReview(root: string, asOf: string): Promise<PrivateFlowReview> {
  const dir = resolve(root, ".consensus/private-sec-etf-flows/issuer-diagnostic-v1");
  let status;
  try { status = await lstat(dir); }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "review"; }
  if (!status.isDirectory() || status.mode & 0o077) return "review";
  try {
    // No network, no edits, and no individual transactions in the response.
    const { stdout } = await run("python3", ["-B", "scripts/qqq_fiscal_flows.py", "--board"], {
      cwd: root, timeout: 30_000, maxBuffer: 8192, encoding: "utf8",
    });
    return verifiedFlowReview(stdout, asOf);
  } catch { return "review"; }
}

const percent = (bp: number) => (bp / 100).toFixed(2) + "%";
const dollars = (raw: string) => Math.abs(Number(raw)).toLocaleString("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const date = (iso: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
}).format(new Date(iso));

export function renderFlowReview(review: PrivateFlowReview) {
  if (!review) return "";
  const open = '<section id="sec-flows" aria-labelledby="sec-flows-title"><h2 id="sec-flows-title">Who creates and redeems ETF shares?</h2>';
  if (review === "review") return open + "<p>The original filings need review. No new daily flows were added.</p></section>";
  const rows = review.funds.map(f => `<tr><th scope="row">${f.fund}</th>
    <td>${date(f.period)}${f.short ? "<small>Short period</small>" : ""}</td>
    <td>${percent(f.buy)}</td><td>${percent(f.sell)}</td></tr>`).join("");
  const filings = review.funds.map(f =>
    `<li>${f.fund} · ${f.form} filed ${date(f.filed)} · accepted ${date(f.acceptedAt)} UTC</li>`).join("");
  return open + `<p>Each percentage is the share of dollars handled by the three largest firms on that side.
    The firms can differ across the two columns. The reporting periods differ across funds.</p>
    <table class="delta"><caption>Form N-CEN · Item E.2 · Historical comparison</caption>
    <thead><tr><th scope="col">ETF</th><th scope="col">Period end</th>
    <th scope="col">Creations</th><th scope="col">Redemptions</th></tr></thead><tbody>${rows}</tbody></table>
    <p><strong>QQQ needs review.</strong> Its quarterly filings and shareholder report agreed within rounding
    for October 2025 through March 2026. For April through September, quarterly share sales were
    ${dollars(review.salesGap)} higher. Repurchases differed by ${dollars(review.redemptionGap)}.</p>
    <details><summary>Filing dates and checks</summary><ul>${filings}</ul>
    <p>The IWM amendment preserved the fund’s entire ETF section. QQQ’s latest filing covers less than a year.
    The comparison uses original reports reviewed on December 14, 2026.</p>
    <p>Authorized participants transact with a fund. The filings cannot tell us which clients placed an order
    or on which trading day. We keep the discrepancy open and add no daily readings or votes.</p></details></section>`;
}
