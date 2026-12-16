import { join } from "node:path";
import { digest } from "./history.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

type Row = { fund:string; correct:number; brier:number; targets:number; against:{correct:number; brier:number}[] };
type Report = { dates:number; results:Row[]; losses:{brier:number}[] };
export type TxoCheck = Report | "review" | null;

// Compare only the set independently verified by verify-txo-turnover.py.
// Include all original receipts, including the ten dates without a new file.
export async function txoCheck(root: string): Promise<TxoCheck> {
  const dir = join(root, ".consensus/private-research/txo-turnover-v1");
  const [panel, result] = await Promise.all([
    readResearchReceipt<{ inputs:{date:string}[] }>(join(dir, "panel.json")),
    readResearchReceipt<Report>(join(dir, "result.json")),
  ]);
  if (panel === null && result === null) return null;
  if (!panel || !result || digest(panel) !== "3f6e123ab0550590b2a6145a4bdacc29782d4b7bf8c4882ecc433d7ed6122501" ||
    digest(result) !== "990b08bd5974edf94cb77fda4aac142ebcabb6b2bf99e7cfb8f0fcdf2af08d88") return "review";
  const originals = [];
  for (const {date} of panel.inputs) originals.push(await readResearchReceipt(join(dir, "source", date + ".json")));
  return digest(originals) === "61d0246161b4ac23c5c31c725ffe94764be72f8d71576613bbc5d6207409d888" ? result : "review";
}

export function renderTxo(data: TxoCheck) {
  if (!data) return "";
  const title = '<h2 id="txo-turnover">Taiwan index options</h2>';
  if (data === "review") return title + "<p>Check the dated releases, sealed inputs and private replay.</p>";
  const total = data.results.reduce((n,r) => n + r.targets, 0);
  const base = data.results.reduce((n,r) => n + r.against[0].correct, 0);
  const added = data.results.reduce((n,r) => n + r.correct, 0);
  return title + `<section aria-labelledby="txo-turnover">
    <p>Adding Taiwan options reduced correct calls from ${base} to ${added} out of ${total}.
    The probability error fell for IWM and TLT, but neither improvement cleared the test. No vote changed.</p>
    <details><summary>Compare all five on ${data.dates} shared dates</summary>
      <p>We started with each ETF’s up rate over 60 sessions and adjusted it by five percentage points
      using the previous day’s put trading relative to open interest. The TLT test used the opposite direction.</p>
      <p>Lower Brier scores indicate smaller probability errors. Both columns use the same dates.</p>
      <table aria-label="Error with and without Taiwan options">
        <thead><tr><th scope="col">Fund</th><th scope="col">Base</th><th scope="col">With options</th></tr></thead>
        <tbody>${data.results.map(r => `<tr><th scope="row">${r.fund}</th><td>${r.against[0].brier.toFixed(5)}</td><td>${r.brier.toFixed(5)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><th scope="row">Mean</th><td>${data.losses[1].brier.toFixed(5)}</td><td>${data.losses[0].brier.toFixed(5)}</td></tr></tfoot>
      </table>
      <p>July 8 to October 30, 2026. Ten of 82 files still showed an older date at the cutoff.
      The remaining ${data.dates} mornings are historical comparisons. None counts toward the forward test.</p>
      <p>Source · <a rel="noreferrer" href="https://data.gov.tw/en/datasets/11322">TAIFEX Put/Call Ratio</a>,
      Securities and Futures Bureau, Financial Supervisory Commission, Executive Yuan, R.O.C., 2026.
      <a rel="noreferrer" href="https://data.gov.tw/en/license">OGDL 1.0</a>.
      <a rel="noreferrer" href="https://github.com/Conan-try/Taiwan-number-one">Dated copies</a>.</p>
    </details></section>`;
}
