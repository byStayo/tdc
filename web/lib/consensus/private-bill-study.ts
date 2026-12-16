import { join } from "node:path";
import { digest } from "./history.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { billShares } from "./weekly-bill-source.ts";

const policy = "3f901c9c1463ec2d5ab5edcbb69da7629d254aa2530db31db874bb0858b4a34e";
const input = "157d3b7ce6eda7a00962f61cf4965a0d7720d2ea53c020e69030a163d17148d8";
const sealed = "a0dda765840680a5ae2acd04a0e4164c138348a694e0895304f99fcebe3a8fdf";
type Metric = { correct:number; brier:number };
type Row = Metric & {fund:string; start:string; end:string; counts:number[]; controls:Metric[]; replicate:boolean};
type History = {policy:string;input:string;promotion:boolean;forwardCredit:number;results:Row[]};
type Reading = Awaited<ReturnType<typeof billShares>>;
export type BillReview = { history:History | "review" | null; latest:Reading | "review" } | null;

async function compare(root:string):Promise<History | "review" | null> {
  const dir = join(root,".consensus/private-research/retail-bills-v1");
  const [features,report] = await Promise.all([
    readResearchReceipt(join(dir,"features.json")),readResearchReceipt<History>(join(dir,"result.json")),
  ]);
  if (features===null && report===null) return null;
  // The two digests are recorded only after independent XML and model replication.
  if (!report || !features || digest(features)!==input || digest(report)!==sealed ||
      report.policy!==policy || report.input!==input || report.promotion!==false || report.forwardCredit!==0) return "review";
  return report;
}

export async function billReview(root:string,asOf:string):Promise<BillReview> {
  const history = await compare(root).catch(()=>"review" as const);
  const latest = await billShares(root,asOf).catch(()=>"review" as const);
  return history || latest ? {history,latest} : null;
}

function current(data:Reading | "review") {
  if (data==="review") return "<p>Check the latest bill receipts against the auction register.</p>";
  if (!data) return "";
  const stamp = new Date(data.retrievedAt).toLocaleString("en-US",{timeZone:"America/New_York",dateStyle:"medium",timeStyle:"short"});
  return `<p>Retail awards on ${data.date}, checked ${stamp} ET.
   Each comparison uses the geometric mean of the four previous auctions at that term.</p>
   <table aria-label="Retail share of bill awards"><thead><tr><th scope="col">Term</th><th scope="col">Latest</th>
   <th scope="col">Prior four</th></tr></thead><tbody>${data.readings.map(r=>
    `<tr><th scope="row">${r.term.toLowerCase()}</th><td>${r.percent.toFixed(3)}%</td><td>${r.priorGeometricMean.toFixed(3)}%</td></tr>`).join("")}
   </tbody></table>`;
}

function historyText(history:NonNullable<BillReview>["history"]) {
  if (!history) return "";
  if (history==="review") return "<p>Check the sealed features and historical comparison before reading the scores.</p>";
  const rows = history.results;
  const first = rows[0];
  const [train,validation,test] = first.counts;
  const hits = (score:(r:Row)=>number) => rows.reduce((n,r)=>n+score(r),0);
  const checked = rows.filter(r=>r.replicate).length;
  return `<p>Adding the retail share gave ${hits(r=>r.correct)} correct calls out of ${test*rows.length}.
    Prior ETF returns and the size of each offering alone gave ${hits(r=>r.controls[0].correct)}.
    ${checked} of ${rows.length} funds passed the historical test. No vote changed.</p>
    <details><summary>Compare the five funds on ${test} shared dates</summary>
    <p>We matched 1,318 US Treasury auctions, fitted each model on ${train} dates, selected it on ${validation}
      and compared predictions from ${first.start.slice(0,10)} to ${first.end.slice(0,10)}.
      Lower Brier scores mean smaller probability errors.</p>
    <table aria-label="Error with and without Treasury retail awards"><thead><tr>
      <th scope="col">Fund</th><th scope="col">Base</th><th scope="col">With retail</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><th scope="row">${r.fund}</th><td>${r.controls[0].brier.toFixed(5)}</td>
      <td>${r.brier.toFixed(5)}</td></tr>`).join("")}</tbody></table>
    <p>Only an improvement of more than 0.01 over all three comparisons can pass.
    The dates overlap across funds. This replay adds no forward observations.</p></details>`;
}

export function renderBillReview(data:BillReview) {
  if (!data) return "";
  return `<h2 id="retail-bills">Retail demand for Treasury bills</h2>
    <section aria-labelledby="retail-bills">${current(data.latest)}${historyText(data.history)}
    <p>Source · <a rel="noreferrer" href="https://www.treasurydirect.gov/auctions/announcements-data-results/">US Treasury</a>.
    Retail awards can include reinvestments. They do not measure ETF purchases or sales.</p></section>`;
}
