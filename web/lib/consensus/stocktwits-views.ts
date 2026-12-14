/** One completed, equal-depth private reading. Never save text, IDs or pair-level labels. */
import { createHash } from "node:crypto";
import { MINIMUM_PARTICIPANTS as minimum, type LanguageCue } from "./bluesky.ts";
import { FINANCIAL_LANGUAGE_METHOD } from "./fund-finance-language.ts";
import { AUTHOR_CHECK } from "./private-author-language.ts";

type Side = "upward" | "downward";
type Split = Record<Side, number>;
const count = (s: Split) => s.upward + s.downward;
const empty = (): Split => ({ upward: 0, downward: 0 });
const method = "stocktwits-fund-check-v1";
const sum = (record: unknown) => createHash("sha256").update(JSON.stringify(record)).digest("hex");

function measure() {
  const sides = empty(), pairedTags = empty();
  let agree = 0;
  return {
    add(text: LanguageCue, tag: Side | null) {
      if (text !== "upward" && text !== "downward") return;
      sides[text]++;
      if (tag) {
        pairedTags[tag]++;
        if (text === tag) agree++;
      }
    },
    finish() {
      if (count(sides) < minimum) return null;
      const paired = count(pairedTags);
      const comparison = paired >= minimum ? {
        paired, agree, majority: Math.max(pairedTags.upward, pairedTags.downward),
      } : null;
      return { ...sides, comparison };
    },
  };
}

/** Call only after excluding copies and reducing to the latest eligible text per author.
 * The label is used only after the text scores have already been computed. */
export function fundLanguageCheck(fund: string, cutoff: string) {
  const positions = measure(), finance = measure(), tags = empty();
  let people = 0;
  return {
    add(position: LanguageCue, financial: LanguageCue, tag: Side | null) {
      people++;
      if (tag) tags[tag]++;
      positions.add(position, tag);
      finance.add(financial, tag);
    },
    finish() {
      const result = people < minimum ? null : {
        people, tags: count(tags) >= minimum ? tags : null, positions: positions.finish(), finance: finance.finish(),
      };
      const data = { method, positionMethod: AUTHOR_CHECK, financeMethod: FINANCIAL_LANGUAGE_METHOD, fund, cutoff, result };
      return { ...data, sha256: sum(data) };
    },
  };
}

export type FundCheck = ReturnType<ReturnType<typeof fundLanguageCheck>["finish"]>;
type Reading = NonNullable<FundCheck["result"]>;
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0;
function validSide(side: Reading["finance"], people: number, tags: Split | null) {
  if (side === null) return true;
  if (!side || !natural(side.upward) || !natural(side.downward) || count(side) < minimum || count(side) > people)
    return false;
  const available = tags ? count(tags) : 0;
  const lower = Math.max(0, count(side) + available - people);
  const pair = side.comparison;
  if (pair === null) return lower < minimum;
  if (!tags || !pair || !natural(pair.paired) || !natural(pair.agree) || !natural(pair.majority) ||
      pair.paired < Math.max(lower, minimum) || pair.paired > Math.min(count(side), available) ||
      pair.agree > pair.paired || pair.majority > pair.paired || pair.majority * 2 < pair.paired) return false;
  // For either possible majority sign, a paired two-by-two table must fit
  // inside the independently reported counts for this fund.
  return [pair.majority, pair.paired - pair.majority].some(up => {
    const down = pair.paired - up;
    if (up > tags.upward || down > tags.downward) return false;
    // x is the number of matching positive tags. The remaining matches
    // are negative. Each mismatch consumes the opposite text sign.
    const minX = Math.max(0, pair.agree - down, Math.ceil((up + pair.agree - side.downward) / 2));
    const maxX = Math.min(up, pair.agree, Math.floor((side.upward - down + pair.agree) / 2));
    return minX <= maxX;
  });
}

export function validFundCheck(check: FundCheck, fund: string, cutoff: string,
  summary: { people: number; tags: Split | null } | null) {
  if (!check || check.fund !== fund || check.cutoff !== cutoff || check.method !== method ||
      check.positionMethod !== AUTHOR_CHECK || check.financeMethod !== FINANCIAL_LANGUAGE_METHOD) return false;
  const { sha256, ...saved } = check;
  if (sum(saved) !== sha256) return false;
  const r = check.result;
  if (summary === null) return r === null;
  if (!r || r.people !== summary.people || sum(r.tags ?? null) !== sum(summary.tags) ||
      !validSide(r.positions, r.people, summary.tags) || !validSide(r.finance, r.people, summary.tags)) return false;
  // Project only named values. Unknown fields cannot enter the digest.
  const safe = (side: Reading["finance"]) => side === null ? null : {
    upward: side.upward, downward: side.downward,
    comparison: side.comparison === null ? null : {
      paired: side.comparison.paired, agree: side.comparison.agree, majority: side.comparison.majority,
    },
  };
  return sum({ people: r.people, tags: summary.tags, positions: safe(r.positions), finance: safe(r.finance) }) === sum(r);
}
