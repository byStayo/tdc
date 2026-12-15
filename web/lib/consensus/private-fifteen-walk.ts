/** Private, independently reproduced history only. No live inputs or approval mechanism. */
import { createHash, randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { liftDefinition, signalLift } from "./fifteen-lift.ts";
import { lockedBytes } from "./confluence-inputs.ts";
import { privateStudyPacket } from "./private-study-packet.ts";
import { syncDirectory } from "../publication-storage.ts";
import type { WalkPanel } from "./fifteen-walk.ts";
import type { WalkScore } from "./fifteen-walk-score.ts";

export const walkFolder=".consensus/private-research/fifteen-walk-v1";
const pins={
  "comparison.json":"98a96d1793086fa31b1fdb5d36867244f212b0f9e29aecb613e0688b7625eb57",
  "predictions.json":"433746ea9445374996b300e85dd88ca18dc6fcbd506e52001e9773a38d0da855",
};
type Evidence={summary:WalkScore;panel:WalkPanel[]};
export type WalkView={summary:WalkScore;linked:boolean}|"review"|null;
const owner=(stat:{uid:number;mode:number})=>
  !(stat.mode&0o077) && (!process.getuid || stat.uid===process.getuid());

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
  const scripts=[...template.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if(scripts.length!==1 || template.split("%%DATA%%").length!==2 || template.split("%%HASH%%").length!==2)
    throw Error("Unexpected report template");
  const digest=createHash("sha256").update(scripts[0][1]).digest("base64");
  const packet=JSON.stringify(walkDisplay(evidence)).replaceAll("<","\\u003c");
  const result=template.replace("%%HASH%%",digest).replace("%%DATA%%",()=>packet);
  if(Buffer.byteLength(result)>1_000_000)throw Error("Unexpected report size");
  return result;
}

const report=(root:string)=>join(root,walkFolder,"report.html");
const markup=async(root:string,data:Evidence)=>walkMarkup(
  await readFile(join(root,"lib/consensus/walk-report.html"),"utf8"),data);

async function reportMatches(root:string,expected:string){
  try {
    const file=report(root),stat=await lstat(file);
    return stat.isFile() && owner(stat) && (await lockedBytes(file)).equals(Buffer.from(expected));
  } catch {return false;}
}

export async function privateWalkStatus(root:string):Promise<WalkView>{
  try {
    const data=await walkEvidence(root);
    if(!data||data==="review")return data;
    return {summary:data.summary,linked:await reportMatches(root,await markup(root,data))};
  }catch{return "review";}
}

export async function renderWalkReport(root:string,checkOnly:boolean){
  const data=await walkEvidence(root);
  if(!data||data==="review")throw Error("Recheck the independently verified private walk-forward files");
  const html=await markup(root,data);
  if(!await reportMatches(root,html)){
    if(checkOnly)throw Error("Private report needs regeneration");
    const path=report(root),tmp=path+"."+randomUUID()+".tmp";
    try {
      const stat=await lstat(path);
      if(!stat.isFile()||!owner(stat)||stat.nlink!==1 || stat.size>1_000_000 ||
         !(await readFile(path,"utf8")).startsWith("<!doctype html>\n<!-- Private Daily Consensus replay -->"))
        throw Error("Cannot replace an unrecognized report");
    } catch(e) { if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e; }
    const output=await open(tmp,"wx",0o600);
    try{
      try {await output.writeFile(html);await output.sync();}finally{await output.close();}
      await rename(tmp,path);
      await syncDirectory(join(root,walkFolder));
    } finally {
      await unlink(tmp).catch((e:NodeJS.ErrnoException)=>{if(e.code!=="ENOENT")throw e;});
    }
    if(!await reportMatches(root,html))throw Error("Could not verify owner report");
  }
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
