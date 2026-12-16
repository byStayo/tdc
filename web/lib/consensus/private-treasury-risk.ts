import {join} from "node:path";
import {privateStudyPacket} from "./private-study-packet.ts";
import {issuedYieldMovement} from "./treasury-rate-risk.ts";
import type {scoreFed} from "./fed-expectations-study.ts";
import type {RiskEvent,scoreRisk} from "./treasury-risk-study.ts";
import type {Snapshot} from "./types.ts";

type Row=ReturnType<typeof scoreRisk>;
type Packet={evaluation:{event:RiskEvent;results:Row[]}[]};
export type RateReview={current:ReturnType<typeof issuedYieldMovement>|null;study:Packet|"review"|null};

export async function privateRateReview(root:string,issue:Snapshot):Promise<RateReview>{
  let current=null;
  try{current=issuedYieldMovement(issue);}catch{ /* A late release cannot fill the opening window. */ }
  const study=await privateStudyPacket<Packet>(join(root,".consensus/private-research/treasury-risk-v1"),
    {"score.json":"711f2342d470433f36556422970dc39ddc3533b8eebb983f088f0d6a2bf91057"},"score.json");
  return {current,study};
}

export const riskStyles=`
#treasury-risk .rate-comparison{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.5rem}
#treasury-risk .rate-comparison>div{min-width:0}
#treasury-risk .rate-pair{display:flex;gap:2rem;font-size:13px;color:#becac9}
#treasury-risk .rate-pair b{display:block;font-weight:500;font-size:clamp(24px,4vw,32px);line-height:1.3}
#treasury-risk h3{margin:0 0 4px;line-height:1.3;font-size:17px}
#treasury-risk table{font-size:13px}
#treasury-risk table td{padding:8px 3px}
#treasury-risk .rate-bar{position:relative;display:block;min-width:44px;block-size:8px;background:#253238;border-radius:2px}
#treasury-risk .rate-bar:before{content:"";position:absolute;left:50%;top:-3px;bottom:-3px;width:1px;background:#829a9e}
#treasury-risk .rate-bar i{display:block;position:absolute;top:0;bottom:0;background:#a2d5bb}
#treasury-risk .rate-bar i.down{right:50%;background:#f1b695}
#treasury-risk .rate-bar i.up{left:50%}
#treasury-risk .rate-bar-cell{width:38%;padding-inline:8px}
#treasury-risk tr:last-child th,#treasury-risk tr:last-child td{font-weight:650;color:#f0f3ed}
#treasury-risk details{margin-top:12px}
#treasury-risk summary{font-size:15px}
@media(max-width:800px){#treasury-risk .rate-comparison{grid-template-columns:1fr}}
@media(max-width:380px){#treasury-risk table{font-size:12px}#treasury-risk .rate-pair{gap:1rem}}
`.replaceAll("#treasury-risk",":is(#treasury-risk,#fed-expectations)");

function eventName(event:RiskEvent) {
  return event==="direction"?"Up at the close":"Moved at least 1%";
}
const signed=(n:number)=>(n<0?"−":n>0?"+":"")+Math.abs(n).toFixed(5);
function performanceTable(name:string,rows:Row[],scale:number){
  return `<div><h3>${name}</h3><table aria-label="${name} · change in prediction quality">
    <thead><tr><th scope="col">ETF</th><th scope="col" class="rate-bar-cell">Gain</th><th scope="col">Change</th><th scope="col">Passed</th></tr></thead>
    <tbody>${rows.map(row=>{
      const gain=row.comparisons[0].gain;
      const width=50*Math.abs(gain)/scale;
      return `<tr><th scope="row">${row.scope==="all"?"All":row.scope}</th>
        <td class="rate-bar-cell"><span class="rate-bar" aria-hidden="true"><i class="${gain>=0?"up":"down"}" style="width:${width.toFixed(2)}%"></i></span></td>
        <td>${signed(gain)}</td><td>${row.passed?"Yes":"No"}</td></tr>`;
    }).join("")}</tbody></table></div>`;
}
function detailTable(name:string,rows:Row[]){
  return `<div><h3>${name}</h3><table aria-label="${name} · error and lower bounds">
    <thead><tr><th scope="col">ETF</th><th scope="col">Error</th><th scope="col">Model</th><th scope="col">Frequency</th></tr></thead>
    <tbody>${rows.map(row=>`<tr><th scope="row">${row.scope==="all"?"All":row.scope}</th>
        <td>${row.brier.toFixed(5)}</td>${row.comparisons.map(x=>`<td>${signed(x.lower)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
export function renderRateReview(review?:RateReview){
  if(!review||(!review.study&&!review.current))return "";
  const {study,current}=review;
  const intro=`<section id="treasury-risk"><h2>Do Treasury swings improve ETF forecasts?</h2>`+
    (current ? `<small>Through ${current.through} · 2-, 10- and 30-year Treasury yields</small>
      <div class="rate-pair"><p><b>${current.recentBp.toFixed(2)} bp</b>Last 20 changes</p>
      <p><b>${current.priorBp.toFixed(2)} bp</b>Previous 60</p></div>
      <p>Daily changes in yields, measured by their root mean square. Each maturity has equal weight.
      A basis point is 0.01 percentage points. <a href="${current.source}">Source data</a></p>`:
      "<p>This edition has no complete morning curve for the comparison.</p>");
  if(!study||study==="review")return intro+(study?"<p>Verify the saved historical comparison.</p>":"")+"</section>";
  const rows=study.evaluation.flatMap(s=>s.results);
  const scale=Math.max(.00001,...rows.map(r=>Math.abs(r.comparisons[0].gain)));
  const passes=rows.filter(r=>r.passed).length;
  return intro+`<p><strong>${passes} of ${rows.length} comparisons passed.</strong> The charts show how much the new input reduced mean squared
    probability error. Right of zero is better. Left is worse. Both charts use the same scale.</p>
    <div class="rate-comparison">${study.evaluation.map(r=>performanceTable(eventName(r.event),r.results,scale)).join("")}</div>
    <p>Each ETF had 720 test sessions from December 8, 2023 through November 2, 2026. Both questions use the regular open and close.
    The five-fund result averages the errors for each date. This historical exercise adds no vote.</p>
    <details><summary>How the forecast had to improve</summary>
    <p>The base model uses recent ETF returns and movements in the 10-year yield. The second benchmark is the event’s earlier frequency.
    The new model adds the ratio of recent Treasury volatility to the previous period, on a log scale.</p>
    <p>Error is the new model’s mean squared probability error. The last two columns show lower bounds on its improvement over each benchmark.
    A pass requires an improvement above 0.01 against both, with both lower bounds above zero after correcting for 24 comparisons.</p>
    <div class="rate-comparison">${study.evaluation.map(r=>detailTable(eventName(r.event),r.results)).join("")}</div>
    <p>Each fit used only earlier dates. The study uses historical Treasury files retrieved later, so the original publication times remain unknown.</p></details></section>`;
}

export type FedReview={results:ReturnType<typeof scoreFed>[]}|"review"|null;
export async function privateFedReview(root:string):Promise<FedReview>{
  const study=await privateStudyPacket<{results:ReturnType<typeof scoreFed>[]}>(
    join(root,".consensus/private-research/econ-futures-v1"),{
      "originals.json":"f674515220213a1b596419ed742c7de96f91ba106aa9a483305430a120e13c85",
      "score.json":"8777be66555889d41adf3231d581b0142832458c011ce3770a0dae2b287d7183"
    },"score.json");
  if(!study || study==="review")return study;
  // The dashboard only needs totals, never the historical forecast vectors.
  return {results:study.results};
}

export function renderFedReview(study?:FedReview){
  if(!study)return "";
  const heading='<section id="fed-expectations"><h2>Did Fed expectations improve direction forecasts?</h2>';
  if(study==="review")return heading+"<p>Check both original releases and the historical score before using the result.</p></section>";
  const rows=study.results,all=rows.at(-1)!;
  const count=(v:number)=>v.toLocaleString("en-US");
  const scale=Math.max(.00001,...rows.map(r=>Math.abs(r.comparisons[0].gain)));
  return heading+`<small>Private research · November 2, 2023 to November 2, 2026 · 660 test dates per ETF</small>
    <div class="rate-pair"><p><b>${count(all.comparisons[0].correct)}</b>Correct with ETF history and yields</p>
    <p><b>${count(all.correct)}</b>Correct with Fed expectations added</p></div>
    <p>Both models faced the same ${count(all.targets)} open-to-close moves. ${rows.filter(r=>r.passed).length} of ${rows.length} comparisons passed.
    The test measures how close the forecast probabilities came to the outcomes. The counts above use a 50% cutoff.</p>
    <div class="rate-comparison">${performanceTable("Change in prediction quality",rows,scale)}
      <div><h3>How to read the comparison</h3>
        <p>Right of zero means adding expectations reduced the error. Left means it increased the error.
        The last row gives each ETF equal weight on each date.</p>
        <p>The extra reading tracks a change in the implied Fed target for the same future month. We skipped days without new trading.
        This study adds no vote.</p></div>
    </div>
    <details><summary>Which benchmarks did it have to beat?</summary>
      <div class="rate-comparison">${detailTable("Probability error and lower bounds",rows)}
        <div><p>Error is the new mean squared probability error. Model and Frequency show the lower bounds on improvement against
        recent ETF moves plus two-year yields, and against the earlier share of up days. Both must exceed zero after adjusting for 12 comparisons.</p>
        <p>We left out the preceding exchange day. The historical files arrived later, so we cannot establish when each observation first became available.</p>
        <p>Research data from Diercks, Katz and Wright, <a href="https://econfutures.com/">Kalshi and the Rise of Macro Markets</a> (2026).</p></div>
      </div>
    </details></section>`;
}
