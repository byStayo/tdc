import { isDeepStrictEqual } from "node:util";
import { allChannels, extension, initialPanel, type FifteenEvidence } from "../../scripts/fifteen-calendar.ts";
import {optionsInterest, type Interest} from "./fifteen-interest.ts";
import { joinedRows } from "./confluence-study.ts";
import { digest } from "./history.ts";
import { chronologicalSplit, predict, trainCandidate, type TrainingRow } from "./learning.ts";
import { boundary, prelaunchPrices } from "./prelaunch-domestic-prices.ts";
import { RANGE_FUNDS,type RangeFund } from "./regular-session-range.ts";

const names=["twelve","macro","technicals","prevalence","coin"] as const;
type Name=typeof names[number];
const mean=(values:number[])=>values.reduce((a,b)=>a+b,0)/values.length;

export function simultaneousLower(xs:number[]){
  const n=xs.length;
  if(n<20 || !xs.every(Number.isFinite))throw Error("Missing paired dates");
  const draws=new Float64Array(10_000);
  let seed=20261213;
  for(let i=0;i<draws.length;i++){
    let sum=0;
    for(let at=0;at<n;at+=10){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const from=Math.floor(seed/0x100000000*n);
      for(let j=0;j<10&&at+j<n;j++)sum+=xs[(from+j)%n];
    }
    draws[i]=sum/n;
  }
  return draws.sort()[Math.floor(draws.length*.05/30)];
}

export function screen(rows:{control:string;gain:number;lower:number}[]){
  return isDeepStrictEqual(rows.map(r=>r.control),names) &&
    rows.every(r=>Number.isFinite(r.gain)&&Number.isFinite(r.lower)&&r.gain>.01&&r.lower>0);
}

function project(rows:TrainingRow[],indexes:number[]){
  return rows.map(r=>({...r,features:indexes.map(i=>r.features[i])}));
}

export function assessFifteen(fund:RangeFund,rows:TrainingRow[]){
  const n=rows.length, cut1=Math.floor(n*.6),cut2=Math.floor(n*.8);
  const phases=chronologicalSplit(rows);
  if(n<120||n>398||rows.some((r,i)=>r.features.length!==15 || r.labelKnownAt>=boundary ||
      r.issuedAt>=r.labelKnownAt || i>0&&r.issuedAt<=rows[i-1].labelKnownAt) ||
    phases.train.length!==cut1||phases.validation.length!==cut2-cut1||phases.test.length!==n-cut2 ||
    allChannels.some((_,i)=>new Set(phases.train.map(r=>r.features[i])).size<2))
    throw Error("Missing training variation or mismatched sessions");
  const truth=phases.test.map(row=>row.up);
  const losses=(p:number[])=>p.map((p,i)=>(p-truth[i])**2);
  const hits=(p:number[])=>p.filter((p,i)=>Number(p>.5)===truth[i]).length;
  const fits:Record<string,{penalty:number;hash:string;brier:number}>={};
  function fit(name:string,indexes:number[]){
    const r=trainCandidate(project(rows,indexes),boundary);
    if(r.status!=="evaluated" || r.split.train!==cut1||r.split.validation!==cut2-cut1||r.split.test!==truth.length ||
      r.split.trainEnds!==rows[cut1-1].labelKnownAt || r.split.testStarts!==rows[cut2].issuedAt ||
      r.split.testEnds!==rows[n-1].labelKnownAt)throw Error("Chronology changed");
    const probabilities=project(phases.test,indexes).map(row=>predict(r.model,row.features));
    if(r.candidateBrier!==mean(losses(probabilities)))throw Error("Mismatched test results");
    fits[name]={penalty:r.model.regularization,hash:r.datasetHash,brier:r.candidateBrier};
    return {probabilities,fit:r};
  }
  const all=allChannels.map((_,i)=>i);
  const {probabilities,fit:full}=fit("combined",all);
  const prevalence=mean(phases.train.map(r=>r.up));
  const predictions={
    twelve:fit("twelve",all.slice(0,12)).probabilities,
    macro:fit("macro",all.slice(0,3)).probabilities,
    technicals:fit("technicals",[allChannels.indexOf("technicals")]).probabilities,
    prevalence:truth.map(()=>prevalence),coin:truth.map(()=>.5),
  };
  const errors=losses(probabilities);
  const paired=names.map(control=>{
    const other=losses(predictions[control]);
    const deltas=other.map((v,i)=>v-errors[i]);
    return {control,brier:mean(other),hits:hits(predictions[control]),gain:mean(deltas),lower:simultaneousLower(deltas),deltas};
  });
  const controls=paired.map(({control,brier,hits,gain,lower})=>({control,brier,hits,gain,lower}));
  if(controls[3].brier!==full.baseRateBrier || controls[4].brier!==full.coinBrier)
    throw Error("Different control outcomes");
  const omissions=[...allChannels,"bothCftc" as const].map(name=>{
    const keep=all.filter(i=>name==="bothCftc"?!["institutions","options"].includes(allChannels[i]):allChannels[i]!==name);
    const partial=fit("without-"+name,keep);
    const changes=partial.probabilities.filter((p,i)=>(p>.5)!==(probabilities[i]>.5)).length;
    return {name,gain:partial.fit.candidateBrier-full.candidateBrier,changes};
  });
  const summary={fund,split:full.split,testUp:truth.reduce<number>((a,y)=>a+y,0),
    brier:full.candidateBrier,hits:hits(probabilities),calibration:full.calibration,
    controls,omissions,pass:screen(controls)};
  return {summary,privateResults:{fund,fits,probabilities,predictions},paired};
}

export function validateJoin({panel,prepared}:FifteenEvidence) {
  const {manifest:m,rows,excluded}=panel;
  const possible=prepared.rows.filter(r=>r.day>="2024-01-04"&&r.day<="2026-05-01").map(r=>r.day);
  if(m.extension!==extension || m.initialPanel!==initialPanel || m.sources.length!==5 ||
    m.sources.some(f=>f.stamps.length!==35) || possible.length!==398||!isDeepStrictEqual(possible,[...rows,...excluded].map(r=>r.day).sort())||
    m.eligible!==rows.length||rows.length<120||digest(rows)!==m.features||digest(excluded)!==m.excluded ||
    digest(rows.map(r=>r.day))!==m.dates || digest(prepared.manifest)!==m.definition12 ||
    rows.some(({index,day,previous,at,premarket,social},i)=>{
      const source=prepared.rows[index];
      return !source || index>=416 || (i>0 && index<=rows[i-1].index) || source.day!==day ||
        source.previous!==previous || source.at!==at || previous>=day || premarket.length!==5 || social.length!==5 ||
        premarket.some(entry=>entry.first.slice(0,10)!==previous || entry.last>=at || entry.first>=entry.last);
    }))throw Error("Changed or insufficient all-family observations");
}

export async function evaluateFifteen(root:string,evidence:FifteenEvidence,interest:Interest) {
  validateJoin(evidence);
  if(!isDeepStrictEqual(await optionsInterest(root,evidence),interest))throw Error("Changed options panel");
  const {prepared,panel:{rows,manifest}}=evidence;
  const sources=await prelaunchPrices(root);
  const allData=sources.map((s,f)=>{
    const {rows:baseline}=joinedRows(prepared,s,f);
    let ties=0;
    const data=rows.map((r,i)=>{
      const prior=baseline[r.index];
      const p=s.prices[prepared.rows[r.index].i];
      if(prior.id!==s.fund+":"+r.day || prior.issuedAt!==r.at || prior.labelKnownAt!==p.closeAt ||
        prior.up!==Number(p.close>p.open))throw Error("Wrong fund or day");
      if(p.close===p.open)ties++;
      const features=[...prior.features,r.premarket[f].value,r.analysts.value,r.social[f]];
      const revision=interest.rows[i];
      if(revision.day!==r.day||!Number.isFinite(revision.values[f]))throw Error("Changed option observation");
      features[allChannels.indexOf("options")]=revision.values[f];
      return {...prior,engineVersion:interest.method,features};
    });
    const {train}=chronologicalSplit(data);
    if(allChannels.some((_,i)=>new Set(train.map(r=>r.features[i])).size<2))
      throw Error("Constant training predictor for "+s.fund);
    return {fund:s.fund,data,ties};
  });
  const studies=allData.map(({fund,data,ties})=>({...assessFifteen(fund,data),ties}));
  const results=studies.map(s=>({...s.summary,ties:s.ties}));
  if(!isDeepStrictEqual(results.map(r=>r.fund),RANGE_FUNDS) ||
      results.some(r=>!isDeepStrictEqual(r.split,results[0].split)))throw Error("Unpaired dates");
  const pooled=names.map((control,i)=>{
    const dates=studies[0].paired[i].deltas.map((_,j)=>mean(studies.map(s=>s.paired[i].deltas[j])));
    return {control,brier:mean(results.map(r=>r.controls[i].brier)),gain:mean(dates),lower:simultaneousLower(dates),
      hits:results.reduce((n,r)=>n+r.controls[i].hits,0)};
  });
  const aggregate={brier:mean(results.map(r=>r.brier)),hits:results.reduce((n,r)=>n+r.hits,0),
    controls:pooled,pass:screen(pooled),
    omissions:results[0].omissions.map(({name},i)=>({name,gain:mean(results.map(r=>r.omissions[i].gain)),
      changes:results.reduce((n,r)=>n+r.omissions[i].changes,0)}))};
  const predictions=studies.map(s=>s.privateResults);
  const exclusions={premarket:evidence.panel.excluded.filter(x=>x.premarket.length).length,
    social:evidence.panel.excluded.filter(x=>x.social).length,
    both:evidence.panel.excluded.filter(x=>x.social&&x.premarket.length).length,
    funds:RANGE_FUNDS.map(f=>evidence.panel.excluded.filter(x=>x.premarket.includes(f)).length)};
  const summary={manifest,method:interest.method,interest:digest(interest),exclusions,prices:sources.map(s=>({fund:s.fund,hash:s.hash})),
    predictions:digest(predictions),results,aggregate};
  return {summary,predictions};
}
export type FifteenSummary=Awaited<ReturnType<typeof evaluateFifteen>>["summary"];
