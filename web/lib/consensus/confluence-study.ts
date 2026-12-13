import { isDeepStrictEqual } from "node:util";
import type { PreparedConfluence } from "../../scripts/confluence-calendar.ts";
import { extendedResearchSession } from "./extended-research-calendar.ts";
import { digest } from "./history.ts";
import { internationalDates } from "./international-equity-history.ts";
import { chronologicalSplit, predict, trainCandidate, type TrainingRow } from "./learning.ts";
import { boundary, prelaunchPrices } from "./prelaunch-domestic-prices.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";

export const channels = ["rates","liquidity","fx","technicals","international","institutions",
  "options","events","news","capital","retail","earnings"] as const;
const controls = ["macro","technicals","prevalence","coin"] as const;
type Control = typeof controls[number];
const mean = (xs: number[]) => xs.reduce((sum,n)=>sum+n,0)/xs.length;
const reportLength = 104;
const groups = 6*controls.length;
const splits = {train:312,validation:104,test:104};

/** Each call reuses the same sequence. A draw resamples whole dates, never individual tickers. */
export function pairedLower(differences: number[]) {
  if (differences.length !== reportLength || !differences.every(Number.isFinite))
    throw Error("Incomplete common test panel");
  let state = 20261213;
  const draws = new Float64Array(10_000);
  for (let trial=0; trial<draws.length; trial++) {
    let sum = 0;
    for (let start=0; start<reportLength; start+=10) {
      state = (Math.imul(1664525,state)+1013904223) >>> 0;
      const index = Math.floor(state / 0x100000000 * reportLength);
      for (let j=0; j<10 && start+j<reportLength; j++) sum+=differences[(index+j)%reportLength];
    }
    draws[trial] = sum/reportLength;
  }
  return draws.sort()[Math.floor(draws.length*0.05/groups)];
}

export function researchPass(scores: {gain:number;lower:number}[]) {
  return scores.length === controls.length && scores.every(s=>s.gain > 0.01 && s.lower > 0);
}

export function joinedRows(prepared:PreparedConfluence,
  series:Awaited<ReturnType<typeof prelaunchPrices>>[number], index:number) {
  const {prices,fund} = series;
  if (RANGE_FUNDS[index] !== fund || prices.length !== internationalDates.length ||
      prepared.manifest.inputs !== digest(prepared.rows)) throw Error("Misaligned control or changed inputs");
  for (const [i,p] of prices.entries()) {
    const c = extendedResearchSession(internationalDates[i])!;
    if (p.session !== c.session || p.openAt !== c.openAt || p.closeAt !== c.closeAt ||
        p.closeAt >= boundary || ![p.open,p.close].every(n=>Number.isFinite(n) && n>0))
      throw Error("Wrong domestic price window");
  }
  let ties=0;
  const rows = prepared.rows.map(({day,previous,i,at,common,positions}):TrainingRow=>{
    const p=prices[i], prior=prices[i-1];
    if (p.session!==day || prior.session!==previous || prior.closeAt>=at || at>=p.openAt)
      throw Error("Feature or label crossed its information boundary");
    const {futuresChange:institutions,optionsChange:options}=positions[index];
    const feature = {...common, institutions, options, technicals:Math.log(prior.close/prior.open)};
    if (p.close===p.open) ties++;
    return {id:fund+":"+day,engineVersion:prepared.manifest.method,issuedAt:at,labelKnownAt:p.closeAt,
      features:channels.map(key=>feature[key]),up:p.close>p.open?1:0};
  });
  return {rows,ties};
}

type Values = Record<Control, number[]>;
function pairedGains(byName:Values) {
  return controls.map(control => {
    const series=byName[control];
    return {control,gain:mean(series),lower:pairedLower(series)};
  });
}

function project(rows:TrainingRow[], indices:number[]) {
  return rows.map(row=>({...row,features:indices.map(i=>row.features[i])}));
}

function assess(fund:RangeFund, rows:TrainingRow[], ties:number) {
  if (rows.length!==520 || rows.some(row=>row.features.length!==channels.length))
    throw Error("Wrong confluence input size");
  const split = chronologicalSplit(rows);
  const ys=split.test.map(x=>x.up);
  const trainingRate=mean(split.train.map(x=>x.up));
  const losses = (probabilities:number[]) => probabilities.map((p,i)=>(p-ys[i])**2);
  const fits = new Map<string,{digest:string; penalty:number; brier:number}>();
  const fit = (name:string,indices:number[]) => {
    const data = project(rows,indices);
    const r=trainCandidate(data,boundary);
    if (r.status!=="evaluated" || r.split.train!==splits.train || r.split.validation!==splits.validation ||
        r.split.test!==splits.test || r.split.testStarts!==split.test[0].issuedAt || r.split.testEnds!==split.test.at(-1)!.labelKnownAt)
      throw Error("Changed or ineligible chronological split");
    fits.set(name,{digest:r.datasetHash,penalty:r.model.regularization,brier:r.candidateBrier});
    return r;
  };
  const test = (x:ReturnType<typeof fit>,indices:number[]) =>
    project(split.test,indices).map(row=>predict(x.model,row.features));
  const all = channels.map((_,i)=>i), macro = all.slice(0,3), own=[channels.indexOf("technicals")];
  const full=fit("combined",all), probabilities=test(full,all);
  const fullLosses=losses(probabilities);
  const predictions = {macro:test(fit("macro",macro),macro),technicals:test(fit("technicals",own),own),
    prevalence:ys.map(()=>trainingRate),coin:ys.map(()=>0.5)};
  const hits = (p:number[])=>p.filter((q,i)=>Number(q>0.5)===ys[i]).length;
  const deltas = Object.fromEntries(controls.map(c=>[c,losses(predictions[c]).map((v,i)=>v-fullLosses[i])])) as Values;
  const paired = pairedGains(deltas);
  const baselines = paired.map(row=>({...row,brier:mean(losses(predictions[row.control])),hits:hits(predictions[row.control])}));
  if (mean(fullLosses)!==full.candidateBrier || full.baseRateBrier!==baselines[2].brier || full.coinBrier!==baselines[3].brier)
    throw Error("Unpaired confluence test labels");
  const omissions = [...channels,"bothCftc" as const].map(name=>{
    const omit = name==="bothCftc" ? ["institutions","options"] : [name];
    const partial=fit("without-"+name,all.filter(i=>!omit.includes(channels[i])));
    return {name,gain:partial.candidateBrier-full.candidateBrier};
  });
  const result = {fund,ties,split:full.split,testUp:ys.reduce<number>((a,y)=>a+y,0),brier:full.candidateBrier,
    hits:hits(probabilities),calibration:full.calibration,controls:baselines,omissions,pass:researchPass(paired)};
  return {result,details:{fund,fits:Object.fromEntries(fits),predictions,probabilities},deltas};
}

export async function evaluateConfluence(root:string, prepared:PreparedConfluence) {
  if (!isDeepStrictEqual(prepared.manifest.funds,RANGE_FUNDS) ||
      digest(prepared.rows.map(r=>r.day))!==prepared.manifest.calendarHash) throw Error("Ineligible calendar");
  const series = await prelaunchPrices(root);
  const studies = series.map((s,i)=>{
    const {rows,ties} = joinedRows(prepared,s,i);
    return assess(s.fund,rows,ties);
  });
  if (!isDeepStrictEqual(studies.map(x=>x.result.fund),RANGE_FUNDS) ||
      studies.some(x=>!isDeepStrictEqual(x.result.split,studies[0].result.split)))
    throw Error("Fund comparison has unpaired issues");
  const results = studies.map(x=>x.result);
  const pooled = Object.fromEntries(controls.map(c=>[c,studies[0].deltas[c].map((_,i)=>
    mean(studies.map(s=>s.deltas[c][i])))])) as Values;
  const bounds=pairedGains(pooled), brier=mean(results.map(r=>r.brier));
  const average = {brier,controls:bounds.map((r,i)=>({...r,brier:mean(results.map(x=>x.controls[i].brier))})),
    pass:researchPass(bounds),omissions:results[0].omissions.map(({name},i)=>({name,
      gain:mean(results.map(r=>r.omissions[i].gain))}))};
  const details=studies.map(x=>x.details);
  const summary={manifest:prepared.manifest,prices:series.map(s=>({fund:s.fund,hash:s.hash})),
    details:digest(details),results,average};
  return {summary,details};
}
export type ConfluenceSummary=Awaited<ReturnType<typeof evaluateConfluence>>["summary"];
