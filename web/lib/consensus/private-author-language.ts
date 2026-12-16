import { MINIMUM_PARTICIPANTS as minimum, type LanguageCue } from "./bluesky.ts";
import type { Affect } from "./fund-affect.ts";

export const AUTHOR_CHECK = "stocktwits-language-comparison-v1";
type Side = "upward" | "downward";
type Features = { strict: LanguageCue; claim: LanguageCue; outlook: LanguageCue; position: LanguageCue;
  tone: LanguageCue; finance: Affect; affect: Affect };
const clear = (cue: LanguageCue): cue is Side => cue === "upward" || cue === "downward";
const side = (value: Affect): LanguageCue =>
  value === "positive" ? "upward" : value === "negative" ? "downward" : "unclassified";

function agree(cues: LanguageCue[]): LanguageCue {
  const unique = new Set(cues.filter(clear));
  if (cues.includes("mixed") || unique.size > 1) return "mixed";
  return unique.has("upward") ? "upward" : unique.has("downward") ? "downward" : "unclassified";
}

/** Two separate questions. Exposure and explicit statements are never inferred from mood.
 * The broader check only estimates the person's tag. It cannot supply a fund direction. */
export function languageViews(inputs: Features) {
  const direct = agree([inputs.strict, inputs.claim, inputs.outlook, inputs.position]);
  const words = side(inputs.finance);
  const description = direct === "unclassified" ? inputs.tone : direct;
  const sentiment = description === "unclassified" ? agree([words, side(inputs.affect)]) : description;
  return { strict: inputs.strict, direct, words, sentiment };
}

function counter() {
  let covered = 0, correct = 0, up = 0;
  return {
    add(prediction: LanguageCue, tag: Side) {
      if (!clear(prediction)) return;
      covered++;
      if (prediction === tag) correct++;
      if (tag === "upward") up++;
    },
    finish() {
      return { covered, matched: covered >= minimum ? correct : null,
        majority: covered >= minimum ? Math.max(up, covered - up) : null };
    }
  };
}

type Values = ReturnType<typeof languageViews>;
export function authorLanguageCheck() {
  let tagged = 0;
  const strict = counter(), direct = counter(), words = counter(), sentiment = counter();
  const common = counter(), commonWords = counter();
  return {
    add(features: Values, tag: Side) {
      ++tagged;
      strict.add(features.strict, tag);
      direct.add(features.direct, tag);
      words.add(features.words, tag);
      sentiment.add(features.sentiment, tag);
      if (clear(features.sentiment) && clear(features.words)) {
        common.add(features.sentiment, tag);
        commonWords.add(features.words, tag);
      }
    },
    finish() {
      if (tagged < minimum) return null;
      return {
        tagged, strict: strict.finish(), direct: direct.finish(), words: words.finish(),
        sentiment: sentiment.finish(), common: { ...common.finish(), finance: commonWords.finish().matched }
      };
    }
  };
}

type Counts = NonNullable<ReturnType<ReturnType<typeof authorLanguageCheck>["finish"]>>;
export type LanguageTrial = { method: string; cutoff: string; all: Counts; hour: Counts | null };
const valid = (n: unknown, cap: number): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= cap;
const exact = (r: unknown, keys: string) => !!r && typeof r === "object" && Object.keys(r).sort().join() === keys;
type Sample = Counts["sentiment"];
function sample(r: Sample, cap: number) {
  return r && valid(r.covered, cap) && (r.covered < minimum ?
    r.matched === null && r.majority === null :
    valid(r.matched, r.covered) && valid(r.majority, r.covered) && r.majority * 2 >= r.covered);
}

function subset(a: Sample, b: Sample) {
  const gap = b.covered - a.covered;
  if (gap < 0) return false;
  return a.covered < minimum || (["matched", "majority"] as const).every(k =>
    a[k]! <= b[k]! && b[k]! - a[k]! <= gap);
}

const methods = ["strict", "direct", "words", "sentiment"] as const;
function consistent(r: Counts, max: number) {
  if (!exact(r, "common,direct,sentiment,strict,tagged,words") || !valid(r.tagged, max) || r.tagged < minimum ||
    !methods.every(k => exact(r[k], "covered,majority,matched") && sample(r[k], r.tagged)) ||
    !exact(r.common, "covered,finance,majority,matched") || !sample(r.common, r.tagged)) return false;
  const other = { ...r.common, matched: r.common.finance };
  return sample(other, r.tagged) && subset(r.direct, r.sentiment) && subset(other, r.words) && subset(r.common, r.sentiment) &&
    r.words.covered + r.sentiment.covered - r.common.covered <= r.tagged;
}

function reduced(r: Counts) {
  function outlook(x: Sample) {
    if (x.covered < minimum) return null;
    return { ...x, coveragePct: Math.round(100 * x.covered / r.tagged),
      agreementPct: Math.round(100 * x.matched! / x.covered) };
  }
  return { tagged: r.tagged, strict: outlook(r.strict), explicitOrPosition: outlook(r.direct),
    financial: outlook(r.words), tagEstimate: outlook(r.sentiment),
    shared: r.common.covered >= minimum ? { ...r.common } : null };
}

/** The caller additionally verifies expiry, five complete deliveries and the native tag count. */
export function checkedLanguageTrial(trial: LanguageTrial | null | undefined, cutoff: string, tagged: number,
  strict: number, finance: Sample) {
  if (!trial || !exact(trial, "all,cutoff,hour,method") || trial.method !== AUTHOR_CHECK ||
      trial.cutoff !== cutoff || !consistent(trial.all, 2400) || trial.all.tagged !== tagged ||
      trial.all.strict.covered !== strict || !finance ||
      trial.all.words.covered !== finance.covered || trial.all.words.matched !== finance.matched ||
      trial.all.words.majority !== finance.majority) return null;
  const hour = trial.hour;
  if (hour !== null && (!consistent(hour, tagged) ||
      !methods.every(k => subset(hour[k], trial.all[k]) &&
        trial.all[k].covered - hour[k].covered <= tagged - hour.tagged) ||
      !subset(hour.common, trial.all.common) ||
      trial.all.common.covered - hour.common.covered > Math.min(
        trial.all.words.covered - hour.words.covered, trial.all.sentiment.covered - hour.sentiment.covered) ||
      trial.all.words.covered - hour.words.covered + trial.all.sentiment.covered - hour.sentiment.covered -
        (trial.all.common.covered - hour.common.covered) > tagged - hour.tagged ||
      trial.all.direct.covered - hour.direct.covered > trial.all.sentiment.covered - hour.sentiment.covered ||
      !subset({ ...hour.common, matched: hour.common.finance },
        { ...trial.all.common, matched: trial.all.common.finance }))) return null;
  return { method: AUTHOR_CHECK, all: reduced(trial.all), lastHour: hour && reduced(hour) };
}
