import { join } from "node:path";
import type { compareOverseas, overseasDates } from "./international-replay.ts";
import { privateStudyPacket } from "./private-study-packet.ts";

type Comparison = ReturnType<typeof compareOverseas>;
type View = { comparisons: Comparison[]; proof: { coverage: ReturnType<typeof overseasDates>["coverage"]; originals: number } };
export type PrivateOverseas = View | "review" | null;

// These exact files reproduced in the native replay and a separate calculation
// from the source calendars and price controls. Keep all results owner-only.
const pins = {
  "roster.json": "da0a4a4556737b0347962a483d854b608dcde46e3aca0f004a4e5be4b548cf5f",
  "comparison.json": "d5a14ee018bec77aa381b1917a7e1725b28c68343235ab928e0d4961debeced2",
};

export async function privateOverseasStatus(root: string): Promise<PrivateOverseas> {
  const view = await privateStudyPacket<View>(join(root, ".consensus/private-international-replay/v1"), pins);
  if (!view || view === "review") return view;
  return view;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const loss = (n: number) => n.toFixed(6);
const signed = (n: number) => Math.abs(n) < 5e-7 ? "0" : (n > 0 ? "+" : "−") + loss(Math.abs(n));
const date = (s: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" }).format(new Date(s));
const names = { US: "US alone", Foreign: "Overseas alone", Training: "Training rate", Even: "50% forecast" };
const foreign = (r: Comparison) => r.fund === "TLT" ? "German yields" : "Taiwan return";
const score = (r: Comparison) => r.paired.find(item => item.name === "Even")!.improvement;

function chartRow(r: Comparison, extent: number) {
  const gain = score(r);
  return `<div class="abroad-line">
    <b>${r.fund}</b>
    <div class="abroad-track" aria-hidden="true">
      <i class="${gain >= 0 ? "better" : "worse"}" style="width:${(50 * Math.abs(gain) / extent).toFixed(4)}%"></i>
    </div>
    <span class="${gain >= 0 ? "better" : "worse"}">${signed(gain)}</span>
    <span class="abroad-hits">${r.jointCorrect} / ${r.test} correct · ${r.alwaysUp} always up</span>
  </div>`;
}
function details(r: Comparison) {
  const row = (label: string, s: Comparison["us"]) =>
    `<tr><th scope="row">${label}</th><td>${s.correct}/${s.trials}</td><td>${s.alwaysUp}</td><td>${s.neutral}</td></tr>`;
  return `<details><summary>${r.fund} · ${foreign(r)} · ${r.passed ? "Passed" : "Did not pass"}</summary>
    <div class="checks">
      <div><b>Direction calls</b>
      <table aria-label="${r.fund} calls and aligned always-up counts">
        <thead><tr><th scope="col">Input</th><th scope="col">Correct</th><th scope="col">Always<br>up</th><th scope="col">Skipped</th></tr></thead>
        <tbody>${row("Prior US day", r.us)}${row(foreign(r), r.foreign)}
        ${row("Joint model", { correct: r.jointCorrect, trials: r.test, alwaysUp: r.alwaysUp, neutral: 0 })}</tbody>
      </table>
      <p>Each single input skips unchanged readings. Always up uses only the same dates.
        The joint model uses both inputs, including zero changes, and calls up above 50%.</p>
      <b>Fitted weights</b>
      <p>Prior US day ${signed(r.weights[0])} · ${foreign(r)} ${signed(r.weights[1])}.
      Both weights must be positive.</p></div>
      <div><b>Joint Brier score · ${loss(r.brier)}</b>
      <table aria-label="${r.fund} probability error against each benchmark">
        <thead><tr><th scope="col">Baseline</th><th scope="col">Brier</th><th scope="col">Gain</th><th scope="col">Lower<br>bound</th></tr></thead>
        <tbody>${r.paired.map(item => `<tr><th scope="row">${names[item.name]}</th><td>${loss(item.brier)}</td>
          <td>${signed(item.improvement)}</td><td>${signed(item.lower)}</td></tr>`).join("")}</tbody>
      </table>
      <p>Lower scores mean smaller probability errors. Each gain must exceed 0.01 and its lower bound must be positive.
        The bounds account for repeated comparisons and ten-session blocks.</p></div>
    </div></details>`;
}

export function renderOverseas(view: PrivateOverseas) {
  if (!view) return "";
  const title = '<h2 id="overseas-title">Does the overseas session help?</h2>';
  if (view === "review") return `<section id="overseas">${title}<p>Check the saved date list and comparison before using this result.</p></section>`;
  const { comparisons, proof: { coverage: c, originals } } = view;
  const first = comparisons[0], extent = Math.max(.01, ...comparisons.map(r => Math.abs(score(r))));
  const passed = comparisons.filter(x => x.passed).length;
  return `<section id="overseas" aria-labelledby="overseas-title">${title}
    <p><b>${passed} of ${comparisons.length} funds passed.</b> The model combines the last US session with Taiwan’s total return for stocks
      or the prior change in German long yields for TLT. The target is a higher close than open that day.</p>
    <figure><figcaption><b>Change in probability error against a 50% forecast</b><br>
      Gains to the right favor the model. It must gain more than 0.01 against all four benchmarks.</figcaption>
      <div class="abroad-line axis" aria-hidden="true"><div><span>−${extent.toFixed(2)}</span><span>0</span><span>+${extent.toFixed(2)}</span></div>
        <span>Gain</span></div>
      ${comparisons.map(r => chartRow(r, extent)).join("")}
    </figure>
    <p><b>${fmt(c.paired)} dates per fund</b> · ${first.train} for training, ${first.validation} for validation and ${first.test} for testing.
      The test ran from ${date(first.testStarts)} to ${date(first.testEnds)}. Each fund uses the same dates.</p>
    ${comparisons.map(details).join("")}
    <details><summary>Dates, exclusions and sources</summary>
      <p>Of ${fmt(c.openings)} US sessions, ${c.calendar} lacked three full days in sequence inside the study window.
      Of the remaining ${fmt(c.available)}, Taiwan matched ${fmt(c.twMatches)} and both German yields matched ${fmt(c.deMatches)}.
      We excluded ${c.taiwan} dates without Taiwan and ${c.germany} more without Germany. No values carry across closures.</p>
      <p>The ${fmt(originals)} source files cover Taiwan Stock Exchange index records and Deutsche Bundesbank daily yields for 20 and 30 years.
      The Securities and Futures Bureau, Financial Supervisory Commission, Executive Yuan, R.O.C. published the Taiwan data
      under Open Government Data License 1.0. The retained study plan lists the datasets and attribution.
      Kibot provided the US controls. Raw and split-only prices agreed.</p>
      <p>These files were retrieved after the test period. They cannot establish what arrived by 8 a.m. on each historical date.
      The frozen comparison and independent replay are private. This history adds no dates to the forward trials.</p>
    </details>
  </section>`;
}

export const overseasStyles = `
#overseas{scroll-margin-top:22px}
#overseas figure{margin:18px 0;padding:clamp(12px,2.2vw,24px);background:#141d20}
#overseas figcaption{color:#becac9;margin-bottom:15px}
.abroad-line{display:grid;align-items:center;grid-template-columns:3rem minmax(0,1fr) 6rem 16rem;gap:14px;
  padding:10px 0;border-top:1px solid #2b3a3f;font-size:14px}
.abroad-line>span{text-align:right}
.abroad-line.axis{font-size:12px;padding:0 0 6px;border:0;color:#becac9}
.abroad-line.axis div{grid-column:2;display:grid;grid-template-columns:1fr auto 1fr}
.abroad-line.axis div span:last-child{text-align:right}
.abroad-track{height:12px;position:relative;background:#263339}
.abroad-track:before{content:"";position:absolute;left:50%;inset-block:-3px;border-left:1px solid #e8ebe7;z-index:1}
.abroad-track i{position:absolute;inset-block:0}
.abroad-track i.better{left:50%;background:#a2d5bb}
.abroad-track i.worse{right:50%;background:#f3bd85}
.abroad-line .better{color:#a2d5bb}
.abroad-line .worse{color:#f3bd85}
#overseas .checks>*{min-width:0}
#overseas table{font-size:clamp(12px,1.32vw,15px);overflow-wrap:anywhere}
@media(max-width:790px){
  .abroad-line{grid-template-columns:2.4rem minmax(0,1fr) 4.8rem;gap:5px;font-size:13px}
  .abroad-line .abroad-hits{grid-column:1/-1;font-size:12px;text-align:left;color:#becac9}
  .abroad-line.axis{font-size:11px}
}
@media(max-width:390px){
  #overseas table{font-size:11px}
  #overseas td,#overseas th{padding-inline:1.5px}
}`;
