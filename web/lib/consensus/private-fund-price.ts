/** Verified price sensitivity on the original study dates. No raw prices,
 * author data, individual calls or prospective outcomes reach this view. */
import {lstat,readFile} from "node:fs/promises";
import {join} from "node:path";
import {sha} from "./confluence-inputs.ts";
import {privateStudyPacket} from "./private-study-packet.ts";
import {ownerOnly} from "./private-replay-file.ts";
import type {compareScores,replaceSeries} from "./fund-price-sensitivity.ts";
import type {scoreConfidence} from "./fifteen-confidence.ts";
import type {ReaderData} from "./fund-calendar-reader.ts";

const frozenPlan="9180af809035d9865889ed4ea1639755750d86f7dc81201614deb433f51330db";
const pins={
  "DIA-raw.json":"4716906f5cbbf7bfe9c9b2b01debbfb6ef343bb5028df50099427ccf2e3bc6f3",
  "DIA-splits.json":"f2afec8e414e7104023b0ae24acb1954f8f5dd16962c55ab540264363405b35e",
  "IWM-raw.json":"d293cee314eecef67881b4c0724cae04402c68affd8206db43deec5b08b2bc2c",
  "IWM-splits.json":"72d79251382c487de163e063c1bbcd250498bdd6e034cd6caaac219a82baf792",
  "QQQ-raw.json":"6ff2f6ca1c513ff56b6ee4a64d8ef4b7f1d6fc68bf8097e78a704739f10b2664",
  "QQQ-splits.json":"8cb8a3c0091db4d6b77f979765583c80b8b9d6bc60b02190a054c112020affbd",
  "SPY-raw.json":"d6e105898a8c9e095b9abe7636ae1edec3e27ec53fcf902e5941de6757f241b9",
  "SPY-splits.json":"81503d3380ea26659a813fb851d272db9244827fd20ebfd91e5d76d15c9e8b70",
  "TLT-raw.json":"2dff904f44ae2b4b3abb6e7aef34e522590380de47b2901fbb038086d0ec1259",
  "TLT-splits.json":"05d63fdeae647aa8a16b66b698f1942ad0bd462fb106cd28c6353dca0ba630ec",
  "forecast-DIA.json":"20c1ac73d3d57f67c3ba60f86f8ecf4320acd809eb657b712fdc81d74443e84b",
  "forecast-IWM.json":"55899ea8f48fbd82be06694d0c9ff63e429787e0254a6fa7c704d4d041f96662",
  "forecast-QQQ.json":"7199d860fafccbd8ddf022559f68a690b86961ac14c8bf6537f1c2ce39023594",
  "forecast-SPY.json":"31c08ee53eebfe13d476fb2b79f42c44acad933544a38e8f9592eb36ca8e065a",
  "forecast-TLT.json":"2b95b413e1955ecb9e7821a1238b0a63ad1d46257f0090080f949c9dc1d645ac",
  "measurements.json":"d3d042bf850172301e5ff5b706a2f7016358d220d9cd324678c79c2a48938eeb",
  "scores.json":"186c404da0ba3553ad0f53a1349823db12b44c12f9ebd38714c44a0613d3f8e6",
  "sources.json":"1538ee0d87bfcdbe2af25eebd637cc2bcd6bc3cf55338a18c5d80f246b8a1d48",
};
type Score=ReturnType<typeof compareScores>;
type Evidence=ReturnType<typeof replaceSeries>["evidence"];
type ConfidenceRow={fund:string;summary:ReturnType<typeof scoreConfidence>["summary"]};
type Confidence=ConfidenceRow[]|"review"|null;

async function reliability(root:string,prices:Score[]):Promise<Confidence>{
  const folder=join(root,".consensus/private-research/fifteen-confidence-v1");
  const evidence=await privateStudyPacket<{results:ConfidenceRow[]}>(folder,
    {"results.json":"b36a774615668ad04802320cbdd2dba6a4047fbd30966e23d77ce7e58f880903"},"results.json");
  if(!evidence||evidence==="review")return evidence;
  try{
    if(!ownerOnly(await lstat(folder))||
      sha(await readFile(join(root,"docs/FIFTEEN_CONFIDENCE.md")))!=="e7fa04e7ba0a083520a3bf7179014d00ad64ba7e8ab054a629edb35ea82aa0e6"||
      evidence.results.some(({fund,summary},i)=>fund!==prices[i].fund||summary.n!==prices[i].n||
        summary.methods.some(({raw},j)=>raw.brier!==prices[i].fits[j].original.brier)))return "review";
    return evidence.results.map(({fund,summary})=>({fund,summary}));
  }catch{return "review";}
}

function reliabilityText(source:Confidence,i:number){
  if(!source)return "";
  if(source==="review")return "<p>Recheck the historical confidence comparison before using these estimates.</p>";
  const {methods}=source[i].summary;
  return `<div class="confidence-check"><h4>Can earlier results improve the next estimate?</h4>
    <p>We reduced confidence when past forecasts were unreliable. An estimate of exactly 50% counts as an abstention and still contributes to the error.</p>
    ${methods.map(({name,raw,adjusted})=>`<p><strong>${name==="joint"?"Adjust the combined forecast":"Adjust each input first"}</strong><br>
      Error moved from ${raw.brier.toFixed(5)} to ${adjusted.brier.toFixed(5)}.
      ${adjusted.hits} of ${adjusted.calls} calls were correct. Abstentions · ${adjusted.abstentions}.</p>`).join("")}
    <p>${methods.some(m=>m.cleared)?"A method passed the historical checks and needs fresh observations.":"Neither method passed all eight historical comparisons."}</p></div>`;
}

export type PriceCheck={reliability:Confidence;results:Score[];measurements:(Omit<Evidence,"mismatches">&{exact:number})[]}|"review"|null;

export async function readPriceCheck(root:string,originals:ReaderData["results"]):Promise<PriceCheck>{
  const dir=join(root,".consensus/private-research/fund-price-check-v1");
  try{
    const data=await privateStudyPacket<{results:Score[];comparison:string}>(dir,pins,"scores.json");
    if(!data||data==="review")return data;
    if(!ownerOnly(await lstat(dir))||sha(await readFile(join(root,"docs/FUND_CALENDAR_PRICE_CHECK.md")))!==frozenPlan)
      return "review";
    const details=JSON.parse(await readFile(join(dir,"measurements.json"),"utf8")) as {measurements:Evidence[]};
    if(sha(JSON.stringify(details))!==data.comparison||originals.length!==5||
      data.results.some((r,i)=>originals[i].fund!==r.fund||originals[i].all.days!==r.n||
        originals[i].all.extended.joint.hits!==r.fits[0].original.hits||
        originals[i].all.extended.joint.brier!==r.fits[0].original.brier))return "review";
    const measurements=details.measurements.map(({fund,all,model,initial,test,changedTechnicals,mismatches})=>
      ({fund,all,model,initial,test,changedTechnicals,exact:model.n-mismatches.filter(r=>r.segment!=="outside").length}));
    return {results:data.results,measurements,reliability:await reliability(root,data.results)};
  }catch{return "review";}
}

const names:Record<string,string>={
  joint:"All 15 inputs",equal:"Equal weights",majority:"Majority vote","always-up":"Always up",coin:"Constant 50%",
  rates:"Rates",liquidity:"Liquidity",fx:"Currencies",technicals:"Price trend",international:"International",
  institutions:"Institutions",options:"Options",events:"Events",news:"Economic news",capital:"Capital flows",
  retail:"Households",earnings:"Earnings",premarket:"Premarket",analysts:"Analyst actions",social:"X participation",
};
const number=(n:number)=>n.toLocaleString("en-US");
export function priceCheckMarkup(data:PriceCheck){
  if(!data)return "";
  const title='<h3 id="feed-check">Does changing the price feed change the forecast?</h3>';
  if(data==="review")return title+'<p>Recheck the two private price series and model results before comparing providers.</p>';
  const {results,measurements}=data;
  const total=results.reduce((n,r)=>n+r.n,0);
  const flips=results.reduce((n,r)=>n+r.fits[0].changedCalls,0);
  const series=measurements.reduce((n,row)=>n+row.all.n,0);
  const exact=measurements.reduce((n,row)=>n+row.exact,0);
  const modeled=measurements.reduce((n,row)=>n+row.model.n,0);
  const unchanged=measurements.reduce((n,row)=>n+row.test.sameLabel,0);
  const hits=results.reduce((n,r)=>n+r.fits[0].refit.hits,0);
  return `<div class="two-feeds" aria-labelledby="feed-check" role="group">${title}
    <p>We replaced Kibot with Market History for the prior price trend and the outcome, then retrained the model.
    The second run got ${number(hits)} of ${number(total)} directions right. Funds share trading dates.</p>
    <div class="cf-top">
      <div>Prices checked<b>${number(series)}</b>fund-days</div>
      <div>Same outcome<b>${number(unchanged)}</b>of ${number(total)} tests</div>
      <div>Changed calls<b>${number(flips)}</b>all 15 inputs</div>
    </div>
    <p>The two feeds agreed on both the open and close for ${number(exact)} of ${number(modeled)} modeled fund-days.
    The wider history also includes shortened sessions and dates outside the model. Select a fund to inspect each input.</p>
    ${results.map((row,i)=>{
      const {fund,n,fits}=row,prices=measurements[i];
      const joint=fits[0];
      return `<details class="provider-fund"><summary>${fund} · ${joint.refit.hits} of ${n} correct</summary>
        <p>${prices.test.sameLabel} of ${n} outcomes agreed. ${joint.changedCalls} calls changed.
        The average change in the forecast probability was ${(joint.meanProbabilityChange*100).toFixed(5)} percentage points.</p>
        <p>Across ${number(prices.all.n)} dates, ${number(prices.all.open)} opens and ${number(prices.all.close)} closes matched exactly.
        ${number(prices.all.n-prices.all.bothWithinCent)} dates differed by more than one cent.
        Prior price inputs that changed in the model · ${number(prices.changedTechnicals)}.</p>
        <p>Correct calls out of ${n} with each source. The first three rows combine all inputs.
        The next fifteen test one at a time. Always up provides a baseline. A tie counts as a non-rise.</p>
        <table aria-label="${fund} correct calls by price feed"><thead><tr>
          <th scope="col">Test</th><th scope="col">Kibot</th><th scope="col">Market<br>History</th><th scope="col">Calls<br>changed</th>
        </tr></thead><tbody>${fits.filter(r=>r.id!=="coin").map(row=>`<tr>
          <th scope="row">${names[row.id.replace(/^only-/,"")]}</th>
          <td>${row.original.hits}</td><td>${row.refit.hits}</td><td>${row.changedCalls}</td></tr>`).join("")}</tbody></table>
        <p>Mean squared probability error for the joint model was ${joint.original.brier.toFixed(5)} on Kibot,
        ${joint.rescored.brier.toFixed(5)} when rescored and ${joint.refit.brier.toFixed(5)} after retraining on Market History.
        A constant 50% has error 0.25. Lower is better.</p>
        ${reliabilityText(data.reliability,i)}</details>`;
    }).join("")}
    <p>Historical research only. The two sources can share exchange data. This check cannot verify listing auctions or settle live forecasts.</p>
  </div>`;
}
