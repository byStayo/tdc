/** Private, independently reproduced history only. No live inputs or approval mechanism. */
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { liftDefinition, signalLift } from "./fifteen-lift.ts";
import { lockedBytes } from "./confluence-inputs.ts";
import { privateStudyPacket } from "./private-study-packet.ts";
import { installReplay, ownerOnly as owner, privateReplayMarkup, reportMatches } from "./private-replay-file.ts";
import type { WalkPanel } from "./fifteen-walk.ts";
import type { WalkScore } from "./fifteen-walk-score.ts";

export const walkFolder=".consensus/private-research/fifteen-walk-v1";
const pins={
  "comparison.json":"98a96d1793086fa31b1fdb5d36867244f212b0f9e29aecb613e0688b7625eb57",
  "predictions.json":"433746ea9445374996b300e85dd88ca18dc6fcbd506e52001e9773a38d0da855",
};
type Evidence={summary:WalkScore;panel:WalkPanel[]};
export type WalkView={summary:WalkScore;linked:boolean}|"review"|null;
export async function walkEvidence(root:string):Promise<Evidence|"review"|null>{
  const folder=join(root,walkFolder);
  const packet=await privateStudyPacket<{summary:WalkScore}>(folder,pins);
  if(!packet||packet==="review")return packet;
  if(!owner(await lstat(folder)))return "review";
  if(createHash("sha256").update(await readFile(join(root,"docs/FIFTEEN_SIGNAL_LIFT.md"))).digest("hex")!==liftDefinition)return "review";
  const data=await lockedBytes(join(folder,"predictions.json"),pins["predictions.json"]);
  return {summary:packet.summary,panel:JSON.parse(data.toString("utf8")).panel};
}

/** Restrict the owner presentation to predictions, test clocks, binary outcomes and summary statistics. */
export function walkDisplay({summary,panel}:Evidence){
  const keys=summary.rows[0].families.map(f=>f.id);
  const funds=panel.map(({fund,days,folds,up,ties})=>{
    const predictions=folds.flatMap(fold=>{
      const get=(id:string)=>fold.fits.find(f=>f.id===id)!.forecasts;
      const joint=get("joint"),singles=keys.map(k=>get("only-"+k));
      return fold.votes.map((votes,i)=>({
        votes,joint:joint[i],mean:fold.equal[i],probabilities:singles.map(series=>series[i]),
      }));
    });
    return {fund,days:days.map((day,i)=>({day,up:up[i],tie:ties.includes(day),...predictions[i]}))};
  });
  const periods=panel[0].folds.map(({start,fitEnds,selectStarts,selectEnds,first,last})=>
    ({start,fitEnds,selectStarts,selectEnds,first,last}));
  return {summary,keys,funds,periods,lift:signalLift(panel),prior:panel.map(p=>p.folds.map(f=>f.prevalence))};
}

export function walkMarkup(template:string,evidence:Evidence){
  return privateReplayMarkup(template,walkDisplay(evidence));
}

const report=(root:string)=>join(root,walkFolder,"report.html");
const markup=async(root:string,data:Evidence)=>walkMarkup(
  await readFile(join(root,"lib/consensus/walk-report.html"),"utf8"),data);

export async function privateWalkStatus(root:string):Promise<WalkView>{
  try {
    const data=await walkEvidence(root);
    if(!data||data==="review")return data;
    return {summary:data.summary,linked:await reportMatches(report(root),await markup(root,data))};
  }catch{return "review";}
}

export async function renderWalkReport(root:string,checkOnly:boolean){
  const data=await walkEvidence(root);
  if(!data||data==="review")throw Error("Recheck the independently verified private walk-forward files");
  const html=await markup(root,data);
  await installReplay(report(root),html,"Private Daily Consensus replay",checkOnly);
  return {data,file:report(root)};
}

export function renderWalkSummary(view:WalkView){
  if(!view)return "";
  const title='<h2 id="walk-forward">Replay the 15 calls</h2>';
  if(view==="review")return title+"<p>Check the private historical files before using this comparison.</p>";
  const {summary,linked}=view,all=summary.rows.at(-1)!,funds=summary.rows.slice(0,-1);
  const families=funds.flatMap(row=>row.families);
  return `<section class="confluence" aria-labelledby="walk-forward">${title}
    <p>${summary.dates} shared dates · ${all.n} historical decisions · ${families.filter(f=>f.pass).length} of ${families.length} family tests passed.
      These reconstructions add no live votes.</p>
    <div class="cf-top">${[["Majority",all.majority.hits],["Joint model",all.measures[0].hits],["Mean probability",all.measures[1].hits]]
      .map(([title,n])=>`<div>${title}<b>${n} / ${all.n}</b> correct</div>`).join("")}</div>
    <p>${linked?'<a href="fifteen-walk-v1/report.html">Explore every date, fund and family →</a>':
      'Run <code>npm run consensus:walk-report</code> to rebuild the offline viewer.'}</p>
  </section>`;
}
