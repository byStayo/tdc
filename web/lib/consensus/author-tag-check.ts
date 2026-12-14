import { createHash } from "node:crypto";
import { MINIMUM_PARTICIPANTS as minimum, type LanguageCue } from "./bluesky.ts";
import { comparisonSize } from "./stocktwits-discussion.ts";
import { AUTHOR_CHECK } from "./private-author-language.ts";

// Fixed before the first eligible sample. This is a diagnostic of the existing
// label-blind text rule. No model fit, price or per-person record belongs here.
const method = "stocktwits-recent-two-sided-v1";
export const TAG_CHECK_START = "2026-12-14T22:40:00.000Z";
const day = 86_400_000;
const max = 5 * comparisonSize;
type Tag = "upward" | "downward";
type Total = { covered: number; matched: number | null; majority: number | null };
type Pair = { authors: number; matched: number };
type Bounds = { cutoff: string; up: Pair; down: Pair };
const hash = (data: Bounds) => createHash("sha256")
  .update(JSON.stringify([method, AUTHOR_CHECK, startOf(data.cutoff), data.cutoff, data.up, data.down])).digest("hex");
const startOf = (cutoff: string) => Math.max(Date.parse(TAG_CHECK_START), Date.parse(cutoff) - day);
const count = (x: number) => Number.isSafeInteger(x) && x >= 0 && x <= max;
function valid(p: Pair) {
  return !!p && Object.keys(p).sort().join() === "authors,matched" &&
    count(p.authors) && count(p.matched) && p.authors >= minimum && p.matched <= p.authors;
}

/** Only after cross-fund deduplication and blind interpretation of the latest
 * original. No fallback to an earlier, easier or tagged post. */
export function authorTagCheck(cutoff: string) {
  const start = startOf(cutoff), end = Date.parse(cutoff);
  const up = { authors: 0, matched: 0 }, down = { authors: 0, matched: 0 };
  return {
    add(at: number, guess: LanguageCue, tag: Tag) {
      if (!Number.isSafeInteger(at) || !(start < at && at <= end) ||
          (guess !== "upward" && guess !== "downward")) return;
      if (tag !== "upward" && tag !== "downward") return;
      const group = tag === "upward" ? up : down;
      group.authors++;
      if (guess === tag) group.matched++;
    },
    finish() {
      if (!valid(up) || !valid(down) || up.authors + down.authors > max) return null;
      const data = { cutoff, up: { ...up }, down: { ...down } };
      return { method, ...data, sha256: hash(data) };
    },
  };
}
export type TagCheck = NonNullable<ReturnType<ReturnType<typeof authorTagCheck>["finish"]>>;

function choose(n: number, k: number) {
  let value = 1n;
  for (let i = 1; i <= Math.min(k, n - k); i++)
    value = value * BigInt(n + 1 - i) / BigInt(i);
  return value;
}

/** P(at least the observed matches) under label shuffles preserving both
 * margins. This is an exact descriptive reference, not a trading test.
 * Start at the observed upper-left count, then use the hypergeometric ratio.
 * Round up, including at the smallest nonzero displayed probability. */
export function shuffledTailPpm(up: Pair, down: Pair) {
  if (!valid(up) || !valid(down) || up.authors + down.authors > max) throw Error("Invalid paired counts");
  const a = up.authors, b = down.authors, k = up.matched + b - down.matched;
  const denominator = choose(a + b, k);
  let mass = choose(a, up.matched) * choose(b, k - up.matched), tail = mass;
  for (let x = up.matched; x < Math.min(a, k); x++) {
    mass = mass * BigInt((a - x) * (k - x)) / BigInt((x + 1) * (b - k + x + 1));
    tail += mass;
  }
  return Number((tail * 1_000_000n + denominator - 1n) / denominator);
}

export function checkedAuthorTags(check: TagCheck | null | undefined, cutoff: string, parent: Total | null) {
  if (!check || check.method !== method || !parent || check.cutoff !== cutoff ||
      Object.keys(check).sort().join() !== "cutoff,down,method,sha256,up" ||
      !(startOf(cutoff) < Date.parse(cutoff)) || !valid(check.up) || !valid(check.down) ||
      hash(check) !== check.sha256) return null;
  const { up, down } = check;
  const authors = up.authors + down.authors, matched = up.matched + down.matched;
  const majority = Math.max(up.authors, down.authors);
  if (!count(parent.covered) || parent.matched === null || !count(parent.matched) ||
      parent.majority === null || !count(parent.majority) || authors > parent.covered ||
      matched > parent.matched || authors - matched > parent.covered - parent.matched ||
      majority > parent.majority || authors - majority > parent.covered - parent.majority) return null;
  const percent = (score: number) => Math.round(1000 * score) / 10;
  const bull = up.matched / up.authors, bear = down.matched / down.authors;
  return {
    method, reference: "Author sentiment tags", fromExclusive: new Date(startOf(cutoff)).toISOString(),
    through: cutoff, authors, matched, majority,
    bullish: { authors: up.authors, matched: up.matched, recallPct: percent(bull) },
    bearish: { authors: down.authors, matched: down.matched, recallPct: percent(bear) },
    balancedAgreementPct: percent((bull + bear) / 2),
    shuffleTailUpperPpm: shuffledTailPpm(up, down),
  };
}
