import { join } from "node:path";
import type { SensitivityStudy } from "./price-sensitivity.ts";
import type { FamilyAdditions } from "./family-additions.ts";
import { featureNames } from "./private-confluence-status.ts";
import { privateStudyPacket } from "./private-study-packet.ts";

export type PrivateAdditions = FamilyAdditions | "review" | null;
type View = FamilyAdditions["views"][number];
type Candidate = View["models"][number];

// Both implementations reproduced these exact forecasts, controls and comparisons.
const pins = {
  "inputs.json": "91fc0cb8a26d8ce3b3189cc71b59b5a51a6dc72bb55756c9e70e5ed9a41be414",
  "predictions.json": "f23748b16b829d891c51cc0cd29846824fb52cca15e0742ff980b785480930b1",
  "comparison.json": "a084c5f1de590731f321b0f414f8e8ae018983fc66a8664e60ddd0db353bcc4d",
};
export async function privateAdditionStatus(root: string): Promise<PrivateAdditions> {
  return privateStudyPacket<FamilyAdditions>(join(root, ".consensus/private-research/family-additions-v1"), pins);
}

const family = { ...featureNames, options: "Options interest", premarket: "Prior premarket", analysts: "Analyst actions", social: "X participation", combined: "All 15 together" };
const reference = { three: "Three inputs", frequency: "Training rate", coin: "Fixed 50%" };
const signed = (n: number) => n === 0 ? "0" : (n > 0 ? "+" : "−") + (Math.abs(n) < 5e-7 ? "&lt;0.000001" : Math.abs(n).toFixed(6));
const tone = (n: number) => n === 0 ? "" : n > 0 ? "add-positive" : "add-negative";
const delta = (m: Candidate) => m.gains.find(g => g.control === "three")!.gain;
const label = (v: View) => v.scope === "all" ? "All funds" : v.scope;
const date = (d: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(d));

function row(m: Candidate, view: View, study: FamilyAdditions, extent: number) {
  const gain = delta(m), wins = m.folds.filter(g => g > 0).length;
  const title = family[m.name];
  const width = (50 * Math.abs(gain) / extent).toFixed(5);
  return `<details class="add-row${m.name === "combined" ? " add-joint" : ""}">
    <summary>
      <span class="add-grid">
        <b>${title}</b>
        <span class="add-track" aria-hidden="true"><i class="${tone(gain)}" style="width:${width}%"></i></span>
        <span class="add-number ${tone(gain)}"><span class="add-sr">Gain </span>${signed(gain)}</span>
        <span class="add-hits">${m.hits} correct</span>
        <span class="add-flips">${m.fixed} fixed · ${m.spoiled} spoiled</span>
        <span class="add-wins">${wins}/${m.folds.length} periods<span class="add-sr"> improved</span></span>
      </span>
    </summary>
    <div class="add-breakdown">
      <div><b>Brier score ${m.brier.toFixed(6)} · ${m.clears ? "Passed" : "Did not pass"}</b>
        <table aria-label="${label(view)} · ${title} against each forecast"><thead><tr>
          <th scope="col">Reference</th><th scope="col">Gain</th><th scope="col">Lower bound</th>
        </tr></thead><tbody>${m.gains.map(g => `<tr><th scope="row">${reference[g.control]}</th>
          <td>${signed(g.gain)}</td><td>${signed(g.lower)}</td></tr>`).join("")}</tbody></table>
        <p>${m.variation ? "All training periods had variation." : "At least one training period lacked variation."}
          Each gain must exceed 0.01 and each adjusted lower bound must be positive.</p>
      </div>
      <div><b>Gain over three inputs in 2024</b>
        <table aria-label="${label(view)} · ${title} in each period"><thead>
          <tr><th scope="col">Dates tested</th><th scope="col">Days fitted</th><th scope="col">Gain</th></tr>
        </thead><tbody>${study.windows.map((w, i) => `<tr><th scope="row">${date(w.first)} – ${date(w.last)}</th>
          <td>${w.trained}</td><td class="${tone(m.folds[i])}">${signed(m.folds[i])}</td></tr>`).join("")}</tbody></table>
      </div>
    </div>
  </details>`;
}

export type SourceSensitivity = SensitivityStudy | null | "review";
export async function privateSensitivityStatus(root: string): Promise<SourceSensitivity> {
  return privateStudyPacket<SensitivityStudy>(join(root, ".consensus/private-research/price-sensitivity-v1"), {
    "comparison.json": "21d4b7bf7b8014ec19514067f1541084d0cd4e3c846535d15c9997c5b303cf37"
  });
}

function joint(view: View) { return view.models.find(model => model.name === "combined")!; }

function sourceComparison(study: SourceSensitivity) {
  if (!study) return "";
  const title = '<h3 id="price-sensitivity">How much does the price source matter?</h3>';
  if (study === "review") return title + "<p>Check the private price comparison before relying on these results.</p>";
  const { original, alternate, sources } = study;
  const initial = original.summary.views[0], second = alternate.summary.views[0];
  const total = (key: keyof Omit<(typeof sources)[number], "fund">) =>
    sources.reduce((sum, group) => sum + group[key], 0);
  const revised = study.predictions.reduce((n, r) => n + r.models.find(m => m.name === "combined")!.changes, 0);
  return `<div class="source-question">${title}
    <p>We ran the same test with daily prices from Trading-Commodity. Only the prior session’s return and the open-to-close outcome could change.
      The 15-input model changed ${revised} of ${second.count} predictions. The outcome changed on ${total("laterChanges")}.</p>
    <table aria-label="Correct directions on later training dates"><thead><tr>
      <th scope="col">Correct out of ${second.count}</th><th scope="col">Original</th><th scope="col">New source</th>
      </tr></thead><tbody>
      <tr><th scope="row">Three inputs</th><td>${initial.controls.find(c => c.name === "three")!.hits}</td><td>${second.controls.find(c => c.name === "three")!.hits}</td></tr>
      <tr><th scope="row">All 15 inputs</th><td>${joint(initial).hits}</td><td>${joint(second).hits}</td></tr>
    </tbody></table>
    <details class="add-reference"><summary>Price checks across ${total("dates")} fund sessions</summary>
      <p>Each ETF has ${sources[0].dates} dates. These counts include the initial fit. An open must be within 3 basis points and a close within 15.
        A basis point is one hundredth of a percentage point.</p>
      <table aria-label="Historical endpoint agreement"><thead><tr><th scope="col">ETF</th><th scope="col">Opens</th><th scope="col">Closes</th>
      <th scope="col">Same direction</th></tr></thead><tbody>
      ${sources.map(s => `<tr><th scope="row">${s.fund}</th><td>${s.withinOpen}</td><td>${s.withinClose}</td><td>${s.dates - s.changes}</td></tr>`).join("")}
      </tbody></table>
      <p>${total("exactOpen")} opens and ${total("exactClose")} closes matched exactly.
        We kept every date in both runs. Historical agreement cannot establish the official exchange opening trade.</p>
    </details>
    <small>Source · trading-commodity.com. Private training study only. Choose a fund to compare each input below.</small>
  </div>`;
}

function matchedModels(view: View, study: SourceSensitivity) {
  if (!study || study === "review") return "";
  const trial = study.alternate.summary.views.find(v => v.scope === view.scope)!;
  const baseline = trial.controls.find(c => c.name === "three")!;
  return `<details class="add-reference source-results"><summary>New source · ${label(view)} · ${joint(trial).hits} of ${trial.count} correct with 15 inputs</summary>
    <p>The three-input model got ${baseline.hits} of ${trial.count} correct with these prices.
      ${trial.models.filter(m => m.clears).length} of ${trial.models.length} tests passed.
      The gains below compare each model to the three-input forecast using the same price source. A positive gain means less error.</p>
    <table aria-label="${label(view)} model sensitivity"><thead>
    <tr><th scope="col">Input added</th><th scope="col">Original gain</th><th scope="col">New gain</th><th scope="col">New hits</th></tr></thead><tbody>
    ${trial.models.map((m, i) => `<tr><th scope="row">${family[m.name]}</th>
      <td class="${tone(delta(view.models[i]))}">${signed(delta(view.models[i]))}</td>
      <td class="${tone(delta(m))}">${signed(delta(m))}</td><td>${m.hits}</td></tr>`).join("")}
    </tbody></table></details>`;
}

function chart(view: View, study: FamilyAdditions, second: SourceSensitivity) {
  const base = view.controls.find(c => c.name === "three")!;
  const extent = Math.max(1, ...view.models.map(m => Math.ceil(Math.abs(delta(m)) * 100))) / 100;
  const separate = view.models.filter(m => m.name !== "combined");
  const improved = separate.filter(m => delta(m) > 0).length;
  return `<div class="add-view" id="add-view-${view.scope}" role="region" aria-label="${label(view)} comparison">
    ${matchedModels(view, second)}
    <p><b>${label(view)} · ${base.hits} of ${view.count} correct with three inputs.</b>
      ${improved} of ${separate.length} individual additions reduced average probability error.
      ${view.models.filter(m => m.clears).length} of ${view.models.length} comparisons passed.</p>
    <figure>
      <figcaption>Gain over three inputs · Positive values mean less error. Open a row for the five periods and three benchmarks.</figcaption>
      <div class="add-grid add-axis" aria-hidden="true"><span>Input added</span>
        <span class="add-scale"><span>−${extent.toFixed(2)}</span><span>0</span><span>+${extent.toFixed(2)}</span></span>
        <span>Gain</span><span>Direction</span><span>Changed calls</span><span>Improved</span></div>
      ${view.models.map(m => row(m, view, study, extent)).join("")}
    </figure>
    <details class="add-reference"><summary>Reference forecasts · ${label(view)}</summary>
      <table aria-label="${label(view)} reference forecasts"><thead><tr><th scope="col">Forecast</th>
        <th scope="col">Correct</th><th scope="col">Brier</th></tr></thead>
        <tbody>${view.controls.map(c => `<tr><th scope="row">${reference[c.name]}</th>
          <td>${c.hits}/${view.count}</td><td>${c.brier.toFixed(6)}</td></tr>`).join("")}</tbody></table>
      <p>Each ETF has its own fit. The training rate is the fraction of up days in the preceding fit.
        A forecast above 50% calls for a higher close than open. Exactly 50% counts as a call for a flat or lower close.</p>
    </details>
  </div>`;
}

export function renderAdditions(study: PrivateAdditions, second: SourceSensitivity = null) {
  if (!study) return "";
  const title = '<h2 id="add-title">Which inputs helped beyond the first three?</h2>';
  if (study === "review") return `<section id="family-additions">${title}<p>Recheck the saved inputs, forecasts and comparisons before using these results.</p></section>`;
  return `<section id="family-additions" aria-labelledby="add-title">${title}
    <p>Each test adds one family to a historical model of rates, liquidity and currencies.
      The final row adds all twelve together. We tested ${study.dates} shared dates per fund in 2024, inside the original training sample.</p>
    ${sourceComparison(second)}
    <fieldset><legend class="add-sr">Choose a fund for the added input comparison</legend>
      ${study.views.map((v, i) => `<input type="radio" name="add-scope" id="add-${v.scope}" aria-controls="add-view-${v.scope}"${!i ? " checked" : ""}><label for="add-${v.scope}">${label(v)}</label>`).join("")}
      ${study.views.map(v => chart(v, study, second)).join("")}
    </fieldset>
    <details class="add-method"><summary>How the comparison works</summary>
      <p>After fitting the first ${study.windows[0].trained} dates, each model predicted the next 20.
        After each period we added those 20 dates to the fit and repeated the test.
        We kept the separate validation and test sets sealed for this analysis.</p>
      <p>Brier score measures average squared probability error. Subtracting the new score from the reference gives the gain.
        Fixed calls turn a miss into a hit. Spoiled calls turn a hit into a miss. The two counts describe direction only.</p>
      <p>We gave each date equal weight and resampled ten-date blocks ${study.draws.toLocaleString("en-US")} times,
        keeping all funds together. The lower bounds account for ${study.tests} comparisons.
        The screen also requires changing inputs and improvement in at least four periods.</p>
      <p>Premarket uses the previous session. X measures participation by authors.
        These historical approximations can contain revisions. Only the separate forward studies can qualify new votes.</p>
    </details>
  </section>`;
}

const panels = ["all", "SPY", "QQQ", "IWM", "DIA", "TLT"].map(scope =>
  `#add-${scope}:checked ~ #add-view-${scope}`).join(",\n");
export const additionStyles = `
.source-question{margin:24px 0;border-block:1px solid #354447;padding:0 0 20px}.source-question>table{max-width:540px}
.source-question h3{font-size:20px;line-height:1.3;letter-spacing:-.02em;scroll-margin-top:18px}
.source-results{margin:16px 0}
#family-additions .source-results table{max-width:670px}
@media(max-width:540px){
  #family-additions .source-results td{font-size:11px;font-variant-numeric:tabular-nums}
  #family-additions .source-results th{font-size:12px;overflow-wrap:anywhere}
}
#family-additions{margin:32px 0;padding-bottom:8px}
#family-additions fieldset{min-width:0;padding:0;border:none;margin:0;display:grid;
  grid-template-columns:repeat(6,minmax(0,1fr));gap:4px}
#family-additions input,.add-sr{position:absolute;width:1px;height:1px;padding:0;clip-path:inset(50%);overflow:hidden;white-space:nowrap}
#family-additions label{display:grid;place-items:center;border:1px solid #354447;min-height:44px;
  font-size:14px;cursor:pointer;border-radius:5px;color:#d2dfdf}
#family-additions label:hover{background:#1d3033}
#family-additions input:checked+label{background:#b8dece;border-color:#b8dece;color:#101a1a;font-weight:700}
#family-additions input:focus-visible+label,#family-additions summary:focus-visible{outline:2px solid #d3e8ff;outline-offset:2px}
.add-view{display:none;grid-column:1/-1;min-width:0}${panels}{display:block}
.add-view figure{margin:16px 0}.add-view figcaption{color:#aebecc;font-size:14px;margin:8px 0}
.add-grid{display:grid;grid-template-columns:154px minmax(0,1fr) 94px 82px 156px 88px;
  gap:12px;align-items:center;text-align:right;line-height:1.4;font-size:14px;letter-spacing:0;font-weight:400}
.add-grid>:first-child{text-align:left}
.add-axis{padding:8px 0 10px 21px;color:#a7bcbc;font-size:13px}
.add-scale{display:grid;grid-template-columns:1fr auto 1fr}.add-scale>:first-child{text-align:left}
.add-track{display:block;position:relative;height:12px;background:#1b292c}
.add-track:after{content:"";position:absolute;left:50%;height:100%;top:0;border-left:1px solid #869a9a}
.add-track i{display:block;position:absolute;height:100%;background:currentColor}
.add-negative{color:#eab17a;right:50%}.add-positive{color:#a2d5bb;left:50%}
.add-row summary{display:grid;grid-template-columns:21px minmax(0,1fr);align-items:center;
  list-style:none;color:#c1cece;min-height:48px;padding:12px 0}
.add-row summary::-webkit-details-marker{display:none}
.add-row summary::before{content:"";width:7px;height:7px;border-right:2px solid #a2d5bb;
  border-bottom:2px solid #a2d5bb;transform:rotate(-45deg);margin-left:3px}
.add-row[open] summary::before{transform:rotate(45deg)}
.add-row summary:hover,.add-row[open] summary{background:#182325}
.add-joint{border-top:2px solid #728986}
.add-breakdown{display:grid;grid-template-columns:1fr 1fr;gap:24px;padding:14px 0 18px;font-size:14px}
.add-breakdown p{margin-bottom:0}.add-reference table{max-width:530px}
#family-additions th,#family-additions td{font-size:14px;line-height:1.35}
#family-additions th{color:#ccd9d9;font-weight:500}
.add-reference summary,.add-method summary{font-size:16px}
@media(max-width:940px){
  .add-grid{grid-template-columns:158px minmax(0,1fr) 86px;gap:4px 12px}
  .add-axis>:nth-child(n+4){display:none}
  .add-hits,.add-wins,.add-flips{font-size:13px;color:#b4c6c6}
  .add-hits{text-align:left}.add-flips{text-align:center}
}
@media(max-width:720px){
  .add-breakdown{grid-template-columns:minmax(0,1fr);gap:16px}
  .add-grid{grid-template-columns:minmax(0,1fr) auto 86px;gap:5px 4px}
  .add-grid b,.add-axis>:first-child{grid-column:1/3}
  .add-scale,.add-track{grid-row:2;grid-column:1/-1}
  .add-hits,.add-wins,.add-flips{font-size:12px}
  .add-axis{font-size:12px}
}
@media(max-width:540px){
  #family-additions fieldset{grid-template-columns:repeat(3,minmax(0,1fr))}
  .add-grid{grid-template-columns:minmax(0,1fr) 84px}
  .add-grid b,.add-axis>:first-child{grid-column:1}
  .add-flips{grid-column:1/-1;grid-row:4;text-align:left}
  .add-row summary{align-items:start}
  .add-row summary:before{margin-top:6px}
  #family-additions th,#family-additions td{font-size:13px;padding:9px 2px}
  .add-grid b{overflow-wrap:anywhere}
}
`;
