import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ConfluenceSummary } from "./confluence-study.ts";

const files = {
  "comparison.json":"51440fafddc9c493bf2f86e652466e67105522e0e6be24d0d90f4d3038ad905c",
  "predictions.json":"37b33c8a9895d9024fc0e7888aa9aada5fb106444b48731d0708b8908243ebb1",
  "inputs.json":"8b71e5eaede716fa2de4574944b9a0d493c2396e6ebd65239192de4c75282865",
};
type Display = Pick<ConfluenceSummary,"results"|"average">;
export type PrivateConfluence = Display | "review" | null;

/** Only include the three exact offline originals checked independently in Python. */
export async function privateConfluenceStatus(root:string): Promise<PrivateConfluence> {
  const folder=join(root,".consensus/private-research/confluence-v1");
  try {
    try { if (!(await lstat(folder)).isDirectory()) return "review"; }
    catch (error) { if ((error as NodeJS.ErrnoException).code==="ENOENT") return null; throw error; }
    let result:PrivateConfluence = "review";
    for (const [name,expected] of Object.entries(files)) {
      const file=join(folder,name);
      const info=await lstat(file);
      if (!info.isFile() || (info.mode & 0o077) || !info.size || info.size>4_000_000) return "review";
      const data=await readFile(file);
      if (createHash("sha256").update(data).digest("hex")!==expected) return "review";
      if (name==="comparison.json") {
        const {results,average}=JSON.parse(data.toString("utf8")) as ConfluenceSummary;
        result={results,average};
      }
    }
    return result;
  } catch {return "review";}
}

const controlNames = {
  macro:"Three signals",technicals:"Prior session",prevalence:"Training average",coin:"50% forecast",
};
const featureNames = {
  rates:"Rates",liquidity:"Liquidity",fx:"Currencies",technicals:"Previous session",
  international:"International stocks",institutions:"Institutions",options:"Options",events:"Fed calendar",
  news:"Payroll revisions",capital:"Capital flows",retail:"Household outlook",earnings:"Earnings",
  bothCftc:"Both CFTC inputs",
};
const signed = (value:number) => Math.abs(value)<0.000005?"0":(value<0?"−":"+")+Math.abs(value).toFixed(5);
type Group = Display["average"] | Display["results"][number];
const title = (row:Group)=>"fund" in row ? row.fund : "All five";

function controlPanel(row:Group) {
  return `<details class="cf-control"><summary>${title(row)} · ${row.brier.toFixed(5)}</summary>
    <table class="delta" aria-label="${title(row)} benchmark comparisons">
    <thead><tr><th scope="col">Benchmark</th><th scope="col">Error</th><th scope="col">Gain</th>
    <th scope="col">Lower<br>bound</th></tr></thead><tbody>
    ${row.controls.map(c=>`<tr><th scope="row">${controlNames[c.control]}</th>
      <td>${c.brier.toFixed(5)}</td><td>${signed(c.gain)}</td><td>${signed(c.lower)}</td></tr>`).join("")}
    </tbody></table>
    ${"fund" in row?`<p>${row.hits} of ${row.split.test} calls correct. The fund rose on ${row.testUp} of those dates.</p>`:""}
    </details>`;
}

export function renderConfluence(data:PrivateConfluence) {
  if (!data) return "";
  const heading='<h2 id="confluence">Do more signals help?</h2>';
  if (data==="review") return heading+"<p>Verify the private comparison, its input dates and its predictions before using these scores.</p>";
  const {results,average}=data;
  const groups=[average,...results], passed=results.filter(r=>r.pass).length;
  const extent=Math.ceil(Math.max(...groups.flatMap(r=>r.omissions.map(x=>Math.abs(x.gain))))*100)/100 || 0.01;
  const correct=results.reduce((n,r)=>n+r.hits,0);
  const tests=results.reduce((n,r)=>n+r.split.test,0);
  const flatOrDown=results.reduce((n,r)=>n+r.split.test-r.testUp,0);
  const labels=groups.map((r,i)=>`<input type="radio" id="cf-${i}" name="cf-fund" aria-controls="cf-impact-${i}"${i===0?" checked":""}><label for="cf-${i}">${title(r)}</label>`).join("");
  const plots=groups.map((r,i)=>`<section class="cf-plot" id="cf-impact-${i}" aria-label="${title(r)} contribution">
    <div class="omission scale" aria-hidden="true"><b>Input</b><div><span>−${extent}</span><span>0</span><span>+${extent}</span></div><b>Gain</b><b>Without → with</b></div>
    ${r.omissions.map(({name,gain})=>{
      const color=gain>=0?"lower":"higher", width=50*Math.abs(gain)/extent;
      return `<div class="omission"><b>${featureNames[name]}</b>
        <div class="impact" aria-hidden="true"><i class="${color}" style="width:${width.toFixed(4)}%"></i></div>
        <strong class="${color}">${signed(gain)}</strong>
        <div class="errors">${(gain+r.brier).toFixed(5)} → ${r.brier.toFixed(5)}</div></div>`;
    }).join("")}</section>`).join("");
  return `<section class="confluence" aria-labelledby="confluence">${heading}
    <p>We tested 12 inputs on the same 104 dates for each fund, June 2 to November 2, 2026.
      <b>${passed} of 5 funds passed.</b> The model got ${correct} of ${tests} directions right.
      Predicting flat or down every time got ${flatOrDown} right. These historical tests add no live votes.</p>
    <div class="cf-top">${[["12 inputs",average.brier],["Three inputs",average.controls[0].brier],["50% forecast",average.controls[3].brier]]
      .map(([name,n])=>`<div>${name}<b>${Number(n).toFixed(5)}</b></div>`).join("")}</div>
    <p>Lower Brier error means a better probability forecast. The three inputs are rates, liquidity and currencies.
      The five funds share test dates, so each date has equal weight.</p>
    <details><summary>Compare each fund with all four benchmarks</summary>
      <p>The gain is the drop in error from using all 12 inputs. Each comparison must improve by more than 0.01
      and have a positive lower bound after allowing for shared dates and multiple tests.</p>
      <div class="checks">${groups.map(controlPanel).join("")}</div>
    </details>
    <h3>What happened when we removed one input?</h3>
    <p>Positive values mean the input helped. Each bar compares a fresh fit on the same dates.
      The last row removes institutions and options together because they share one CFTC report.</p>
    <fieldset class="cf-picker"><legend>Choose a fund</legend>${labels}${plots}</fieldset>
    <details><summary>Which data qualified?</summary>
      <p>520 shared dates from January 4, 2024 to November 2, 2026. We used the first 312 for training,
      the next 104 to choose the penalty and the last 104 to score the predictions. Every morning uses an 8 a.m. New York cutoff.
      Repeated weekly and monthly inputs share releases. Historical publication dates include timing estimates.</p>
      <p>The original filings cover 93 of the 100 companies in the fixed equity sample.
      Analyst revisions and premarket data lack the same history. Social data stays current only.</p>
      <p>Private diagnostic using earlier research data. No live holdout was opened.</p>
    </details></section>`;
}

export const confluenceStyles=`
  .cf-top{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;color:#becac9}
  .cf-top div{padding:clamp(5px,1vw,16px);background:#141d20}
  .cf-top b{display:block;font-size:clamp(14px,3.6vw,26px);font-weight:550;letter-spacing:-.03em}
  .cf-picker{border:0;margin:0;padding:0;min-width:0;display:grid;gap:6px;grid-template-columns:repeat(6,minmax(0,1fr))}
  .cf-picker legend,.cf-picker input{position:absolute;clip-path:inset(50%);width:1px;height:1px}
  .cf-picker label{cursor:pointer;text-align:center;background:#182325;padding:11px 4px;font-weight:600}
  .cf-picker input:focus-visible+label{outline:2px solid white;outline-offset:2px}
  .cf-picker input:checked+label{background:#b8dec9;color:#12241a}
  .cf-plot{display:none;grid-column:1/-1;min-width:0}
  @media(max-width:570px){.cf-picker{grid-template-columns:repeat(3,minmax(0,1fr))}}
  ${Array.from({length:6},(_,i)=>`#cf-${i}:checked~#cf-impact-${i}{display:block}`).join("")}
  .confluence h3{margin-top:22px}.confluence>.cf-picker+details{margin-top:15px}
  .confluence .checks{grid-template-columns:repeat(auto-fit,minmax(min(100%,25rem),1fr))}
  .cf-control{min-width:0}
  .cf-control .delta{font-size:clamp(11px,2.6vw,14px)}
  @media(max-width:465px){.cf-top div{font-size:12px;display:flex;flex-direction:column;justify-content:space-between}}
  @media(max-width:335px){.cf-control .delta{font-size:10.5px}.cf-control th:first-child{max-width:55px;overflow-wrap:anywhere}}
`;
