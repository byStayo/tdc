import { PREMARKET_STUDY_POLICY } from "./premarket-study-policy.ts";

export const OPTION_PRESSURE_POLICY = {
  method: "as-issued-option-turnover-four-funds-v1",
  family: "options",
  instruments: ["QQQ","IWM","DIA","TLT"],
  target: PREMARKET_STUDY_POLICY.target,
  source: "SentiSense ETF options history, one-year window. Last trading session strictly before the edition day, also the immediate prior exchange session at target open. All five ETFs including SPY must have matched native receipts. No next-day open interest, customer reports, live chains or reconstructed old vintages.",
  inputs: "Within each ETF use the current value versus the 60 exchange sessions ending five sessions before it. Quintile 1 through 5 is 1 plus floor(5 * midrank fraction), capped at 5. Control is 3 minus the quintile of (iv25p - iv25c)/atmIv. Candidate is 3 minus the quintile of put volume share less put share of going-in open interest. A shift toward call turnover relative to the existing book is hypothesized to predict higher odds of a positive next-session return conditional on relative downside IV. Opening, closing and trade initiator are unknown.",
  enrollment: "Decision after registration on the target morning from the final public edition before an ordinary opening bell. Reconstruct the exact ranks from the sealed 65-session input window already captured by its cutoff. Require the window receipt after registration. Count each fund and session once, no retrospective admissions. SPY keeps its original term-structure study.",
  custody: PREMARKET_STUDY_POLICY.custody,
  partition: PREMARKET_STUDY_POLICY.partition,
  model: "Standardized logistic regression of control and candidate versus control alone, training prevalence and 0.50. Use 600 gradient steps, penalties 0.01, 0.1, 1, 10, lowest validation Brier, first on ties. Require a strictly positive incremental candidate coefficient. One attempt per fund.",
  inference: "Require Brier improvement greater than 0.01 against each comparator, all paired block-bootstrap 95% lower endpoints positive and each one-sided p at most 0.01/(15 families * 5 funds * 3 tests). No automatic promotion or reassignment of protected dates.",
  train:300, validation:100, test:100, alpha:0.01/(15*5*3),
} as const;
export const OPTION_PRESSURE_SHA = "d182a3bf785601b2577c842bcc1ef80e754ab44a916c05a363f3827640c15769";
