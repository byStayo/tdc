import { filingProgress, renderFilingProgress, type FiledProgress } from "./private-pair-filings.ts";
import { join } from "node:path";
import { digest } from "./history.ts";
import { pairAvailability, pairFolder, pairPolicy, pairWindow, readPairs } from "./paired-flow-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import type { pairedFlowReview } from "./paired-flow-study.ts";

type Study=Awaited<ReturnType<typeof pairedFlowReview>>;
type Summary=Study["summary"];
type Live=ReturnType<typeof pairAvailability>;
export type PairProgress={history:Summary;filings?:FiledProgress;current:Live|"review"|null}|"review"|null;

// The historical output pin follows a separate Python calculation of every
// model probability. Never show per-date predictions, tape data or source rows.
const reportSeal="63cfc0d507d4d168a0a520c01dbceec1423b3896497e26833bc63417d4e8460c";
export async function privatePairs(root:string,asOf:string):Promise<PairProgress>{
  try{
    const record=await readResearchReceipt<{report:Study;sha256:string}>(join(pairFolder(root),"comparison.json"));
    const source=await readPairs(root,"prelaunch",asOf);
    if(!record&&!source)return null;
    if(!record||!source||record.sha256!==reportSeal||digest(record.report)!==reportSeal||
        record.report.summary.sources!==source.sha256)return "review";
    const key=pairWindow(asOf)?.target;
    const history=record.report.summary;
    const filings=await filingProgress(root,source,asOf);
    try{
      const fresh=key&&await readPairs(root,key,asOf);
      return {history,filings,current:fresh?pairAvailability(fresh,asOf):null};
    }catch{return {history,filings,current:"review"};}
  }catch{return "review";}
}

function latest(value:Live|"review"|null){
  if(!value)return "";
  if(value==="review")return "<p>Check the current flow delivery separately.</p>";
  return `<p>Opening on ${value.day} · ${value.pairs}/5 opposite pairs and ${value.complete}/5 complete sets.
  ETFIQ dates these orders from ${value.orders} to ${value.effective}. This is a coverage check only.</p>`;
}
const plus=(v:number)=>v===0?"0":v<0?"−"+Math.abs(v):"+"+v;
export function renderPairs(value:PairProgress){
  if(!value)return "";
  const header='<h2 id="pair-flows">Did flows into opposite funds help?</h2>';
  if(value==="review")return header+"<p>Recheck the ETFIQ histories and the paired calculation.</p>";
  const {history:s,current}=value;
  const total=s.results.reduce((n,r)=>n+r.hits,0);
  const base=s.results.reduce((n,r)=>n+r.comparisons[0].hits,0);
  const data=s.results.map(r=>{
    const prior=r.comparisons[0],change=r.hits-prior.hits;
    const chart=`<span class="pair-rail" aria-hidden="true"><i style="left:${50+Math.min(0,change)*10}%;width:${Math.abs(change)*10}%"></i></span>`;
    return `<tr><th scope="row">${r.fund}</th><td>${prior.hits}</td><td>${r.hits}</td>
      <td><span class="pair-gap">${chart}<b>${plus(change)}</b></span></td></tr>`;
  }).join("");
  return `<section class="pairs-check" aria-labelledby="pair-flows">${header}
    <p><strong>${total} of ${s.test*s.results.length} correct with flows, ${base} without.</strong>
    Each fund was tested on the same 100 dates from ${s.testFrom} to ${s.last}. ${s.passed} of 5 passed the probability checks.</p>
    <table aria-label="Correct directions for each ETF in 100 sessions"><thead><tr><th scope="col">ETF</th>
    <th scope="col">Prior day</th><th scope="col">With flows</th><th scope="col">Change</th></tr></thead><tbody>${data}</tbody></table>
    <details><summary>See the pairs and probability errors</summary>
      <p>For each benchmark, we compared net creations in a fund targeting twice the daily move
      with those in a fund targeting twice the opposite move. The model already knew whether the ETF rose or fell the previous session.
      Lower Brier scores mean smaller probability errors.</p>
      <table aria-label="Daily benchmark pairs and Brier scores"><thead><tr>
        <th scope="col">ETF</th><th scope="col">+2× / −2×</th><th scope="col">Prior day</th><th scope="col">With flows</th>
        </tr></thead><tbody>${s.results.map((r,i)=>{
          const pair=pairPolicy.pairs[i];
          const link=(ticker:string)=>`<a rel="noreferrer" href="${pairPolicy.page}${ticker.toLowerCase()}">${ticker}</a>`;
          return `<tr><th scope="row">${r.fund}</th><td>${link(pair.long.ticker)} / ${link(pair.inverse.ticker)}</td>
            <td>${r.comparisons[0].brier.toFixed(5)}</td><td>${r.brier.toFixed(5)}</td></tr>`;
        }).join("")}</tbody></table>
      <p>We used 200 dates for training, 60 for model selection and 100 for testing. The histories were collected later.
      A separate check against the five ordinary funds’ own creations had only ${s.counts.original} matched days because
      <a href="https://etfiq.com/funds/qqq" rel="noreferrer">QQQ</a> began in October. We left it unscored.</p>
      <p>Computed by <a href="https://etfiq.com/flows/" rel="noreferrer">ETFIQ</a> · December 15, 2026 review.
      <a href="https://etfiq.com/methodology/flows" rel="noreferrer">How the dates work</a>.
      These histories add no forward dates or votes.</p></details>${renderFilingProgress(value.filings??null)}${latest(current)}</section>`;
}

export const pairStyles=`
  .pairs-check{max-width:78ch}
  .pairs-check table{font-variant-numeric:tabular-nums}
  .pairs-check .pair-gap{display:flex;align-items:center;justify-content:flex-end;gap:.45em}
  .pairs-check .pair-gap b{min-width:2.3ch}
  .pairs-check .pair-rail{position:relative;width:clamp(44px,12vw,130px);height:7px;background:#25343b}
  .pairs-check .pair-rail:after{content:"";position:absolute;left:50%;top:-3px;height:13px;width:1px;background:#e2ebeb}
  .pairs-check .pair-rail i{position:absolute;inset-block:0;background:#e2b370}
  .pairs-check .pair-rail i[style^="left:50%"]{background:#8ad6bf}
  @media(max-width:470px){.pairs-check table{font-size:12px}.pairs-check :is(td,th){padding-inline:1px}}
  @media(max-width:370px){.pairs-check table{font-size:11px}}
`;
