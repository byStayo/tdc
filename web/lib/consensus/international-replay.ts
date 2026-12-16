import { isDeepStrictEqual as same } from "node:util";
import { from, through, type internationalOriginals } from "../../scripts/international-history.ts";
import { extendedResearchSession, extendedResearchSessions } from "./extended-research-calendar.ts";
import type { SessionPrice } from "./evaluation.ts";
import { simultaneousLower } from "./fifteen-study.ts";
import { digest } from "./history.ts";
import { chronologicalSplit, predict, trainCandidate, type TrainingRow } from "./learning.ts";
import { boundary } from "./prelaunch-domestic-prices.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";
import { newYorkTimestamp } from "./time.ts";

export const historyMethod = "prelaunch-overseas-and-prior-session-v1";
export const minimumDays = 900;
type Records = Awaited<ReturnType<typeof internationalOriginals>>;
const regular = (day: string) => {
  const s = extendedResearchSession(day);
  return s && Date.parse(s.closeAt) - Date.parse(s.openAt) === 390 * 60_000;
};
type Pair = {
  session: string; prior: string; before: string; issuedAt: string; labelKnownAt: string;
  taiwan: number; taiwanPrior: string; germany: number
};
const sign = (n: number) => n > 0 ? 1 : n < 0 ? -1 : 0;

export function durationDirection(first: { twenty: number; thirty: number }, last: typeof first) {
  if (![first.twenty, first.thirty, last.twenty, last.thirty].every(v => Number.isSafeInteger(v) && Math.abs(v) < 10_000))
    throw Error("Use original basis points for both German maturities");
  return sign(first.twenty - last.twenty + first.thirty - last.thirty);
}

/** Join only observed dates. US calendar positions precede any filtering of
 * international inputs, even when one of the markets is on holiday. */
export function overseasDates({ taiwan, germany }: Pick<Records, "taiwan" | "germany">) {
  const tw = new Map(taiwan.map(row => [row.date, row])), de = new Map(germany.map(row => [row.date, row]));
  if (tw.size !== taiwan.length || de.size !== germany.length ||
    taiwan.some((r, i) => ![-1, 0, 1].includes(r.sign) || !(r.from < r.date) ||
      i > 0 && taiwan[i - 1].date !== r.from || !(Date.parse(r.date) - Date.parse(r.from) <= 16 * 86_400_000)) ||
    germany.some((r, i) => i > 0 && r.date <= germany[i - 1].date))
    throw Error("Unverified overseas chronology");
  const opens = extendedResearchSessions(from, through);
  const rows: Pair[] = [], excluded: { session: string; reason: "calendar" | "taiwan" | "germany" }[] = [];
  let twMatches = 0, deMatches = 0;
  for (const [i, session] of opens.entries()) {
    const prior = opens[i - 1], before = opens[i - 2];
    if (i < 2 || ![before, prior, session].every(regular)) {
      excluded.push({ session, reason: "calendar" });
      continue;
    }
    const first = de.get(before), last = de.get(prior), index = tw.get(session);
    if (index) twMatches++;
    if (first && last) deMatches++;
    if (!index || !first || !last) {
      excluded.push({ session, reason: !index ? "taiwan" : "germany" });
      continue;
    }
    const clock = extendedResearchSession(session)!;
    const issuedAt = newYorkTimestamp(session.replaceAll("-", "") + "T080000");
    if (!issuedAt || issuedAt <= session + "T05:30:00.000Z" || issuedAt >= clock.openAt || clock.closeAt >= boundary ||
      extendedResearchSession(prior)!.closeAt >= issuedAt) throw Error("International session is outside the prelaunch window");
    rows.push({
      session, prior, before, issuedAt, labelKnownAt: clock.closeAt, taiwan: index.sign,
      taiwanPrior: index.from, germany: durationDirection(first, last)
    });
  }
  const dropped = (why: string) => excluded.filter(x => x.reason === why).length;
  const coverage = {
    openings: opens.length, available: opens.length - dropped("calendar"), twMatches, deMatches,
    calendar: dropped("calendar"), taiwan: dropped("taiwan"), germany: dropped("germany"), paired: rows.length
  };
  return { coverage, rows, excluded };
}

export function joinPreviousSession(fund: RangeFund, dates: Pair[], prices: SessionPrice[]): TrainingRow[] {
  const index = new Map(prices.map(p => [p.session, p]));
  if (index.size !== prices.length || !RANGE_FUNDS.includes(fund)) throw Error("Incorrect domestic control set");
  function read(day: string) {
    const p = index.get(day), clock = extendedResearchSession(day);
    if (!clock || !p || !regular(day) || p.openAt !== clock.openAt || p.closeAt !== clock.closeAt ||
      clock.closeAt >= boundary || ![p.open, p.close].every(v => Number.isFinite(v) && v > 0))
      throw Error("Missing or mismatched domestic session for " + fund + " on " + day);
    return p;
  }
  const calendar = extendedResearchSessions(from, through);
  const ordinal = new Map(calendar.map((d, i) => [d, i]));
  return dates.map((point, j) => {
    const { session, prior, before, issuedAt, labelKnownAt, taiwan, taiwanPrior, germany } = point;
    const i = ordinal.get(session);
    if (i === undefined || i < 2 || calendar[i - 1] !== prior || calendar[i - 2] !== before || !regular(before) ||
      j > 0 && session <= dates[j - 1].session || issuedAt !== newYorkTimestamp(session.replaceAll("-", "") + "T080000") ||
      !(taiwanPrior < session) || !(Date.parse(session) - Date.parse(taiwanPrior) <= 16 * 86_400_000) ||
      ![taiwan, germany].every(v => [-1, 0, 1].includes(v)))
      throw Error("Wrong input date or sign");
    const prev = read(prior), target = read(session);
    if (labelKnownAt !== target.closeAt || prev.closeAt >= issuedAt || target.openAt <= issuedAt)
      throw Error("Historical decision clock crossed the target");
    return {
      id: fund + "-" + session, engineVersion: historyMethod, issuedAt, labelKnownAt,
      features: [sign(prev.close - prev.open), fund === "TLT" ? germany : taiwan], up: target.close > target.open ? 1 : 0
    };
  });
}

export function signHits(test: TrainingRow[], index: 0 | 1) {
  const active = test.filter(row => row.features[index] !== 0);
  return {
    trials: active.length, neutral: test.length - active.length,
    correct: active.filter(row => (row.features[index] > 0 ? 1 : 0) === row.up).length,
    alwaysUp: active.filter(row => row.up === 1).length
  };
}

export function compareOverseas(fund: RangeFund, rows: TrainingRow[]) {
  const n = rows.length;
  const { train, validation, test } = chronologicalSplit(rows);
  if (n < minimumDays || train.length !== Math.floor(n * .6) || validation.length !== Math.floor(n * .8) - train.length ||
    test.length !== n - train.length - validation.length || rows.some((r, i) => r.engineVersion !== historyMethod ||
      !r.id.startsWith(fund + "-") || r.labelKnownAt >= boundary || i > 0 && rows[i - 1].labelKnownAt >= r.issuedAt ||
      r.features.length !== 2 || r.features.some(x => ![-1, 0, 1].includes(x))) ||
    [0, 1].some(j => [-1, 1].some(v => !train.some(r => r.features[j] === v))))
    throw Error("Incomplete paired inputs or nonchronological split for " + fund);
  function fit(indices: number[]) {
    const project = (row: TrainingRow) => indices.map(i => row.features[i]);
    const result = trainCandidate(rows.map(r => ({ ...r, features: project(r) })), boundary);
    if (result.status !== "evaluated") throw Error("No full historical test for " + fund);
    const probabilities = test.map(r => predict(result.model, project(r)));
    return { result, probabilities };
  }
  const joint = fit([0, 1]), us = fit([0]), foreign = fit([1]);
  const model = joint.result;
  if (![us, foreign].every(x => same(x.result.split, model.split) && x.result.baseRateBrier === model.baseRateBrier &&
    x.result.coinBrier === model.coinBrier)) throw Error("Mismatched benchmark dates");
  const rate = train.filter(r => r.up === 1).length / train.length;
  const controls = [
    ["US", us.result.candidateBrier, us.probabilities],
    ["Foreign", foreign.result.candidateBrier, foreign.probabilities],
    ["Training", model.baseRateBrier, test.map(() => rate)],
    ["Even", model.coinBrier, test.map(() => .5)]
  ] as const;
  const paired = controls.map(([name, brier, p]) => {
    const delta = test.map((row, i) => (row.up - p[i]) ** 2 - (row.up - joint.probabilities[i]) ** 2);
    const improvement = brier - model.candidateBrier;
    if (Math.abs(delta.reduce((a, b) => a + b, 0) / test.length - improvement) > 1e-12)
      throw Error("Paired losses failed to reproduce");
    return { name, brier, improvement, lower: simultaneousLower(delta) };
  });
  const jointCorrect = test.filter((r, i) => (joint.probabilities[i] > .5 ? 1 : 0) === r.up).length;
  const passed = model.promoted && model.model.weights.every(x => x > 0) && paired.every(r => r.improvement > .01 && r.lower > 0);
  return {
    fund, n, ...model.split, us: signHits(test, 0), foreign: signHits(test, 1), jointCorrect,
    alwaysUp: test.filter(r => r.up === 1).length, weights: model.model.weights, paired,
    brier: model.candidateBrier, calibration: model.calibration, passed,
    clocks: digest(rows.map(r => [r.issuedAt, r.labelKnownAt])), datasets: [us, foreign, joint].map(r => r.result.datasetHash)
  };
}
