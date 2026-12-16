import { isDeepStrictEqual } from "node:util";
import { STUDY_ETFS, type StudyEtf } from "./cftc-release-clocks.ts";
import { extendedResearchSession } from "./extended-research-calendar.ts";
import type { PreparedFutures } from "./futures-calendar.ts";
import { digest } from "./history.ts";
import { chronologicalSplit, trainCandidate, predict, type TrainingRow } from "./learning.ts";
import { boundary, prelaunchPrices } from "./prelaunch-domestic-prices.ts";

const anchor="b6884c48f3e84fab0603a71f6e1a4439fd8768912d2c20129400cbf20b9c2bdd";
const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/x.length;
const controls=["reported","prevalence","coin"] as const;
export function verifyFuturesInputs(p:PreparedFutures) {
  if (digest(p.manifest)!==anchor || digest(p.rows)!==p.manifest.inputs ||
      digest(p.rows.map(x=>x.day))!==p.manifest.dates || !isDeepStrictEqual(p.manifest.funds,STUDY_ETFS))
    throw Error("Changed futures comparison dates or inputs");
}
export function weeklyBound(gains:number[]){
  if (gains.length!==39||Array.from(gains).some(g=>!Number.isFinite(g)||Math.abs(g)>1))
    throw Error("Invalid weekly Brier differences");
  let state=20261213;
  const draws=new Float64Array(10000);
  for(let trial=0;trial<draws.length;trial++){
    let sum=0;
    for(let start=0;start<39;start+=5){
      state=(Math.imul(1664525,state)+1013904223)>>>0;
      const i=Math.floor(state/0x100000000*39);
      for(let j=0;j<5&&start+j<39;j++)sum+=gains[(i+j)%39];
    }
    draws[trial]=sum/39;
  }
  return draws.sort()[Math.floor(draws.length*.05/15)];
}

export function supportsIncrement(weight:number,paired:{gain:number;lower:number}[]){
  return Number.isFinite(weight)&&weight>0&&paired.length===3&&paired.every(c=>
    Number.isFinite(c.gain)&&Number.isFinite(c.lower)&&c.gain>.01&&c.lower>0);
}

function studyRows(p:PreparedFutures, index:number, series:Awaited<ReturnType<typeof prelaunchPrices>>[number]) {
  if (series.fund!==STUDY_ETFS[index]) throw Error("Futures and outcome markets differ");
  const prices=new Map(series.prices.map(row=>[row.session,row]));
  let ties=0;
  const rows=p.rows.map((r):TrainingRow=>{
    const bar=prices.get(r.day),session=extendedResearchSession(r.day);
    if(!session||!bar||session.openAt!==bar.openAt||session.closeAt!==bar.closeAt||bar.openAt<=r.at||
       r.published>=r.at||r.vintage>=r.at||bar.closeAt>=boundary||
       ![bar.open,bar.close].every(n=>Number.isFinite(n)&&n>0))throw Error("Wrong same-day price or report time");
    if (bar.open===bar.close)ties++;
    return {id:series.fund+":"+r.day,engineVersion:p.manifest.method,
      issuedAt:r.at,labelKnownAt:bar.closeAt,features:r.values[index],up:bar.close>bar.open?1:0};
  });
  return {rows,ties};
}

export function compareFutures(fund:StudyEtf,rows:TrainingRow[],ties:number){
  if(rows.length!==195||rows.some(r=>r.features.length!==3)||!STUDY_ETFS.includes(fund))
    throw Error("Missing or malformed weekly row");
  const split=chronologicalSplit(rows);
  function fit(width:number){
    const r=trainCandidate(rows.map(x=>({...x,features:x.features.slice(0,width)})),boundary);
    if(r.status!=="evaluated"||r.split.train!==117||r.split.validation!==39||r.split.test!==39||
        r.split.testStarts!==split.test[0].issuedAt||r.split.testEnds!==split.test.at(-1)!.labelKnownAt)
      throw Error("Unusable or overlapping weekly split");
    const probabilities=split.test.map(row=>predict(r.model,row.features.slice(0,width)));
    return {r,probabilities};
  }
  const base=fit(2),full=fit(3);
  const labels=split.test.map(x=>x.up),trainingRate=mean(split.train.map(x=>x.up));
  const losses=(p:number[])=>p.map((v,i)=>(v-labels[i])**2);
  const hits=(p:number[])=>p.filter((v,i)=>Number(v>0.5)===labels[i]).length;
  const loss=losses(full.probabilities);
  const alternatives={reported:base.probabilities,prevalence:labels.map(()=>trainingRate),coin:labels.map(()=>.5)};
  const paired=controls.map(control=>{
    const ps=alternatives[control],error=losses(ps),changes=error.map((v,i)=>v-loss[i]);
    return {control,hits:hits(ps),brier:mean(error),gain:mean(changes),lower:weeklyBound(changes)};
  });
  if(!isDeepStrictEqual(base.r.split,full.r.split)||mean(loss)!==full.r.candidateBrier||
      paired[0].brier!==base.r.candidateBrier||paired[1].brier!==full.r.baseRateBrier||paired[2].brier!==full.r.coinBrier)
    throw Error("Futures comparison labels, dates or controls differ");
  const weight=full.r.model.weights[2];
  const result={fund,ties,weight,split:full.r.split,testUp:labels.reduce<number>((a,y)=>a+y,0),
    brier:full.r.candidateBrier,hits:hits(full.probabilities),calibration:full.r.calibration,controls:paired,
    pass:supportsIncrement(weight,paired)};
  const model=(fitResult:typeof full)=>({penalty:fitResult.r.model.regularization,hash:fitResult.r.datasetHash});
  const details={fund,base:model(base),full:model(full),probabilities:full.probabilities,alternatives};
  return {result,details};
}

export async function evaluateFutures(root:string,p:PreparedFutures) {
  verifyFuturesInputs(p);
  const series=await prelaunchPrices(root);
  const studies=series.map((s,i)=>{
    const {rows,ties}=studyRows(p,i,s);
    return compareFutures(s.fund,rows,ties);
  });
  const details=studies.map(row=>row.details),results=studies.map(row=>row.result);
  if(!isDeepStrictEqual(results.map(r=>r.fund),STUDY_ETFS)||
     results.some(row=>!isDeepStrictEqual(row.split,results[0].split)))
    throw Error("Not all five funds are comparable");
  return {summary:{manifest:p.manifest,prices:series.map(s=>({fund:s.fund,hash:s.hash})),
    details:digest(details),results},details};
}
