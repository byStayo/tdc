import {resolve} from "node:path";
import {digest} from "./history.ts";
import {readResearchReceipt} from "./research-price-capture.ts";
import {exitCounts,type ExitWindow} from "./exit-comparison.ts";

// Fixed once after two implementations agreed on the original 62-edition cohort.
// Later approved outcomes never change the membership of this dated comparison.
const reviewed="fdb73ea7febd7236ca030bf4fc7780ac6baf35687a4c34c1de7904bb2f756467";
export type PrivateExits=ExitWindow[]|"review"|null;
export async function privateExits(root:string):Promise<PrivateExits> {
  try {
    const report=await readResearchReceipt<{rows:ExitWindow[]}>(resolve(root,
      ".consensus/private-research/archive-prices-v1/verified-exits.json"));
    if (!report) return null;
    return digest(report)===reviewed?report.rows:"review";
  } catch {return "review";}
}

const day=(s:string)=>s.slice(5).replace("-","/");
const unit=(x:number)=>(x/100).toFixed(2);
export function renderExitCheck(report:PrivateExits) {
  if (!report) return "";
  const title='<h2 id="auction-exits">Did the closing auction change the result?</h2>';
  if(report==="review") return title+"<p>Recheck the private closing comparison before using its results.</p>";
  const t=exitCounts(report);
  const group=(label:string,items:ExitWindow[])=>{
    if(!items.length)return "";
    const n=exitCounts(items),largest=Math.max(...items.map(r=>r.maxHundredthsBp));
    return `<details><summary>${label} · ${n.forecasts} forecasts across ${n.windows} windows</summary>
      <p>${n.changed} direction changes. The largest closing difference was ${unit(largest)} basis points.
      ${n.conflictedBasis?n.conflictedBasis+" forecasts include a raw versus split conflict.":"The raw and split records agree within each source."}</p>
      <table aria-label="${label} closing differences">
        <thead><tr><th scope="col">2026 dates</th><th scope="col">Issues</th><th scope="col">Gap (bp)</th><th scope="col">Direction</th></tr></thead>
        <tbody>${items.map(r=>`<tr><th scope="row">${day(r.entry)}${r.entry===r.exit?"":" – "+day(r.exit)}
        <small>${r.horizon}${r.cash?" · dividend":""}</small></th><td>${r.editions}</td>
        <td>${r.exactExit?"Exact":r.maxHundredthsBp===0?"&lt;0.01":unit(r.maxHundredthsBp)}</td>
        <td>${r.change?"Changed":"Same"}</td></tr>`).join("")}</tbody>
      </table></details>`;
  };
  return `<section id="exit-review">${title}
    <small>November 3 to December 11, 2026 · First 62 editions · Private comparison</small>
    <p><strong>${t.changed} direction changes across ${t.windows} trading windows.</strong>
    Several editions covered the same dates. These ${t.forecasts} forecasts were pending at the original review.</p>
    <p>Kibot and Market History agreed on ${t.matchedOpens} opening prices when counted by forecast.
    Both matched the Nasdaq auction close exactly on ${t.matchedCloses} forecasts.
    ${t.within} were within 15 basis points. ${t.cash} included TLT’s dividend.</p>
    ${group("TLT · Full sessions",report.filter(r=>r.fund==="TLT"&&!r.short))}
    ${group("TLT · Includes November 27",report.filter(r=>r.fund==="TLT"&&r.short))}
    ${group("QQQ · Includes November 27",report.filter(r=>r.fund==="QQQ"&&r.short))}
    <p>The gap is the larger difference between the auction and either daily close. One basis point is 0.01%.
    The comparison uses the auction for both the exit and the close before an ex-date.
    Prediction accuracy is a separate test.</p>
    <p>Public results still need authorized independent prices and corrections. ${t.short} forecasts include the early close,
    where both executed auctions need verification. This check adds no training examples or settlements.</p>
    </section>`;
}
