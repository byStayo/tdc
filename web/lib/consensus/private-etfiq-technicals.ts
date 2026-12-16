/** Owner-only. The five current readings and the fixed pre-launch test expire independently. */
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {lockedBytes} from "./confluence-inputs.ts";
import {rsiSession,type rsiEvidence} from "./etfiq-rsi-study.ts";
import {savedTechnicals} from "./etfiq-technical-source.ts";
import {technicalPage,trendMethod,type TechnicalRow} from "./etfiq-technicals.ts";
import {regularChartExpiry} from "./regular-chart.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import type {RangeFund} from "./regular-session-range.ts";

// Checked separately by scripts/verify-etfiq-rsi.py. Never read live labels here.
const verified="c29d7cad7b558b630f65dd94420d48ac18c8d5d71926fd8b22d13eb0619271f7";
type Result=ReturnType<typeof rsiEvidence>&{fund:RangeFund};
type Today={session:string;rows:TechnicalRow[]};
export type TechnicalReview={today:Today|"review"|null;study:Result[]|"review"|null};

async function current(root:string,asOf:string){
  const session=priorRegularDay(asOf);
  if(asOf>=regularChartExpiry(session))return null;
  const saved=await savedTechnicals(root,session,asOf);
  return saved?{session,rows:saved.data.readings.map(x=>x.row)}:null;
}

async function history(root:string,asOf:string):Promise<Result[]|null>{
  const file=join(root,".consensus/private-research/etfiq-rsi-v1/score.json");
  const bytes=await lockedBytes(file,verified).catch(error=>{
    if(error.code==="ENOENT")return null;
    throw error;
  });
  if(!bytes)return null;
  const original=await savedTechnicals(root,rsiSession,asOf);
  const score=JSON.parse(bytes.toString("utf8"));
  const method=await readFile(join(root,"docs/ETFIQ_TECHNICALS.md"));
  if(original?.sha256!==score.source||createHash("sha256").update(method).digest("hex")!==score.protocol)
    throw Error("Different historical inputs");
  return score.results;
}

export async function technicalReview(root:string,asOf:string):Promise<TechnicalReview>{
  const today=await current(root,asOf).catch(()=>"review" as const);
  const study=await history(root,asOf).catch(()=>"review" as const);
  return {today,study};
}

export const technicalStyles=`
  #etf-technicals table{font-variant-numeric:tabular-nums}
  #etf-technicals :is(th,td){vertical-align:bottom;padding:10px 4px}
  #etf-technicals caption{text-align:left;color:#becac9;padding-bottom:10px}
  #etf-technicals .trend{font-weight:600;letter-spacing:.14em}
  #etf-technicals .trend span{display:inline-block;text-align:center;width:1.5em}
  #etf-technicals [data-sign="1"]{color:#8ddaba} #etf-technicals [data-sign="-1"]{color:#f5bc97}
  #etf-technicals details{margin-top:16px}
  #etf-technicals summary{font-size:1em;line-height:1.45}
  @media(max-width:540px){
    #etf-technicals :is(th,td){padding-inline:1px}
    #etf-technicals .trend span{width:1.08em}
    #etf-technicals .large{display:none}
    #etf-technicals table{font-size:12px}
  }`;
const trend=(x:number)=>`<span data-sign="${x}" role="img" aria-label="${["bearish","neutral","bullish"][x+1]}">${["↓","–","↑"][x+1]}</span>`;
function todayTable(day:Today){
  const equities=day.rows.filter(r=>r.fund!=="TLT");
  const up=equities.filter(r=>r.bullish>r.bearish).length,down=equities.filter(r=>r.bearish>r.bullish).length;
  const summary=up===down?`Bullish readings led in ${up} equity ETFs and bearish readings led in ${down}.`:
    `${up>down?"Bullish":"Bearish"} indicators led in ${Math.max(up,down)} of 4 equity ETFs.`;
  return `<p>${summary} Each fund has 17 indicators based on the same price history. Together they describe one technical reading.</p>
    <table><caption>ETFIQ · ${day.session} close. The arrows show the 20, 50 and 200-day trends in order.</caption>
    <thead><tr><th scope="col">ETF</th><th scope="col">Bull<span class="large">ish</span></th><th scope="col">Neutral</th>
    <th scope="col">Bear<span class="large">ish</span></th><th scope="col">RSI</th><th scope="col">Trends</th></tr></thead>
    <tbody>${day.rows.map(r=>`<tr><th scope="row"><a href="${technicalPage(r.fund)}">${r.fund}</a></th>
    <td>${r.bullish}</td><td>${r.neutral}</td><td>${r.bearish}</td><td>${r.rsi.toFixed(2)}</td>
    <td class="trend">${[r.short,r.intermediate,r.long].map(trend).join("")}</td></tr>`).join("")}</tbody></table>`;
}
function studyTable(rows:Result[]){
  const passed=rows.filter(r=>r.researchPass).length;
  const decided=rows.reduce((s,r)=>s+r.decided,0);
  const total=rows.reduce((s,r)=>s+r.testDates,0);
  return `<details><summary>Did the relative strength index predict the next session? · ${passed} of 5 passed</summary>
    <p>Historical test from ${rows[0].firstTest} through ${rows[0].lastTest}. An RSI of 55 or above predicted a rise from open to close. At 45 or below it predicted a flat or lower close. It made ${decided} calls and skipped ${total-decided}.</p>
    <table><caption>Correct calls on the same dates. The first 100 sessions set the baseline. Each fund’s baseline predicted a rise.</caption>
    <thead><tr><th scope="col">ETF</th><th scope="col">Calls</th><th scope="col">RSI</th><th scope="col">Baseline</th><th scope="col">Gain</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><th scope="row">${r.fund}</th><td>${r.decided}</td><td>${r.correct}</td><td>${r.fixedCorrect}</td>
    <td>${r.correct>r.fixedCorrect?"+":""}${r.correct-r.fixedCorrect}</td></tr>`).join("")}</tbody></table>
    <p>When we repeated the comparison in blocks of trading days, every fund’s range of plausible gains included zero. This test uses reconstructed history and has no weight in the live forecast.</p></details>`;
}
export function renderTechnicalReview(data?:TechnicalReview){
  if(!data||(!data.today&&!data.study))return "";
  return `<section id="etf-technicals" aria-labelledby="etf-technical-title"><h2 id="etf-technical-title">Technical indicators</h2>
    ${data.today==="review"?"<p>The technical source needs review.</p>":data.today?todayTable(data.today):"<p>No verified reading for the latest close.</p>"}
    ${data.study==="review"?"<p>The historical RSI study needs review.</p>":data.study?studyTable(data.study):""}
    <p><a href="${trendMethod}">ETFIQ methodology</a> · <a href="https://etfiq.com/license/">Data licence</a></p></section>`;
}
