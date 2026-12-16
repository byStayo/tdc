import { join } from "node:path";
import { digest } from "./history.ts";
import { readResearchReceipt } from "./research-price-capture.ts";

const policy = "616ef907f1ce1e44e4fb6431d541d070dd62531dc5aff2e3b714a565c0ae21f6";
const input = "6ae76767a65130d6e85fc5e757d38b80c6ea9cf64898f3da4a7340750aedc4cc";
const result = "e97baefe58f78b86c9275990a4ca032d9d5009c2f21ea326fa6650bbfbe61949";

type Score = { correct:number; brier:number };
type Fund = Score & { fund:string; start:string; end:string; counts:number[]; controls:Score[]; replicate:boolean; ties:number };
type Report = { policy:string; input:string; promotion:boolean; forwardCredit:number; results:Fund[] };
type Panel = { policy:string; compared:number; rows:unknown[] };
export type GrowthCheck = { quarters:number; sessions:number; funds:Fund[] } | "review" | null;

export async function growthCheck(root:string):Promise<GrowthCheck> {
  const dir = join(root,".consensus/private-research/earnings-surprise-v1");
  const [features,report] = await Promise.all([
    readResearchReceipt<Panel>(join(dir,"features.json")), readResearchReceipt<Report>(join(dir,"result.json")),
  ]);
  if (features===null && report===null) return null;
  // Neither a regenerated summary nor a matching outcome alone authenticates the historical panel.
  if (!report || !features || digest(features)!==input || digest(report)!==result ||
    report.input!==input || report.policy!==policy || features.policy!==policy ||
    report.forwardCredit!==0 || report.promotion!==false) return "review";
  return {quarters:features.compared,sessions:features.rows.length,funds:report.results};
}

export function renderGrowthCheck(data:GrowthCheck):string {
  if (!data) return "";
  const title = '<h2 id="earnings-growth">Does sales growth improve the next day’s forecast?</h2>';
  if (data==="review") return title+"<p>Check both the filing history and the five fund comparisons before using these scores.</p>";
  const {funds} = data;
  const first = funds[0];
  const [train,validation,test] = first.counts;
  const sum = (select:(fund:Fund)=>number) => funds.reduce((n,f)=>n+select(f),0);
  const passed = funds.filter(f=>f.replicate).length;
  const score = (s:Score) => `${s.correct}<br><small>${s.brier.toFixed(6)}</small>`;
  return `${title}
    <p>Adding sales growth gave ${sum(f=>f.correct)} correct calls out of ${(test*funds.length).toLocaleString("en-US")}.
    Profit growth and recent ETF returns alone gave ${sum(f=>f.controls[0].correct)}.
    ${passed} of ${funds.length} funds passed the test. No vote changed.</p>
    <p>Each column shows correct calls on the same ${test} dates and the Brier score below.
    A lower score means less error in the predicted probabilities.</p>
    <table aria-label="Next session forecasts with and without sales growth"><thead>
    <tr><th scope="col">Fund</th><th scope="col">Baseline</th><th scope="col">With sales</th></tr></thead>
    <tbody>${funds.map(f=>`<tr><th scope="row">${f.fund}</th><td>${score(f.controls[0])}</td><td>${score(f)}</td></tr>`).join("")}</tbody></table>
    <details><summary>What counted as new information?</summary>
      <p>We matched ${data.quarters.toLocaleString("en-US")} company quarters against the same quarter a year earlier.
      A company entered the comparison only after its quarterly filing became available. Each forecast used the
      previous five trading sessions and required at least three companies. Growth here measures reported results.
      It cannot tell us whether a company beat analysts’ estimates.</p>
      <p>Of ${data.sessions.toLocaleString("en-US")} historical dates, we fitted the models on ${train}, selected settings on ${validation}
      and tested on ${test} from ${first.start.slice(0,10)} to ${first.end.slice(0,10)}.
      We count an unchanged close from the open as a day without a gain. All five tests share dates.</p>
      <p>Each model must cut probability error by more than 0.01 against all three comparisons and pass the
      direction and statistical checks. This replay adds no forward observations.</p>
      <p>Sources · <a rel="noreferrer" href="https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data">SEC indexes</a>
      and our comparisons of <a rel="noreferrer" href="https://huggingface.co/datasets/ZipLime/earnings-calendar/tree/b8a956f4f956d1706ccf1139a81a2e8f4c899933">ZipLime earnings data</a>
      under <a rel="noreferrer" href="https://www.apache.org/licenses/LICENSE-2.0">Apache 2.0</a>.</p>
    </details>`;
}
