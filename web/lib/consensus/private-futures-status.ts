import { join } from "node:path";
import type { evaluateFutures } from "./futures-study.ts";
import { privateStudyPacket } from "./private-study-packet.ts";

const files={
  "comparison.json":"76218dc26d705c09913e955cc0be58f09b4a87f3963bd30228b422c2ed2dcc28",
  "predictions.json":"b94d19232a53ec2b7c07a82409ce4709ad0ff3b32caff92b3d7072b478a448c4",
  "inputs.json":"469a8bbfcbea866e4793b123880d06efa636fba2278155d12a045e865cdd27ec",
};
type Summary=Awaited<ReturnType<typeof evaluateFutures>>["summary"];
export type PrivateFutures=Summary["results"]|"review"|null;
export async function privateFuturesStatus(root:string):Promise<PrivateFutures>{
  const item=await privateStudyPacket<Summary>(join(root,".consensus/private-tff-accounts"),files);
  return item&&item!=="review"?item.results:item;
}

const labels={reported:"Two groups",prevalence:"Training rate",coin:"50% forecast"};
const signed=(value:number)=>(value>=0?"+":"−")+Math.abs(value).toFixed(5);
export function renderFutures(data:PrivateFutures){
  if(!data)return "";
  const heading='<h2 id="futures-test">Does the remaining position help?</h2>';
  if(data==="review")return heading+"<p>Check the three private futures files against the independent replay before using these results.</p>";
  const passed=data.filter(x=>x.pass).length;
  return `<section class="confluence futures-test" aria-labelledby="futures-test">${heading}
    <p>The CFTC lists futures positions for dealers, asset managers, leveraged funds and other reporting traders.
    We tested whether the remaining, nonreportable positions improve a forecast using asset managers and leveraged funds.
    The CFTC does not identify who holds the remainder.</p>
    <div class="cf-top"><div>Dates per fund<b>195</b></div><div>Test dates<b>39</b></div><div>Passed<b>${passed} / 5</b></div></div>
    <h3>Improvement over two groups</h3>
    <p>Each bar shows the reduction in Brier error. The right edge marks the required 0.01 improvement.
    Open a fund to see the three comparisons.</p>
    ${data.map(row=>{
      const gain=row.controls[0].gain;
      return `<details class="cf-control futures-row"><summary>
        <span>${row.fund}</span><span aria-hidden="true" class="weekly-track"><i style="width:${Math.max(0,Math.min(gain*10000,100))}%"></i></span>
        <span>${signed(gain)}</span><span>${row.hits} / ${row.split.test} correct</span></summary>
        <p>${row.fund} rose on ${row.testUp} of ${row.split.test} test dates. With three groups the Brier score was ${row.brier.toFixed(5)}.
        The added group had a ${row.weight>0?"positive":"negative"} coefficient.</p>
        <table class="delta" aria-label="${row.fund} futures comparisons">
        <thead><tr><th scope="col">Reference</th><th scope="col">Error</th><th scope="col">Gain</th><th scope="col">Lower<br>bound</th></tr></thead>
        <tbody>${row.controls.map(r=>`<tr><th scope="row">${labels[r.control]}</th>
          <td>${r.brier.toFixed(5)}</td><td>${signed(r.gain)}</td><td>${signed(r.lower)}</td></tr>`).join("")}</tbody></table>
      </details>`;
    }).join("")}
    <p>For each fund we required a positive coefficient, a gain above 0.01 against every reference and all three lower bounds above zero.
    We compared the first eligible U.S. session after each weekly release. The final test ran from February 9 to November 2, 2026.
    This historical comparison leaves all prospective votes unchanged.</p></section>`;
}
export const futuresStyles=`
  .futures-row{margin-bottom:7px}
  .futures-row summary{display:grid;grid-template-columns:48px minmax(0,1fr) 80px 122px;align-items:center;gap:8px;cursor:pointer;font-variant-numeric:tabular-nums}
  .futures-row summary span:nth-child(n+3){text-align:right}
  .futures-row summary span:first-child::before{content:"+";color:#a8baba;margin-right:4px}
  .futures-row[open] summary span:first-child::before{content:"−"}
  .weekly-track{display:block;background:#253235;height:10px;border-right:2px solid #becac9}
  .weekly-track i{display:block;background:#aacbe6;height:100%}
  @media(max-width:560px){
    .futures-row summary{grid-template-columns:auto 1fr auto;font-size:13px;gap:7px}
    .weekly-track{grid-column:1/-1;grid-row:2}
    .futures-row summary span:nth-child(3){text-align:center}
  }
  @media(max-width:340px){.futures-row summary{font-size:12px;gap:4px}}
`;
