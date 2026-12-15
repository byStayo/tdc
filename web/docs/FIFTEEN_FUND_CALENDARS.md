# Do independent ETF calendars help the fifteen-family model?

## Historical test specified December 15, 2026 before joining these additional outcomes

When one ETF lacks a reliable premarket record, another can still have all fifteen historical inputs. Test two questions. Can the unchanged model predict on those extra dates? Does adding the available training examples improve later results on the same test dates?

This is a private retrospective experiment. Use the same [source definitions and attribution](FIFTEEN_STUDY.md), [calendar extension](FIFTEEN_EXTENSION.md), [twelve underlying inputs](CONFLUENCE_STUDY.md), [CFTC option amendment](FIFTEEN_INTEREST.md) and [original expanding comparison](FIFTEEN_WALK_FORWARD.md). Those studies used later source vintages and some of the same dates. These dates cannot count toward live approval. X measures attention. It supplies no direction from post text. Several other historical inputs are proxies too. Keep all records and scores on the publisher. Do not consume a new holdout, settle any forecast or approve a rule.

## Evidence before outcomes

Reconstruct the 398 consecutive candidate records in the earlier study from January 4, 2024 through May 1, 2026. Keep its exclusion of original twelve-input indices 416 and later. Verify every source, clock, original weekly options calculation, both analyst vintages, all 175 premarket files, all prior-session and issue-time constraints and the X minimum of ten authors **for each of the five funds**. Keep the global social denominator and the original 18 social exclusions. Use the same premarket definition on the fund under test. A missing premarket measurement for a different fund is the sole permitted difference. Never fill an observation, move the date, select a price basis or change the label.

The prior exclusion records predict the following counts. Check the exact sorted dates against them before loading the domestic label file. A matched fund-day requires all fifteen measurements.

| Fund | All matched dates | Additional training before the first test | Additional test dates | All test dates |
| --- | ---: | ---: | ---: | ---: |
| SPY | 374 | 24 | 75 | 225 |
| QQQ | 364 | 17 | 72 | 222 |
| IWM | 361 | 15 | 71 | 221 |
| DIA | 323 | 24 | 24 | 174 |
| TLT | 348 | 19 | 54 | 204 |

Preserve the original cohort digest `d444f2e9ac194a7f36007ff220ebff1cacf554b199b57dbaf997fe45182725f9`, interest digest `b793b81cd476d9c8b8bc30cfae30915ab335e4b9e15b9dbf3fe5f278c579ec51`, original joined digest `e91bef2d7ef4947c78498f3a2c15adaf5e2c6909a0a2a317d8ed5ddcfcd57495` and original forecast digest `dfd277ba3210032f0dad2ed736b7e32a41675427311763ed4faadebc7ee05db3`. Match all original features, price sources and original forecast probabilities. Verify all additional dates against both as-traded and split-only prices. A label is one for a close strictly above that session's open. Count ties separately.

## Forecasting without outcome access

Use the original six test boundaries on September 19 and November 8 of 2024, then January 6, March 17, July 17 and September 26 of 2025. Start each fold on the named date and stop it immediately before the next boundary. Include all remaining eligible days in the final fold. Each fold must contain its exact 25 original dates. The first history of 125 common dates expands by 25 per fold. In the augmented fit include every earlier eligible record for this ETF. Each previous label must precede the next issue. Supply only identifiers, clocks of issue and fifteen features for the test rows. Never read a test outcome to select a penalty or fit for its fold.

Use all 34 original feature sets, the same 600 updates at 0.08, per-fit training scaling, penalty grid 0.01, 0.1, 1, 10 and first minimum of Brier error on the final 25 past observations. Refit on all known observations at that boundary. Use the two original recipes, joint probability and equal average of fifteen single-input probabilities. Predict a rise strictly above 0.5. Separately measure majority vote among the fifteen single models. Seal forecasts before scoring.

## Decisions

Report the unchanged and augmented outcomes on the same dates, then separately on the original and additional dates. Compare both augmented recipes on all test dates to six controls using Brier loss. These are the matched original recipe on common training only, the augmented twelve-input, three macro and technical fits, the augmented training frequency and a fixed probability of 0.5. Use the original fifteen family omission and individual versus frequency and versus 0.5 comparisons. Test no alternative split or estimator.

For each fund resample its own ordered test dates in circular blocks of ten observations with truncation to the original count. Use 50,000 draws and the original unsigned generator seeded at 20261215, multiplying by 1664525 and adding 1013904223 before each block, modulo 2^32. Select each first index by multiplying the result by the date count, dividing by 2^32 and rounding down. Reuse the draws for all comparisons within a fund. Gain is control loss less candidate loss. Use zero-based order statistic 8, rounding down 50000 × 0.05 / 285 for 60 recipe and 225 family comparisons combined. A candidate clears this historical screen only if every required gain is strictly above 0.01 with a positive lower bound. No separate screen for subsets or pooled result. Never treat correlated ETFs as independent trials. Report sample size and uncertainty even if nothing passes.
