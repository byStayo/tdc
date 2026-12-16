# Does a change in leveraged funds’ options exposure predict the next session?

Recorded December 15, 2026, before evaluating this rule. This is a diagnostic on reused history. The original futures and hedge screens have already seen the outcomes. No result can qualify a vote or fill a reserved cohort.

## Frozen inputs

Use the 195 original release mornings in [the futures comparison](FUTURES_ACCOUNTS.md) and the 15 official [CFTC source captures](HEDGE_POSITIONS.md) previously reconciled between Socrata and annual files. Require every original, verify both contract dates and all baseline features, and keep every fund on the same dates. Use only rows created and last updated before the original 8 a.m. New York cutoff. Do not move late or missed observations. The ordered panel of changes, controls and dates has SHA-256 `440ff093044c0bf6135300d9fe451be1f7cd6b32ca78e7038df88bb38331d09f`.

## One rule, no fitting

Use [the panel's five contract matches](CFTC_OPTION_CHANGE.md). The predictor is the change between reports in leveraged funds' combined long less short position, after subtracting the futures-only long less short position on each date. Greater than two futures equivalents predicts a close above the regular open. Less than negative two predicts otherwise. Abstain inside the closed interval from negative two to two. No scaling, inversion, fitted coefficients, trigger search, VIX input, reinvestment or trading performance.

Use the exact sealed domestic price controls with matching raw and split-only records. Exclude all post-launch data. Match each regular opening and settlement to the corresponding session clock. Report ties, abstentions, calls and correct directions by fund for the original 117, 39 and 39 dates. Ties count as no rise. The final period runs from February 9 through November 2, 2026.

## Comparisons

For each call compare correctness with always predicting a rise, a fair random direction (expected correctness 0.5) and the sign of change in the same group's raw futures-only net contracts (score 0.5 for no change). Set the paired difference to zero for an option abstention so every test series retains the 39 original dates. Report controls on those same calls. Separate means for the first two periods are descriptive only.

Use the existing one-sided weekly lower bound on each of the 15 final differences. Use 10,000 circular moving-block samples of five consecutive dates, truncated at 39, resetting the existing generator (seed 20261213) per comparison. Take sorted index 33, with the 5% familywise tail divided across the 15 comparisons. A positive screen for a fund requires an average advantage greater than one percentage point and strictly positive lower bounds against all three controls. Reconstruct the inputs, forecasts, prices, controls and bounds independently in Python. Keep details and outcomes private. Report all funds, including failed tests.
