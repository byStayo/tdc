import { join } from "node:path";
import { lstat } from "node:fs/promises";
import { lockedBytes } from "./confluence-inputs.ts";
import { digest } from "./history.ts";
import type { reviewShared } from "./x-shared-study.ts";

type Review = Awaited<ReturnType<typeof reviewShared>>;
export type SharedProgress = Review["summary"] | "review" | null;
const comparison = "4fad5d935cf009474a9db3353146597ef54f4def603c74db6052287a84bfdb10";
const source = "c2dda3cf02d77c2cc6954a7de28ae5866eec050f313dd62426f7a364a6cb7bd2";

// Require the independent replay's exact input and output. The board has no
// need for keys, per-date predictions, prices, reference signs or outcomes.
export async function readSharedProgress(root: string): Promise<SharedProgress> {
  const path = join(root,".consensus/private-research/x-shared-attention-five-funds-v1");
  try {
    const directory = await lstat(path);
    if (!directory.isDirectory() || directory.mode & 0o077) return "review";
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : "review";
  }
  try {
    await lockedBytes(join(path, "source.json"), source);
    const bytes = await lockedBytes(join(path, "comparison.json"), comparison);
    const saved: {report: Review; sha256: string} = JSON.parse(bytes.toString("utf8"));
    if (saved.sha256 !== digest(saved.report) || saved.report.summary.source !== source) return "review";
    return saved.report.summary;
  } catch { return "review"; }
}

const label = (n: number) => n.toLocaleString("en-US");
export function renderSharedProgress(s: SharedProgress) {
  if (!s) return "";
  const heading = '<h3 id="x-shared">Does splitting a post across funds help?</h3>';
  if (s === "review") return heading + "<p>Check the monthly X records and the independent comparison.</p>";
  const base = s.results.reduce((n,r) => n+r.comparisons[0].hits, 0);
  const hits = s.results.reduce((n,r) => n+r.hits, 0);
  const changes = s.results.map(r => r.comparisons[0].brier-r.brier);
  const span = Math.max(0.00001, ...changes.map(Math.abs));
  const rows = s.results.map((r,i) => {
    const move = changes[i];
    const style = "left:" + (50 + 50*Math.min(0,move)/span) + "%;width:" + 50*Math.abs(move)/span + "%";
    return `<tr><th scope="row">${r.fund}</th><td>${r.comparisons[0].hits}</td><td>${r.hits}</td>
      <td><span class="x-gain"><i aria-hidden="true"><b style="${style}"></b></i>
      ${move > 0 ? "+" : ""}${move.toFixed(5)}</span></td><td>${r.pass ? "Yes" : "No"}</td></tr>`;
  }).join("");
  return `<section aria-labelledby="x-shared" class="x-split">${heading}
    <p><strong>${hits} correct with shared counts, ${base} with the original counts.</strong>
    Each fund was scored on the same ${s.test} dates from ${s.testFrom} to ${s.last}.
    ${s.passed} of 5 passed all probability checks.</p>
    <table aria-label="Correct calls out of 100 and change in probability error"><thead><tr>
      <th scope="col">ETF</th><th scope="col">Raw</th><th scope="col">Split</th><th scope="col">Brier gain</th>
      <th scope="col">Pass</th></tr></thead><tbody>${rows}</tbody></table>
    <p>Positive gain means a smaller forecast error. The first two columns count correct calls out of 100.</p>
    <details><summary>What changed in the count?</summary>
    <p>Across ${label(s.days)} qualifying days we found ${label(s.mentions)} ETF mentions in ${label(s.posts)} posts.
    ${label(s.shared)} posts named multiple funds. A post mentioning both SPY and QQQ adds half a count to each.
    Only days with at least ten reported contributors per fund qualify.</p>
    <p>Both models used the previous session’s direction, mentions, contributor shares and search coverage.
    The second also used the change in attention after splitting shared posts. We used ${s.train} sessions to fit
    each model and ${s.validate} more to choose its penalty. These historical counts contain no text.
    This test supplies no current signal or vote.</p>
    <p>Aggregated from <a rel="noreferrer" href="https://huggingface.co/datasets/twitterapi-io/x-cashtag-mentions-2024-2026">X Cashtag Mentions 2024–2026, TwitterAPI.io</a>,
    <a rel="noreferrer" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</p></details></section>`;
}

export const sharedStyles = `
.x-split {max-width:78ch;margin:30px 0 24px;font-variant-numeric:tabular-nums}
.x-gain {display:inline-grid;grid-template-columns:minmax(48px,130px) 9ch;gap:10px;align-items:center}
.x-gain i {height:8px;background:#314348;position:relative}
.x-gain i:after {content:"";position:absolute;left:50%;top:-2px;height:12px;border-left:1px solid #e9f2ef}
.x-gain b {position:absolute;top:0;height:8px;background:#a6cabd}
.x-gain b:not([style^="left:50%"]) {background:#e5bc72}
@media(max-width:620px){.x-gain{display:block}.x-gain i{display:none}.x-split table{font-size:13px}}
@media(max-width:360px){.x-split :is(th,td){padding-inline:1px;font-size:12px}}
`;
