import { isDeepStrictEqual } from "node:util";
import { STUDY_ETFS, type StudyEtf } from "./cftc-release-clocks.ts";
import { extendedResearchSession } from "./extended-research-calendar.ts";
import { weeklyBound } from "./futures-study.ts";
import { hedgeMethod, type HedgePanel } from "./hedge-sources.ts";
import { digest } from "./history.ts";
import { chronologicalSplit, trainCandidate, predict, type TrainingRow } from "./learning.ts";
import { boundary, prelaunchPrices } from "./prelaunch-domestic-prices.ts";

export const frozenPanel = "3e3451bdae2d584f26493ac2bf38336b750f61be81dc6d7d1ffb96ae49f20d3b";
const mean = (xs: number[]) => xs.reduce((a,b)=>a+b,0)/xs.length;
const controls = ["reported","prevalence","coin"] as const;

export function checkHedgePanel(panel: HedgePanel) {
  if (digest(panel.manifest) !== frozenPanel || panel.manifest.method !== hedgeMethod ||
      panel.inputs.length !== 195 || digest(panel.inputs) !== panel.manifest.inputs ||
      digest(panel.inputs.map(r=>r.day)) !== panel.manifest.dates)
    throw Error("Different hedge inputs or target dates");
}

export function hedgeComparison(fund: StudyEtf, rows: TrainingRow[], ties: number) {
  if (!STUDY_ETFS.includes(fund) || rows.length !== 195 || rows.some(r=>r.engineVersion !== hedgeMethod ||
      r.features.length !== 4 || !r.id.startsWith(fund+":") || r.labelKnownAt >= boundary))
    throw Error("Weekly comparison requires exactly four inputs and 195 prelaunch mornings");
  const original = chronologicalSplit(rows);
  function estimate(width: 2|4) {
    const training = rows.map(r=>({...r,features:r.features.slice(0,width)}));
    const fit = trainCandidate(training,boundary);
    if (fit.status !== "evaluated" || fit.split.train !== 117 || fit.split.validation !== 39 || fit.split.test !== 39 ||
        fit.split.trainEnds !== original.train.at(-1)?.labelKnownAt || fit.split.testStarts !== original.test[0].issuedAt ||
        fit.split.testEnds !== original.test.at(-1)?.labelKnownAt)
      throw Error("Different training or comparison dates");
    const probabilities = original.test.map(row=>predict(fit.model,row.features.slice(0,width)));
    return {fit,probabilities,receipt:{penalty:fit.model.regularization,hash:fit.datasetHash}};
  }
  const base = estimate(2), full = estimate(4);
  const truth = original.test.map(r=>r.up);
  const hits = (p:number[]) => p.filter((v,i)=>Number(v>.5) === truth[i]).length;
  const losses = (p:number[]) => p.map((v,i)=>(truth[i]-v)**2);
  const rate = mean(original.train.map(r=>r.up));
  const alternatives = { reported:base.probabilities, prevalence:truth.map(()=>rate), coin:truth.map(()=>.5) };
  const errors = losses(full.probabilities);
  const paired = controls.map(control => {
    const predictions = alternatives[control];
    const baseline = losses(predictions), changes = baseline.map((value,i)=>value-errors[i]);
    return {control,brier:mean(baseline),hits:hits(predictions),gain:mean(changes),lower:weeklyBound(changes)};
  });
  if (!isDeepStrictEqual(base.fit.split,full.fit.split) || mean(errors) !== full.fit.candidateBrier ||
      paired[0].brier !== base.fit.candidateBrier || paired[1].brier !== full.fit.baseRateBrier || paired[2].brier !== full.fit.coinBrier)
    throw Error("Forecast losses do not reproduce");
  const details = {fund,base:base.receipt,full:full.receipt,probabilities:full.probabilities,alternatives};
  const result = {fund,ties,split:full.fit.split,testUp:truth.reduce<number>((a,b)=>a+b,0),
    brier:mean(errors),hits:hits(full.probabilities),controls:paired,pass:paired.every(p=>p.gain>.01&&p.lower>0)};
  return {details,result};
}

export async function evaluateHedges(root: string, panel: HedgePanel) {
  checkHedgePanel(panel);
  const prices = await prelaunchPrices(root);
  if (!isDeepStrictEqual(prices.map(p=>p.fund),STUDY_ETFS)) throw Error("Missing or reordered funds");
  const summaries = prices.map(({fund,prices},i)=>{
    const index = new Map(prices.map(p=>[p.session,p]));
    let ties = 0;
    const rows = panel.inputs.map(({day,at,values}): TrainingRow => {
      const bar = index.get(day), clock = extendedResearchSession(day);
      if (!clock || !bar || bar.openAt !== clock.openAt || bar.closeAt !== clock.closeAt ||
          !(at < bar.openAt && bar.openAt < bar.closeAt && bar.closeAt < boundary) ||
          ![bar.open,bar.close].every(v=>Number.isFinite(v)&&v>0))
        throw Error("Different regular-session controls");
      if (bar.close === bar.open) ties++;
      return {id:fund+":"+day,engineVersion:hedgeMethod,issuedAt:at,labelKnownAt:bar.closeAt,features:values[i],
        up:bar.close>bar.open?1:0};
    });
    return hedgeComparison(fund,rows,ties);
  });
  const details = summaries.map(r=>r.details), results = summaries.map(r=>r.result);
  if (results.some(r=>!isDeepStrictEqual(r.split,results[0].split))) throw Error("Different per-fund dates");
  const summary = { manifest:panel.manifest, prices:prices.map(p=>({fund:p.fund,hash:p.hash})),
    details:digest(details), results, eligibleForPromotion:false };
  return {details,summary};
}
