import { join } from "node:path";
import type { evaluateHedges } from "./hedge-study.ts";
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

export const verifiedHedgeFiles = {
  "comparison.json": "4583466220d4ab0dae3acd5007a9e5a1fd35df666ec8fff61f2e95d6d5e19d83",
  "predictions.json": "ee0159d9aaafee7a0cf58195fb41a54c6ac00f2c2b4d3c490710f978073691e1",
  "inputs.json": "cbd856f989632269ebcd1495dc24594d5c827c0d0b6a210d67e45da7a570ccee"
};
type HedgeSummary = Awaited<ReturnType<typeof evaluateHedges>>["summary"];
export type PrivateHedges = HedgeSummary["results"] | "review" | null;
export async function privateHedgeStatus(root: string): Promise<PrivateHedges> {
  const item = await privateStudyPacket<HedgeSummary>(join(root, ".consensus/private-tff-hedges/v1"), verifiedHedgeFiles);
  return item && item !== "review" ? item.results : item;
}

const labels = {reported:"Two groups", prevalence:"Training rate", coin:"50% forecast"};
const signed = (value:number) => (value >= 0 ? "+" : "−") + Math.abs(value).toFixed(5);
const tests = {
  groups: {
    id:"futures-test", title:"Does the remaining position help?", name:"three groups",
    description:`The CFTC lists futures positions for dealers, asset managers, leveraged funds and other reporting traders.
      We tested whether the remaining, nonreportable positions improve a forecast using asset managers and leveraged funds.
      The CFTC does not identify who holds the remainder.`,
  },
  hedges: {
    id:"hedge-test", title:"Do options and volatility positions help?", name:"four inputs",
    description:`Starting with the same two groups, we added two weekly changes in leveraged funds’ positions.
      One measures their options exposure in the related futures market. The other measures their net position in VIX futures.
      This second test reuses the same dates and outcomes.`,
  },
};
export function renderFutures(data: PrivateFutures) { return comparison("groups", data); }
export function renderHedges(data: PrivateHedges) { return comparison("hedges", data); }

function comparison(kind: keyof typeof tests, data: PrivateFutures | PrivateHedges) {
  if (!data) return "";
  const {id,title,name,description} = tests[kind];
  const heading = `<h2 id="${id}">${title}</h2>`;
  if (data === "review") return heading + "<p>Check the three private study files against the independent replay before using these results.</p>";
  const passed = data.filter(x=>x.pass).length;
  const total = data.reduce((n,r)=>n+r.split.test,0);
  const hits = data.reduce((n,r)=>n+r.hits,0);
  const baseHits = data.reduce((n,r)=>n+r.controls[0].hits,0);
  return `<section class="confluence futures-test" aria-labelledby="${id}">${heading}
    <p>${description}</p>
    <div class="cf-top"><div>Dates per fund<b>195</b></div><div>Test dates<b>39</b></div><div>Passed<b>${passed} / ${data.length}</b></div></div>
    <h3>Improvement over two groups</h3>
    <p>With ${name}, ${hits} of ${total} directions were correct. The two original groups got ${baseHits} right.
    The test uses the size of probability errors. Bars to the right show lower Brier error. The white line marks the required 0.01 gain.
    Open a fund to see all three comparisons.</p>
    ${data.map(row=>{
      const gain = row.controls[0].gain;
      const span = Math.min(50, Math.abs(gain)*2500);
      const failures = [
        ...("weight" in row && row.weight<=0 ? ["The added group had no positive coefficient."] : []),
        ...(row.controls.some(c=>c.gain<=.01) ? ["The gain did not exceed 0.01 against every reference."] : []),
        ...(row.controls.some(c=>c.lower<=0) ? ["At least one lower bound reached zero or below."] : []),
      ];
      return `<details class="cf-control futures-row"><summary>
        <span>${row.fund}</span><span aria-hidden="true" class="weekly-track"><i style="left:${gain<0?50-span:50}%;width:${span}%" class="${gain<0?"loss":"gain"}"></i></span>
        <span>${signed(gain)}</span><span>${row.hits} / ${row.split.test} correct</span></summary>
        <p>${row.fund} rose on ${row.testUp} of ${row.split.test} test dates. Two groups got ${row.controls[0].hits} right.
        With ${name} the Brier score was ${row.brier.toFixed(5)}. ${failures.join(" ")}</p>
        <table class="delta" aria-label="${row.fund} comparisons with ${name}">
        <thead><tr><th scope="col">Reference</th><th scope="col">Error</th><th scope="col">Gain</th><th scope="col">Lower<br>bound</th></tr></thead>
        <tbody>${row.controls.map(r=>`<tr><th scope="row">${labels[r.control]}</th>
          <td>${r.brier.toFixed(5)}</td><td>${signed(r.gain)}</td><td>${signed(r.lower)}</td></tr>`).join("")}</tbody></table>
      </details>`;
    }).join("")}
    <p>For each fund we required ${kind==="groups"?"a positive coefficient, ":""}a gain above 0.01 against every reference and all three lower bounds above zero.
    We compared the first eligible U.S. session after each weekly release. The final test ran from February 9 to November 2, 2026.
    This historical comparison leaves all prospective votes unchanged.</p></section>`;
}
export const futuresStyles=`
  .futures-row{margin-bottom:7px}
  .futures-row summary{display:grid;grid-template-columns:48px minmax(0,1fr) 80px 122px;align-items:center;gap:8px;cursor:pointer;font-variant-numeric:tabular-nums}
  .futures-row summary span:nth-child(n+3){text-align:right}
  .futures-row summary span:first-child::before{content:"+";color:#a8baba;margin-right:4px}
  .futures-row[open] summary span:first-child::before{content:"−"}
  .weekly-track{display:block;position:relative;background:#253235;height:10px}
  .weekly-track i{position:absolute;top:0;background:#9ed9c9;height:100%}
  .weekly-track i.loss{background:#e1ad94}
  .weekly-track::before,.weekly-track::after{position:absolute;content:"";left:50%;height:100%;border-left:1px solid #97aaad;z-index:1}
  .weekly-track::after{left:75%;border-color:white}
  @media(max-width:560px){
    .futures-row summary{grid-template-columns:auto 1fr auto;font-size:13px;gap:7px}
    .weekly-track{grid-column:1/-1;grid-row:2}
    .futures-row summary span:nth-child(3){text-align:center}
  }
  @media(max-width:340px){.futures-row summary{font-size:12px;gap:4px}}
`;
