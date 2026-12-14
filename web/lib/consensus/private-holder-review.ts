import {join} from "node:path";
import {digest} from "./history.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

type Row = {fund:string; hits:number; calls:number; up:number; tests:{even:{gain:number}}};
export type HolderCheck = Row[] | null | "review";

// A new report needs the independent reconstruction in verify-tdcc-holders.ts
// before its results may appear on the owner's board.
const verified = "4a3a31d71d29d503cadb645619eca60728074e9e81f3b72a3a4351c5f630f7ad";
export async function holderCheck(root:string):Promise<HolderCheck> {
  const path = join(root,".consensus/private-research/tdcc-weekly-v1/comparison.json");
  const report = await readResearchReceipt<{results:Row[]}>(path);
  if (!report) return null;
  return digest(report)===verified ? report.results : "review";
}

export function renderHolderCheck(rows:HolderCheck) {
  if(!rows)return "";
  const title = '<h2 id="holder-check">ETF holders in Taiwan</h2>';
  if(rows==="review")return title+"<p>Recheck the weekly ownership files and session comparisons.</p>";
  return title+`<section class="holder-check" aria-labelledby="holder-check">
    <p>Faster growth in holder counts failed to predict US direction reliably.
      We checked four pairs of funds tracking the same indexes on 25 dates from May 18 to November 2, 2026.</p>
    <table aria-label="Weekly ownership and next US session">
      <thead><tr><th scope="col">Fund</th><th scope="col">Correct</th><th scope="col">Always up</th><th scope="col">Brier</th></tr></thead>
      <tbody>${rows.map(r=>`<tr><th scope="row">${r.fund==="combined"?"All":r.fund}</th><td>${r.hits} / ${r.calls}</td>
        <td>${r.up} / ${r.calls}</td><td>${(0.25-r.tests.even.gain).toFixed(4)}</td></tr>`).join("")}</tbody>
    </table>
    <p>Lower Brier scores mean smaller probability errors. The pooled score trailed a 50% forecast and the prior session’s direction. No vote changed.</p>
    <details><summary>Why 100 calls count as 25 dates</summary>
      <p>We compared growth over consecutive weeks in Taiwan’s 00646, 00662, 00668 and 00679B.
      The test used the next US session after the week ended and the archive appeared.
      We found no matching local fund for IWM.</p>
      <p>The four US funds can move together. We kept them together in 10,000 resamples, each drawing four-date blocks.
      None cleared all three comparisons. These historical checks earn no training credit.</p>
      <p>Taiwan Depository &amp; Clearing Corporation, 2026, 集保戶股權分散表, dataset 1-5 (11452).
      The data are available under the <a rel="noreferrer" href="https://data.gov.tw/license">Open Government Data License 1.0</a>
      subject to its terms. The Daily Consensus calculated the comparisons.</p>
    </details></section>`;
}
