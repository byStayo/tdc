import { brierScore, fitLogisticModel, predict, type TrainingRow } from "./learning.ts";
import { pairedLossEvidence } from "./learning-audit.ts";
import { boundary } from "./prelaunch-domestic-prices.ts";
import type { RangeFund } from "./regular-session-range.ts";

const alpha = .01 / (5 * 3);
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
type Design = {
  method: string;
  plan: string;
} & (
  { control: "raw"; train: 330; testStart: 430; width: 6 } |
  { control: "prior"; train: 200; testStart: 260; width: 2 }
);

// Compare a single additional column with a nested control model. Both
// histories use the same last 100 dates and all three paired comparisons.
// No fitting on the validation or test dates. No live model interface.
export function scoreAddition(fund: RangeFund, data: TrainingRow[], design: Design) {
  const { method, plan, width, testStart, control } = design;
  const train = data.slice(0, design.train);
  const validate = data.slice(design.train, testStart);
  const test = data.slice(testStart);
  if (test.length !== 100 || data.some((r, i) =>
      r.engineVersion !== method || r.id !== fund + ":" + r.issuedAt.slice(0, 10) ||
      r.features.length !== width || !r.features.every(Number.isFinite) ||
      ![-1, 0, 1].includes(r.features[0]) || ![0, 1].includes(r.up) ||
      !(r.issuedAt < r.labelKnownAt && r.labelKnownAt < boundary) ||
      i > 0 && r.issuedAt <= data[i - 1].labelKnownAt) ||
      Array.from({length: width}, (_, j) => new Set(train.map(r => r.features[j])).size).some(n => n < 2) ||
      new Set(train.map(r => r.up)).size !== 2)
    throw Error("Invalid history or training variation for " + fund);

  function fit(n: number) {
    const rows = train.map(r => ({ ...r, features: r.features.slice(0, n) }));
    const result = [.01, .1, 1, 10].map(penalty => {
      const m = fitLogisticModel(rows, penalty);
      return { m, error: brierScore(validate, r => predict(m, r.features.slice(0, n))) };
    }).sort((a, b) => a.error - b.error)[0].m;
    const predictions = test.map(r => predict(result, r.features.slice(0, n)));
    if (!predictions.every(p => Number.isFinite(p) && p >= 0 && p <= 1)) throw Error("Invalid test probability");
    return { predictions, weight: result.weights.at(-1)!, penalty: result.regularization };
  }

  const truth = test.map(r => r.up);
  const loss = (p: number[]) => p.map((n, i) => (n - truth[i]) ** 2);
  const hits = (p: number[]) => p.filter((n, i) => Number(n > .5) === truth[i]).length;
  const combined = fit(width), base = fit(width - 1);
  const rate = mean(train.map(r => r.up));
  const prevalence = test.map(() => rate), coin = test.map(() => .5);
  const residual = loss(combined.predictions);
  const controls = [[control, base.predictions], ["prevalence", prevalence], ["coin", coin]] as const;
  const comparisons = controls.map(([name, probabilities]) => {
    const other = loss(probabilities);
    const paired = pairedLossEvidence(other.map((v, i) => v - residual[i]), [method, plan, fund, name].join(":"), alpha);
    return { control: name, hits: hits(probabilities), brier: mean(other), ...paired };
  });
  const pass = combined.weight > 0 && comparisons.every(c =>
    c.meanImprovement > .01 && c.interval95[0] > 0 && c.pValue <= alpha);
  const summary = { fund, priorPenalty: base.penalty, penalty: combined.penalty, weight: combined.weight,
    brier: mean(residual), hits: hits(combined.predictions), comparisons, pass };
  return { summary, combined: combined.predictions, base: base.predictions, prevalence, coin };
}
