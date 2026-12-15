import {reviewMonth} from "./etfiq-return-source.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";

import {nativeMonth,renderNativeMonth,type NativeMonth} from "./native-return-review.ts";

type ChartReview=NonNullable<Awaited<ReturnType<typeof reviewMonth>>>;
export type ReturnReview = (ChartReview & {native?:NativeMonth|"review"}) | null | "review";

export async function privateReturnReview(root:string,asOf:string):Promise<ReturnReview>{
  try{
    const charts=await reviewMonth(root,priorRegularDay(asOf),asOf);
    if(!charts || charts.through<"2026-12-14")return charts;
    const native=await nativeMonth(root,charts.through,charts.reference,asOf).catch(()=>"review" as const);
    return {...charts,native};
  }
  catch{return "review";}
}

export const returnStyles=`
  #month-review table {font-variant-numeric:tabular-nums;table-layout:fixed}
  #month-review th,#month-review td {text-align:right;padding:10px 3px}
  #month-review th:first-child {text-align:left;width:17%}
  #month-review th {vertical-align:bottom}
  #month-review td[colspan] {color:#becac9;font-size:.94em}
  #month-review caption {text-align:left;color:#becac9;margin-block:8px}
  #month-review td[data-diff] {color:#f5c892}
  #month-review details {margin-top:14px}
  #month-review summary {font-size:1em;line-height:1.4}
  #month-review p {max-width:76ch}
  @media(max-width:540px){#month-review table {font-size:13px}#month-review td {overflow-wrap:anywhere}}
`;

export function renderReturnReview(report:ReturnReview){
  if(!report)return "";
  const title='<h2 id="month-review-title">Did the dividend adjustment match?</h2>';
  if(report==="review")return '<section id="month-review">'+title+
    '<p>Check the original ETFIQ delivery, price history and distribution receipts before comparing returns.</p></section>';
  const {checks,matched,reviewed}=report;
  const count=checks.filter(c=>!c.missing&&c.matched[0]).length;
  const withCash=checks.filter(c=>!c.missing&&c.cashNearer!==null);
  const improved=withCash.filter(c=>!c.missing&&c.cashNearer).length;
  const cashSummary=withCash.length?`Including cash reduced the difference for ${improved} of ${withCash.length} funds with payments.`:"";
  const cell=(n:number,highlight=false)=>`<td${highlight?" data-diff":""}>${n.toFixed(2)}</td>`;
  const table=(resets:boolean)=>checks.map(row=>{
    const label=`<th scope="row">${row.fund}</th>`;
    if(row.missing)return `<tr>${label}<td colspan="3">Waiting for ${row.missing}</td></tr>`;
    const after=cell(row.errorBp[0],!row.matched[0]);
    if(resets)return `<tr>${label}${after}${cell(row.errorBp[1],!row.matched[1])}${cell(row.errorBp[2],!row.matched[2])}</tr>`;
    return `<tr>${label}<td>${row.exDates.length}</td>${cell(row.withoutCashBp[0])}${after}</tr>`;
  }).join("");
  return `<section id="month-review" aria-labelledby="month-review-title">${title}
    <p>${report.from} to ${report.through} · ${reviewed} of 5 price histories checked</p>
    ${reviewed?`<p><strong>${count} of ${reviewed} fund returns matched.</strong> ${cashSummary}</p>`:
      "<p>The ETFIQ file is ready. The calculation needs verified regular closes and issuer distributions.</p>"}
    <table><caption>Absolute difference from ETFIQ in basis points. Smaller is closer.</caption>
      <thead><tr><th scope="col">ETF</th><th scope="col">Ex-dates</th><th scope="col">No cash</th><th scope="col">With cash</th></tr></thead>
      <tbody>${table(false)}</tbody></table>
    <details id="daily-resets"><summary>Daily resets and matching rules</summary>
      <p>Starting with each ETF’s adjusted closes, compound twice the daily move and twice its opposite.
      These are hypothetical daily resets. The actual leveraged funds have costs and tracking differences.</p>
      <table><caption>Absolute difference in basis points · ${matched} of ${reviewed} matched all three calculations</caption>
      <thead><tr><th scope="col">ETF</th><th scope="col">Fund</th><th scope="col">+2× daily</th><th scope="col">−2× daily</th></tr></thead>
      <tbody>${table(true)}</tbody></table>
      <p>A match requires a gap below 0.005 basis point. The three comparisons share a source.
      They cannot confirm any single opening trade or settle a forecast.</p>
    </details>
    ${renderNativeMonth(report.native)}
    <p><small>Calculated with <a rel="noreferrer" href="https://etfiq.com/methodology/leverage">ETFIQ (etfiq.com)</a>,
    Market History regular closes and issuer distributions.</small></p></section>`;
}
