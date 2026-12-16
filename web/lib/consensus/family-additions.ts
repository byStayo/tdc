import { isDeepStrictEqual } from "node:util";
import { allChannels } from "../../scripts/fifteen-calendar.ts";
import { fitLogisticModel, predict, type TrainingRow } from "./learning.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";

export const additional = [...allChannels.slice(3), "combined"] as const;
export const steps = [65, 85, 105, 125, 145] as const;
const references = ["three", "frequency", "coin"] as const;
const draws = 100_000, blocks = 10, width = 20, dates = width * steps.length, families = allChannels.length;
const tests = (RANGE_FUNDS.length + 1) * additional.length * references.length;
const average = (a: number[]) => a.reduce((sum, z) => sum + z, 0) / a.length;
export type Channel = typeof additional[number];
export type TrainingComparison = { fund: RangeFund; rows: TrainingRow[] };

function sampleIndexes() {
  const offsets = new Uint8Array(draws * blocks);
  let seed = 20261214;
  for (let i = 0; i < offsets.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    offsets[i] = Math.floor(seed / 0x100000000 * dates);
  }
  return offsets;
}
let offsets: Uint8Array | undefined;

/** Draw whole dates. Averaging a fund group happens before the first block is drawn. */
export function additionBound(delta: number[]) {
  if (delta.length !== dates || !delta.every(Number.isFinite) || tests !== 234)
    throw Error("Expected the complete 100-date comparison");
  const starts = offsets ??= sampleIndexes();
  const totals = delta.map((_, i) => {
    let sum = 0;
    for (let j = 0; j < dates / blocks; j++)sum += delta[(i + j) % dates];
    return sum;
  });
  const samples = new Float64Array(draws);
  let k = 0;
  for (let i = 0; i < draws; i++) {
    let sum = 0;
    for (let b = 0; b < blocks; b++)sum += totals[starts[k++]];
    samples[i] = sum / dates;
  }
  return samples.sort()[Math.floor(draws * .05 / tests)];
}

export function checkTraining(group: TrainingComparison[]) {
  if (!isDeepStrictEqual(group.map(g => g.fund), RANGE_FUNDS) || additional.length !== 13 ||
    allChannels.slice(0, 3).join() !== "rates,liquidity,fx") throw Error("Unexpected matched fund or family order");
  const base = group[0].rows;
  for (const { fund, rows } of group) {
    if (rows.length !== 165 || rows.some((r, k) => {
      const day = r.issuedAt.slice(0, 10);
      return r.id !== fund + ":" + day || r.features.length !== families || !r.features.every(Number.isFinite) ||
        ![0, 1].includes(r.up) || r.engineVersion !== base[0].engineVersion ||
        ![r.issuedAt, r.labelKnownAt].every(s => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s) ||
        r.issuedAt >= r.labelKnownAt || day !== r.labelKnownAt.slice(0, 10) ||
        r.issuedAt !== base[k].issuedAt || r.labelKnownAt !== base[k].labelKnownAt ||
        (k > 0 && (rows[k - 1].labelKnownAt >= r.issuedAt || rows[k - 1].issuedAt.slice(0, 10) >= day));
    }) || new Set(rows.slice(0, steps[0]).map(s => s.up)).size !== 2)
      throw Error("Changed direction, input width or chronology for " + fund);
  }
}

export function predictStep(rows: TrainingRow[], start: typeof steps[number], columns: number[]) {
  if (!steps.includes(start) || start + width > rows.length || columns.length < 3 ||
    columns.slice(0, 3).join() !== "0,1,2" || columns.some((i, j) => !Number.isInteger(i) || i < 0 || i >= families || (j > 0 && columns[j - 1] >= i)))
    throw Error("Invalid fit window or control");
  const usable = columns.map(i => new Set(rows.slice(0, start).map(r => r.features[i])).size > 1);
  // A constant noninteger can have a tiny floating-point standard deviation. Mask it in both periods.
  const features = (row: TrainingRow) => columns.map((i, j) => usable[j] ? row.features[i] : 0);
  const training = rows.slice(0, start).map(r => ({ ...r, features: features(r) }));
  if (training.at(-1)!.labelKnownAt >= rows[start].issuedAt) throw Error("Later labels entered the fit");
  const fit = fitLogisticModel(training, 10);
  const variation = usable.every(Boolean);
  // Only the features for the next block enter prediction.
  const probabilities = rows.slice(start, start + width).map(r => predict(fit, features(r)));
  return { probabilities, variation };
}

export function forecastPanel({ fund, rows }: TrainingComparison) {
  const base = [0, 1, 2];
  const names = ["three", ...additional];
  const forecasts = names.map((name, j) => {
    const columns = !j ? base : name === "combined" ? allChannels.map((_, k) => k) : [...base, j + 2];
    const parts = steps.map(start => predictStep(rows, start, columns));
    return { name, values: parts.flatMap(p => p.probabilities), variation: parts.map(p => p.variation) };
  });
  const frequency = steps.flatMap(start => Array<number>(width).fill(average(rows.slice(0, start).map(r => r.up))));
  const reference = [forecasts[0].values, frequency, Array<number>(dates).fill(.5)];
  const actual = rows.slice(steps[0]).map(r => r.up);
  return { fund, actual, reference, models: forecasts.slice(1) };
}
type RecordRow = ReturnType<typeof forecastPanel>;

export function additionScreen(variation: boolean, folds: number[], gains: { gain: number; lower: number }[]) {
  return variation && folds.length === steps.length && folds.every(Number.isFinite) &&
    folds.filter(g => g > 0).length >= 4 && gains.length === references.length &&
    gains.every(r => Number.isFinite(r.gain) && Number.isFinite(r.lower) && r.gain > .01 && r.lower > 0);
}

function summarize(panels: RecordRow[]) {
  function contributions(get: (p: RecordRow) => number[]) {
    const observations = panels.map(p => {
      const probs = get(p);
      if (probs.length !== dates || probs.some(q => !Number.isFinite(q) || q < 0 || q > 1))
        throw Error("Incomplete historical predictions");
      return probs.map((q, k) => ({ brier: (q - p.actual[k]) ** 2, hit: Number(q > .5) === p.actual[k] }));
    });
    const losses = observations[0].map((_, j) => average(observations.map(r => r[j].brier)));
    return { losses, correct: observations.flat().map(r => r.hit) };
  }
  const controls = references.map((name, i) => {
    const { losses, correct } = contributions(p => p.reference[i]);
    return { name, losses, correct, brier: average(losses), hits: correct.filter(Boolean).length };
  });
  const baseline = controls[0];
  const models = additional.map((name, i) => {
    const variation = panels.every(p => p.models[i].name === name && p.models[i].variation.every(Boolean));
    const { losses, correct } = contributions(p => p.models[i].values);
    const changes = controls.map(c => c.losses.map((v, k) => v - losses[k]));
    const gains = changes.map((delta, j) => ({ control: references[j], gain: average(delta), lower: additionBound(delta) }));
    const folds = steps.map((_, j) => average(changes[0].slice(j * width, j * width + width)));
    const fixed = correct.filter((hit, k) => hit && !baseline.correct[k]).length;
    const spoiled = correct.filter((hit, k) => !hit && baseline.correct[k]).length;
    return {
      name, brier: average(losses), hits: correct.filter(Boolean).length, variation, folds, fixed, spoiled, gains,
      clears: additionScreen(variation, folds, gains)
    };
  });
  return {
    scope: panels.length === 1 ? panels[0].fund : "all" as const, count: panels.length * dates,
    controls: controls.map(({ name, hits, brier }) => ({ name, hits, brier })), models
  };
}

export function evaluateAdditions(group: TrainingComparison[]) {
  checkTraining(group);
  const predictions = group.map(forecastPanel);
  const day = (index: number) => group[0].rows[index].issuedAt.slice(0, 10);
  const windows = steps.map(start => ({ trained: start, through: day(start - 1), first: day(start), last: day(start + width - 1) }));
  const views = [summarize(predictions), ...predictions.map(p => summarize([p]))];
  return { predictions, summary: { dates, windows, draws, tests, views } };
}
export type FamilyAdditions = ReturnType<typeof evaluateAdditions>["summary"];
