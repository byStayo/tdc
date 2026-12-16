import { exchangeSession } from "./exchange-calendar.ts";
import { isFullKibotSession } from "./kibot.ts";
import type { priceDependencies } from "./price-gaps.ts";
import { recordKey, summarizeSelection } from "./price-selection.ts";

type Groups = NonNullable<ReturnType<typeof priceDependencies>>;
type Choice = { keys: string[]; forecasts: number };

function prefer(a: Choice | undefined, b: Choice) {
  if (!a || a.forecasts !== b.forecasts) return !a || a.forecasts < b.forecasts ? b : a;
  if (a.keys.length !== b.keys.length) return b.keys.length < a.keys.length ? b : a;
  return b.keys.join(",") < a.keys.join(",") ? b : a;
}

// An absent ETF date belongs to every holding window that spans it. For
// chronologically ordered gaps per fund, every dependency is an interval.
// Keep the highest score per (records used, consecutive records selected).
// When taking a record, score only windows whose LAST missing date we just
// supplied. This counts an overlapping holding period exactly once.
export function prioritizePrices(groups: Groups, skip: ReadonlySet<string> = new Set()) {
  const limits = [1, 3, 5] as const;
  const max = limits[limits.length - 1], width = max + 1;
  const records = Array.from(new Set(groups.flatMap(g => g.sessions.map(day => recordKey(g.instrument, day))))).sort();
  const position = new Map(records.map((key, i) => [key, i]));
  const ends = records.map(() => Array<number>(width).fill(0));
  for (const group of groups) {
    const size = group.sessions.length;
    if (!size || !Number.isSafeInteger(group.forecasts) || group.forecasts <= 0) throw Error("Invalid price window");
    const start = position.get(recordKey(group.instrument, group.sessions[0]))!;
    if (group.sessions.some((day, offset) => position.get(recordKey(group.instrument, day)) !== start + offset))
      throw Error("Incomplete price dependency interval");
    if (size > max) continue;
    for (let length = size; length <= max; length++) ends[start + size - 1][length] += group.forecasts;
  }
  const none = { keys: [] as string[], forecasts: 0 };
  let states = new Map<number, Choice>([[0, none]]);
  for (const [i, key] of records.entries()) {
    const next = new Map<number, Choice>();
    const keep = (used: number, run: number, choice: Choice) => {
      const state = used * width + run;
      next.set(state, prefer(next.get(state), choice));
    };
    for (const [state, choice] of states) {
      const used = choice.keys.length;
      const run = i && key.split("/")[0] === records[i - 1].split("/")[0] ? state % width : 0;
      keep(used, 0, choice);
      if (used < max && !skip.has(key)) keep(used + 1, run + 1, {
        keys: [...choice.keys, key], forecasts: choice.forecasts + ends[i][run + 1],
      });
    }
    states = next;
  }
  return limits.map(limit => {
    let best = none;
    for (const candidate of states.values()) if (candidate.keys.length <= limit) best = prefer(best, candidate);
    const { covered, horizons } = summarizeSelection(groups, new Set(best.keys));
    if (covered !== best.forecasts) throw Error("Price priority does not reproduce the missing dates");
    return { limit, ...best, horizons };
  });
}

/** Use the same calendar and price dependencies on the public roadmap and
 * private board. Never truncate a window to omit an excluded early close. */
export function pricePriorities(groups: Groups) {
  const shortened = new Set<string>();
  const days = new Set(groups.flatMap(g => g.sessions));
  const early = new Set<string>();
  for (const session of days) {
    const day = exchangeSession(session);
    if (!day) throw Error("Unreviewed price date");
    if (!isFullKibotSession(day.openAt, day.closeAt)) early.add(session);
  }
  for (const group of groups) for (const session of group.sessions) {
    if (early.has(session)) shortened.add(recordKey(group.instrument, session));
  }
  return { best: prioritizePrices(groups),
    regular: shortened.size ? prioritizePrices(groups, shortened) : null };
}
