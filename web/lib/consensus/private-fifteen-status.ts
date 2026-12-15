import { join } from "node:path";
import {fundCalendarStatus,renderFundCalendarSummary,type CalendarView} from "./private-fund-calendar.ts";
import {privateWalkStatus,renderWalkSummary,type WalkView} from "./private-fifteen-walk.ts";
import { privateStudyPacket } from "./private-study-packet.ts";
import { featureNames, signed } from "./private-confluence-status.ts";
import type { FifteenSummary } from "./fifteen-study.ts";

// Byte hashes for the exact originals independently reconstructed from provider records.
const pins={
  "comparison.json":"a3bd6163c05c383e24b22a37c5041fd52951b88f576eda282fe402d880885640",
  "predictions.json":"85b10aab7b5a8df1fccee73fc194c2bc4890b890fe6b2c2d608b303cfc4eb0a7",
  "inputs.json":"84c063345067e580f7ce0e493c41f009dda3cb3ae6a1373326d0e32970e557b1",
  "interest.json":"557cd1dfcd2d8ff2ae95a75c6e142f31304c19542859097f4875942c5a1aa056",
};
type View=Pick<FifteenSummary,"aggregate"|"results"|"exclusions">&{
  samples:number;
  periods:number[];
  overlap:number;
  walk?:WalkView;
  calendars?:CalendarView;
};
export type PrivateFifteen=View|"review"|null;
type Row=View["results"][number]|View["aggregate"];

export async function privateFifteenStatus(root:string):Promise<PrivateFifteen>{
  const folder=join(root,".consensus/private-research/fifteen-v1");
  const saved=await privateStudyPacket<FifteenSummary>(folder,pins);
  if(!saved||saved==="review")return saved;
  const {aggregate,results,manifest}=saved;
  return {aggregate,results,walk:await privateWalkStatus(root),calendars:await fundCalendarStatus(root),exclusions:saved.exclusions,samples:manifest.eligible,periods:manifest.periods,
    overlap:manifest.edgeMatches!.flat().reduce((n,v)=>n+v,0)};
}

const features={...featureNames,options:"Options open interest",premarket:"Premarket",analysts:"Analyst actions",social:"X participation"};
const names={twelve:"12 inputs",macro:"Three inputs",technicals:"Prior session",prevalence:"Training average",coin:"50% forecast"};
const label=(r:Row)=>"fund" in r?r.fund:"All five";
const date=(t:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",year:"numeric"}).format(new Date(t));
const rate=(hits:number,tests:number)=>(100*hits/tests).toFixed(1)+"%";

function comparison(row:Row,tests:number,up:number){
  return `<div class="checks">
    <div>
      <p><b>${row.hits} of ${tests} correct · ${rate(row.hits,tests)}</b><br>
        ${up} rose and ${tests-up} were flat or down.</p>
      <table class="delta" aria-label="${label(row)} results for 15 inputs and five benchmarks">
        <thead><tr><th scope="col">Inputs</th><th scope="col">Correct</th><th scope="col">Brier</th></tr></thead>
        <tbody><tr><th scope="row">15 inputs</th><td>${row.hits}</td><td>${row.brier.toFixed(5)}</td></tr>
        ${row.controls.map(c=>`<tr><th scope="row">${names[c.control]}</th><td>${c.hits}</td><td>${c.brier.toFixed(5)}</td></tr>`).join("")}
        </tbody></table>
    </div>
    <div>
      <p><b>${row.pass?"Passed the historical test":"Did not pass the historical test"}</b><br>
        Positive gains favor all 15 inputs.</p>
      <table class="delta" aria-label="${label(row)} paired gains and lower bounds">
        <thead><tr><th scope="col">Baseline</th><th scope="col">Gain</th><th scope="col">Lower<br>bound</th></tr></thead>
        <tbody>${row.controls.map(c=>`<tr><th scope="row">${names[c.control]}</th>
          <td>${signed(c.gain)}</td><td>${signed(c.lower)}</td></tr>`).join("")}</tbody></table>
    </div>
    </div>`;
}

function contribution(row:Row,extent:number){
  const impact=row.omissions.map(({name,gain,changes})=>{
    const color=gain>=0?"lower":"higher";
    return `<div class="omission"><b>${features[name]}<span>${changes} direction ${changes===1?"change":"changes"}</span></b>
      <div class="impact" aria-hidden="true"><i class="${color}" style="width:${(50*Math.abs(gain)/extent).toFixed(4)}%"></i></div>
      <strong class="${color}">${signed(gain)}</strong>
      <div class="errors">${(row.brier+gain).toFixed(5)} → ${row.brier.toFixed(5)}</div></div>`;
  }).join("");
  return `<h3>What did each input change?</h3>
    <p>We retrained after removing each input. The count shows how many predictions changed direction.
      Green means that including the input reduced error. The final row removes both inputs from the shared CFTC release.</p>
    <div class="omission scale" aria-hidden="true"><b>Input</b><div><span>−${extent}</span><span>0</span><span>+${extent}</span></div>
    <b>Gain</b><b>Without → with</b></div>${impact}`;
}

export function renderFifteen(data:PrivateFifteen){
  if(!data)return "";
  const heading='<h2 id="fifteen">All 15 families on the same dates</h2>';
  if(data==="review")return heading+"<p>Verify the original inputs, forecasts and results before displaying the comparison.</p>";
  const {results,aggregate,samples,periods,overlap}=data;
  const groups:Row[]=[aggregate,...results], split=results[0].split;
  const extent=Math.ceil(Math.max(...groups.flatMap(r=>r.omissions.map(o=>Math.abs(o.gain))))*100)/100||.01;
  const total=split.test*results.length,up=results.reduce((n,x)=>n+x.testUp,0);
  const labels=groups.map((r,i)=>`<input type="radio" id="ft-${i}" name="ft-fund" aria-controls="ft-breakdown-${i}"${i===0?" checked":""}><label for="ft-${i}">${label(r)}</label>`).join("");
  const details=groups.map((row,i)=>`<section class="cf-plot cf-control" id="ft-breakdown-${i}" aria-label="${label(row)} historical results">
    ${comparison(row,i?split.test:total,i?results[i-1].testUp:up)}
    ${contribution(row,extent)}</section>`).join("");
  return `${renderFundCalendarSummary(data.calendars??null)}${renderWalkSummary(data.walk??null)}<section class="confluence fifteen" aria-labelledby="fifteen">${heading}
    <p><b>${samples} of 398 dates had all 75 readings.</b> We tested the final ${split.test} shared dates from ${date(split.testStarts)} to ${date(split.testEnds)}.
    ${results.filter(r=>r.pass).length} of 5 funds passed. Historical results add no live votes.</p>
    <div class="cf-top">${[["15 inputs",aggregate.brier],["12 inputs",aggregate.controls[0].brier],["50% forecast",aggregate.controls[4].brier]]
      .map(([title,n])=>`<div>${title}<b>${Number(n).toFixed(5)}</b></div>`).join("")}</div>
    <p>Lower Brier error is better. The 15-input model adds the previous premarket return, analyst actions and the share of X authors discussing each ETF. X participation measures attention only.</p>
    <fieldset class="cf-picker"><legend>Compare the fifteen inputs by fund</legend>${labels}${details}</fieldset>
    <details><summary>How we checked the data and scored the forecasts</summary>
      <p>Each ETF used ${split.train} dates to train and ${split.validation} to choose the penalty. Only the final ${split.test} dates count toward scores.
        The event is a regular close above the same day’s open. We refit the 12-input comparison on these same dates.
        Both fits use the change in total options open interest in futures equivalents. The original manager-only DIA measure stayed at zero.
        The three inputs are rates, liquidity and currencies.</p>
      <p>Each comparison needs a gain above 0.01 and a positive lower bound after adjusting for 30 tests.
        We kept the five funds together on each date in 10,000 samples of ten-date blocks.
        Weekly and monthly reports repeat across days. Removing an input is a diagnostic only.</p>
      <p>We excluded ${398-samples} dates. Premarket evidence fell short on ${data.exclusions.premarket}, X participation on ${data.exclusions.social} and both on ${data.exclusions.both}.
        Premarket exclusions by fund were ${results.map(({fund},i)=>fund+" "+data.exclusions.funds[i]).join(", ")}.</p>
      <p>We checked 175 premarket files and ${overlap} overlapping price observations, two analyst archives and the prior session’s X counts.
        Every ETF needed at least ten authors. The X archive uses an assumed UTC date.
        The five periods around changes in coverage contributed ${periods.join(" / ")} dates, split at June 3, 2024, May 6, 2025, November 1, 2025 and March 1, 2026.</p>
      <p>These are historical reconstructions from later records. Some dates appeared in other studies.
        The live model still requires new forecasts recorded before the open.</p>
    </details></section>`;
}
export const fifteenStyles=`
  .fifteen .checks>div{min-width:0}
  .fifteen .cf-plot .checks p{margin-top:10px}
  ${Array.from({length:6},(_,i)=>`#ft-${i}:checked~#ft-breakdown-${i}{display:block}`).join("")}
`;
