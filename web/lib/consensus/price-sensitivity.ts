import { isDeepStrictEqual } from "node:util";
import { allChannels } from "../../scripts/fifteen-calendar.ts";
import { checkTraining, evaluateAdditions, steps, type TrainingComparison } from "./family-additions.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { digest } from "./history.ts";

export type Endpoints = { date: string; open: number; close: number };
export type Download = { fund: RangeFund; sha256: string; series: [string, number, number][] };
export type Prior = { session: Endpoints; before: Endpoints };
type Change = ReturnType<typeof evaluateAdditions>;
const technical = allChannels.indexOf("technicals");
const valid = (p: number) => Number.isFinite(p) && p > 0 && p < 1_000_000;
const up = ({ open, close }: Endpoints) => close > open ? 1 as const : 0 as const;
const move = ({ open, close }: Endpoints) => Math.log(close / open);
const within = (p: number, source: number, limit: number) => Math.abs(p - source) * 10_000 <= source * limit + 1e-8;
const count = (values: boolean[]) => values.filter(Boolean).length;

/** Rebuild just one target and one feature for each existing row. Missing observations abort both panels. */
export function repriceTraining(base: TrainingComparison, pairs: Prior[], download: Download, hash: string) {
  const { fund, rows } = base;
  if (technical !== 3 || rows.length !== 165 || pairs.length !== rows.length || download.fund !== fund ||
      !/^[\da-f]{64}$/.test(hash) || hash !== download.sha256) throw Error("Unexpected price comparison");
  const days = [...new Set(pairs.flatMap(({ session, before }) => [session.date, before.date]))].sort();
  if (download.series.length !== days.length || days[0] < "2024-01-03" || days.at(-1)! > "2024-12-10")
    throw Error("Outside the training dates");
  const byDate = new Map(download.series.map((entry, i) => {
    const [date, open, close] = entry;
    if (entry.length !== 3 || date !== days[i] || !valid(open) || !valid(close))
      throw Error("Missing or invalid source observation");
    return [date, { date, open, close }];
  }));
  const comparisons = rows.map((row, i) => {
    const { session, before } = pairs[i];
    if (session.date !== row.issuedAt.slice(0, 10) || before.date >= session.date ||
        row.up !== up(session) || row.features[technical] !== move(before) ||
        ![session.open, session.close, before.open, before.close].every(valid))
      throw Error("Original price inputs changed");
    const target = byDate.get(session.date)!, previous = byDate.get(before.date)!;
    const features = row.features.slice();
    features[technical] = move(previous);
    const alternate = { ...row, features, up: up(target) };
    return { target, session, alternate, changed: row.up !== alternate.up,
      technicalChanged: features[technical] !== row.features[technical] };
  });
  const observed = comparisons.map(({ alternate }) => alternate);
  const crossings = comparisons.filter(c => c.changed);
  return {
    training: { fund, rows: observed },
    counts: {
      fund, dates: comparisons.length,
      exactOpen: count(comparisons.map(x => x.target.open === x.session.open)),
      exactClose: count(comparisons.map(x => x.target.close === x.session.close)),
      withinOpen: count(comparisons.map(x => within(x.target.open, x.session.open, 3))),
      withinClose: count(comparisons.map(x => within(x.target.close, x.session.close, 15))),
      changes: crossings.length, laterChanges: count(comparisons.slice(steps[0]).map(x => x.changed)),
      technicalChanges: count(comparisons.map(x => x.technicalChanged))
    }
  };
}

function comparePredictions(before: Change["predictions"], after: Change["predictions"]) {
  return before.map((p, k) => {
    const r = after[k];
    const moved = (a: number[], b: number[]) => count(a.map((q, i) => (q > .5) !== (b[i] > .5)));
    return { fund: p.fund,
      controls: p.reference.map((v, i) => moved(v, r.reference[i])),
      models: p.models.map((m, i) => ({ name: m.name, changes: moved(m.values, r.models[i].values) }))
    };
  });
}

export function sensitivityStudy(original: TrainingComparison[], prices: Prior[][], packet: Download[],
  hashes: Record<RangeFund, string>, expected: { comparison: unknown; predictions: unknown; method: string; planHash: string }) {
  checkTraining(original);
  if (packet.length !== 5 || prices.length !== 5 || !isDeepStrictEqual(Object.keys(hashes), RANGE_FUNDS))
    throw Error("All five price series required");
  const prior = evaluateAdditions(original);
  const { method, planHash } = expected;
  const predictions = { method, planHash, predictions: prior.predictions };
  const comparison = { method, planHash, scores: digest(predictions), ...prior.summary };
  if (!isDeepStrictEqual(comparison, expected.comparison) || !isDeepStrictEqual(predictions, expected.predictions))
    throw Error("Original family study could not be reproduced");
  const matched = original.map((base, i) => repriceTraining(base, prices[i], packet[i], hashes[base.fund]));
  const trial = evaluateAdditions(matched.map(s => s.training));
  return {
    original: { comparison: digest(comparison), scores: comparison.scores, summary: prior.summary },
    alternate: { scores: digest(trial.predictions), summary: trial.summary },
    sources: matched.map(s => s.counts), predictions: comparePredictions(prior.predictions, trial.predictions)
  };
}
export type SensitivityStudy = ReturnType<typeof sensitivityStudy>;
