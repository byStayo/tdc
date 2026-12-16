/** Same chronological test for a single addition to four fixed controls. */
import { predict, type TrainingRow } from "../lib/consensus/learning.ts";
import { pairedLossEvidence } from "../lib/consensus/learning-audit.ts";
import { digest } from "../lib/consensus/history.ts";
import { type RangeFund } from "../lib/consensus/regular-session-range.ts";
import { fitPageModel } from "./research-page-attention.ts";

export const alpha = 0.01 / 405;
function check(ok:unknown,why:string) {
  if (!ok) throw Error("Historical addition: "+why);
}

export function evaluateAddition(rows: TrainingRow[], fund: RangeFund, method:string) {
  check(rows.length>=500 && rows.every(r=>r.engineVersion===method && r.features.length===5 &&
    r.features.every(Number.isFinite) && r.id.startsWith(fund+"/")), "sample, identity or inputs");
  const augmented = fitPageModel(rows);
  const reference = fitPageModel(rows.map(r => ({...r, features:r.features.slice(0,4)})));
  const { train, validation, test } = augmented;
  check(train.length >= 300 && validation.length >= 100 && test.length >= 100, "minimum sample sizes");
  const prevalence = train.reduce((n,r) => n + r.up, 0) / train.length;
  const forecasts = test.map((r,i) => {
    const b = reference.test[i];
    check(b.id === r.id && b.up === r.up, "reference pairing");
    return { id:r.id, up:r.up, candidate:predict(augmented.model, r.features), base:predict(reference.model,b.features),
      prevalence, coin:0.5 };
  });
  type Key = "candidate" | "base" | "prevalence" | "coin";
  const correct = (k:Key) => forecasts.filter(r => Number(r[k] > 0.5) === r.up).length;
  const brier = (k:Key) => forecasts.reduce((n,r) => n + (r[k]-r.up)**2, 0) / forecasts.length;
  const controls = (["base","prevalence","coin"] as const).map(k => ({
    k, correct:correct(k), brier:brier(k),
    ...pairedLossEvidence(forecasts.map(r => (r[k]-r.up)**2 - (r.candidate-r.up)**2), method+":"+fund+":"+k, alpha)
  }));
  const coefficient = augmented.model.weights[4];
  const replicate = coefficient > 0 && controls.every(c => c.meanImprovement > 0.01 && c.interval95[0] > 0 && c.pValue <= alpha);
  return { fund, counts:[train.length,validation.length,test.length], start:test[0].issuedAt, end:test.at(-1)!.issuedAt,
    penalty:[augmented.model.regularization,reference.model.regularization], coefficient,
    up:test.reduce((n,r) => n + r.up, 0), correct:correct("candidate"), brier:brier("candidate"), controls,
    forecasts:digest(forecasts.map(r => [r.id,r.up, r.candidate.toFixed(9),r.base.toFixed(9)])), replicate };
}
