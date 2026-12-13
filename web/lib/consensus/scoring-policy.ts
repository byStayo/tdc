/** Collection and as-issued replay share the same declared normalization policy. */
import { dailyRuleBook } from "./daily-rule-book.ts";
import { applyScoringPolicy as normalize } from "./engines/v2.ts";
import { dailyPolicy } from "./engines/v3.ts";
import type { Snapshot } from "./types.ts";

export { signalScore } from "./engines/v2.ts";

export const applyScoringPolicy: (snapshot:Snapshot)=>Snapshot = !dailyRuleBook.rows.length ? normalize :
  snapshot=>dailyPolicy({...snapshot,engineVersion:dailyRuleBook.current});
