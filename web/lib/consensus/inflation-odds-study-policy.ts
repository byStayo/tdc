import { PREMARKET_STUDY_POLICY } from "./premarket-study-policy.ts";

/** One predeclared directional contrast for SPY. No search over strikes,
 * targets, forecast horizons, cutoffs, signs or later-revised releases. */
export const INFLATION_ODDS_POLICY = {
  method: "as-issued-core-cpi-acceleration-odds-spy-v1",
  instruments: ["SPY"],
  family: "events",
  target: PREMARKET_STUDY_POLICY.target,
  source: "PredictionMarketsPicks, Kalshi CPI Inflation Probability Tracker, https://predictionmarketspicks.com/tools/inflation-tracker under CC BY 4.0. KXCPICOREYOY for the next scheduled first release and threshold exactly equal to the preceding BLS all-items-less-food-and-energy annual percentage change. The actual release must set both the threshold and the next release date.",
  inputs: "Control is the preceding first-reported annual core CPI rate in percent. Candidate is 50 minus 100 times the exchange-implied probability that the new annual rate strictly exceeds that rate. Require a positive integer 24-hour contract volume. Lower priced odds of acceleration are hypothesized to favor positive SPY open-to-close returns conditional on the last reported level. No zero-volume fallback, neighboring strike, future price, headline substitution, hand-picked venue or alternate transform.",
  enrollment: "Use only the final as-issued edition publicly confirmed on the target New York morning before the opening bell. Replay the exact credited quote and BLS original. Require a unique timestamp after registration and strictly after the immediately preceding regular US close, before cutoff or at cutoff and less than 24 hours old at the target open. Require an ordinary target session with the next CPI announcement strictly after its close. Count at most one observation per target session. No historical enrollment or retrospective source substitution.",
  custody: "SPY only. " + PREMARKET_STUDY_POLICY.custody,
  partition: PREMARKET_STUDY_POLICY.partition,
  model: "Standardized logistic regression of the last BLS reading plus the transformed acceleration probability versus the BLS reading alone, training prevalence and 0.50. Use 600 gradient steps, penalties 0.01, 0.1, 1, 10, lowest validation Brier score, first on ties. Require a strictly positive incremental candidate coefficient.",
  inference: "Require Brier improvement greater than 0.01 against each comparator, all paired block-bootstrap 95% lower endpoints positive and each one-sided p at most 0.01/(15 families * 5 funds * 3 tests). Separate review of repeat monthly contract exposure is required before any live use. This study cannot promote itself, consume an earlier holdout or change a production policy.",
  train: 300,
  validation: 100,
  test: 100,
  alpha: 0.01 / (15 * 5 * 3),
} as const;
