import {join} from "node:path";
import type {scoreIex} from "./iex-study.ts";
import {privateStudyPacket} from "./private-study-packet.ts";

type Result={coverage:{fund:string;eligible:number;missing:string[]}[];
  views:({scope:string}&ReturnType<typeof scoreIex>)[]};
export type IexReport=Result|"review"|null;
export const privateIex=(root:string)=>privateStudyPacket<Result>(join(root,".consensus/private-research/iex-hours-v1"),{
  "comparison.json":"cd4f54e6b165d42fc5a42e5654872ceb7427e7b1e0100ed71913ea0ef07dee15",
  "predictions.json":"1063b74077866e7d268fc78b32ed2e29e0648a10f5e0333a00da6fad6da2c571"
});

export function renderIex(result:IexReport){
  if(!result) return "";
  const title='<h2 id="iex-hours">Did IEX trades improve the forecast?</h2>';
  if(result==="review")return title+"<p>Verify the IEX inputs and stored forecasts.</p>";
  const eligible=result.coverage.reduce((n,r)=>n+r.eligible,0);
  return title+`<section id="iex-results"><small>2024 · Five chronological training periods · Private research</small>
    <p><strong>${eligible} of 825 prior hours available.</strong> For each fund, the test compares the last trade on IEX
    with the volume-weighted average price over the final hour. Only earlier dates went into each fit.</p>
    <table aria-label="IEX training results">
    <thead><tr><th scope="col">ETF</th><th scope="col">Hours</th><th scope="col">Base</th><th scope="col">+ IEX</th><th scope="col">Error change</th></tr></thead>
    <tbody>${result.coverage.map(r=>{
      const view=result.views.find(v=>v.scope===r.fund);
      const base=view?.controls.find(c=>c.name==="technical");
      return `<tr><th scope="row">${r.fund}</th><td>${r.eligible}</td>${view&&base?
        `<td>${base.right}</td><td>${view.right}</td><td>${base.gain<0?"+":"−"}${Math.abs(base.gain).toFixed(5)}</td>`:
        '<td colspan="3">Incomplete</td>'}</tr>`;
    }).join("")}</tbody></table>
    <p>Each score counts correct next-session directions out of 100. The base uses rates, liquidity, currencies and the previous session’s return.
    All four completed tests had higher mean squared probability error after adding IEX. DIA lacked June 3’s final hour,
    so the five-fund test remains incomplete. No vote was added.</p></section>`;
}
