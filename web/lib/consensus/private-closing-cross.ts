import {join} from "node:path";
import type {crossScores} from "./closing-cross-model.ts";
import {privateStudyPacket} from "./private-study-packet.ts";

type Report={comparisons:ReturnType<typeof crossScores>[]};
export type CrossReview=Report|"review"|null;
// All five deliveries and both price comparisons were independently checked by verify-closing-cross.py.
const pins={
  "DIA.json":"020546deaffa61f31c67263876ff95822a021b46ff21dae4799363c53bf133d7",
  "IWM.json":"3223636cafeac8e20d77e503ce75305c5a9098731d01c45a6cd47a6ff2005538",
  "QQQ.json":"617c9135e37e68b4f963b6db3ea6340d72a67594a676d125f2c59ea5e3dfaee8",
  "SPY.json":"8f0dfebc9c5c3f7262d92ca24ac1997d10c8260a7316f08446e8ae3fcfbb91fe",
  "TLT.json":"cb44ff8a23d8df85aa66a49c696c7e783e88ffb6d597c8511e2b55afc8ba7474",
  "forecasts.json":"9d985e69e7806ff47bda68a639d48e920204b99d2b0c32f7f92daaa5fabe248e",
  "inputs.json":"42fb39ce6a0ddf586ae064210805661ec2b68745f2bc046153ce0bc656381f6c",
  "results.json":"e007def432da4141a450fba5669fba2ff535ca6c6ea7d8382b75053e495be1c2",
};

export function privateCrossReview(root:string):Promise<CrossReview>{
  return privateStudyPacket<Report>(join(root,".consensus/private-research/closing-cross-v1"),pins,"results.json");
}

const signed=(n:number)=>n===0?"0":(n<0?"−":"+")+Math.abs(n);
const points=(n:number)=>(n<0?"−":"+")+Math.abs(n).toFixed(5);
export function renderClosingCross(report?:CrossReview){
  if(!report)return "";
  const title='<h2 id="closing-cross">Did the closing auction help?</h2>';
  if(report==="review")return title+"<p>The saved auction test needs review. Results are withheld.</p>";
  const rows=report.comparisons;
  const improved=rows.filter(r=>r.marketHistory.overall.improvement>0).map(r=>r.fund);
  const agreed=rows.every(r=>!r.different.length);
  const tests=rows[0].marketHistory.overall.n;
  return title+`<section class="cross-check" aria-labelledby="closing-cross">
    <p><strong>${rows.filter(r=>r.canReview).length} of ${rows.length} qualified for a forward test.</strong>
    We added the closing auction price and volume to the prior session’s return.
    ${improved.length?"Probability error fell for "+improved.join(" and ")+".":""}
    Each fund had ${tests} test days from January 2024 through November 2, 2026.</p>
    <p>Each bar shows the change in correct calls against the prior return alone.
    The last column shows how often the fund closed above its open.</p>
    <table class="delta" aria-label="Correct next-day calls with and without auction information">
      <thead><tr><th scope="col">Fund</th><th scope="col">Prior<br>return</th>
      <th scope="col">With<br>auction</th><th scope="col">Change</th><th scope="col">Always<br>up</th></tr></thead>
      <tbody>${rows.map(r=>{
        const {control,augmented,ups}=r.marketHistory.overall;
        const delta=augmented.hits-control.hits;
        const width=Math.min(50,Math.abs(delta)*2);
        return `<tr><th scope="row">${r.fund}${r.coverage==="complete"?"":"*"}</th>
          <td>${control.hits}</td><td>${augmented.hits}</td>
          <td><span class="change"><span aria-hidden="true"><i style="width:${width}%;left:${delta>=0?50:50-width}%;background:${delta>=0?"#a2d5bb":"#f0bd97"}"></i></span>${signed(delta)}</span></td>
          <td>${ups}</td></tr>`;
      }).join("")}</tbody>
    </table>
    <p>* QQQ and TLT lacked the August 20 auction record. We show their results as a separate check.
    All five comparisons exclude the 21 forecasts affected by each missing execution.</p>
    <details><summary>Probability error and reliability by year</summary>
      <p>Positive numbers mean lower Brier error after including the auction.
      Every year and the lower bound from 10,000 resamples of 20-session blocks must show improvement.</p>
      <table class="delta" aria-label="Improvement in Brier score, with lower bound"><thead><tr><th scope="col">Fund</th>
        <th scope="col">2024</th><th scope="col">2025</th><th scope="col">2026</th>
        <th scope="col">Lower<br>bound</th></tr></thead>
        <tbody>${rows.map(r=>`<tr><th scope="row">${r.fund}</th>${r.marketHistory.annual.map(y=>`<td>${points(y.improvement)}</td>`).join("")}
          <td>${points(r.marketHistory.lower)}</td></tr>`).join("")}</tbody></table>
      <p>${agreed?"Market History and Kibot agreed on every tested direction.":""}
      The model refit once per quarter using earlier sessions. These historical records cannot prove when the files would have arrived before the open.</p>
    </details>
  </section>`;
}
