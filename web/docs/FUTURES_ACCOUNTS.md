# Does an extra account group improve the next-session estimate?

## Fixed before matching these features to returns on December 13, 2026

This is a private historical comparison, independent of real-time admission. It reuses previously studied returns. No result counts toward a prospective test, issues a forecast, changes a family weight or permits a trade. The [CFTC futures-only table](https://publicreporting.cftc.gov/resource/gpe5-46if.json) and [original weekly reports](https://www.cftc.gov/MarketReports/CommitmentsofTraders/HistoricalViewable/index.htm) describe the same futures positions. The [agency definitions](https://www.cftc.gov/MarketReports/CommitmentsofTraders/ExplanatoryNotes/index.htm) leave the identity of nonreportable accounts unknown. Their net is the negative of the other four groups’ net sum. They are neither an independent family nor a measure of retail orders. Attribute figures to the US Commodity Futures Trading Commission under its [web policy](https://www.cftc.gov/WebPolicy/index.htm).

Compare a model of weekly changes in asset manager and leveraged fund net positions with the same model adding the change for nonreportable positions. The specific hypothesis is that growth in this last net share helps predict a higher close beyond those two published groups. For each week subtract the prior week's ratio from the current ratio, computing long minus short divided by total open interest separately for each. Check all 14 counts, both reportable totals and each side of open interest before computing ratios. Include spreads on each side. Use all five mapped futures contracts in the order SPY, QQQ, IWM, DIA and TLT. They are proxies, including Treasury bond futures for TLT.

## Calendar and originals

Require 256 consecutive reports from December 7, 2021 through October 27, 2026 across all five contracts. Cross-check 58 overlapping dated reports and all 57 printed week-to-week changes against the retained originals. Outside that overlap, use the table's own creation and version timestamps. Use New York dates. Choose the first trading day with an 8 a.m. cutoff strictly after every current row had been created. Require the prior release first, creation of both weeks within eight calendar days of observation, a cutoff within eleven days of the observation, both updated versions strictly before that cutoff and a 390-minute session. Skip shortened sessions and later revisions without rolling the label to another day. Never reuse a date.

Three startup weeks, 53 late batches, three late prior weeks, one later revision and one early close leave **195 identical dates per fund**. The ordered split is 117 training dates from September 19, 2022, 39 validation dates from February 18, 2025 and 39 test dates from February 9 through November 2, 2026. Everything ends before the first public issue.

| Artifact | SHA-256 |
| --- | --- |
| CFTC table | `2c1def4a731764e73fdfc2564d42956ac4e238d069a2cddc0cad08f1db250ca9` |
| Ordered 58 report dates and source checksums | `88acc43ad6f0925615420e146cbfad92e836b333d8b98631c844ebd0a2be8460` |
| Trading dates | `ab7b1cc9392a6a7c24ec5c00e859988bd693ff8237a1652199142d726d0bc691` |
| Complete features | `203a1d30803ca8069b9738d835269621bb19f0cadbb68eec0deeb87a14b0cb4e` |
| Manifest | `b6884c48f3e84fab0603a71f6e1a4439fd8768912d2c20129400cbf20b9c2bdd` |
| Prior domestic price study | `23a67560fef0f4708a2a97c89591012278d380cebd41f62df7b99e92a15d044c` |

## One comparison per fund

Use the retained private raw and split-only series only if both exactly match the original [prelaunch price controls](../lib/consensus/prelaunch-domestic-prices.ts). The outcome is one when the same session's regular close strictly exceeds its regular open. Ties are zero and counted. Only the five prespecified comparisons are eligible. Fit each model with the existing [training method](../lib/consensus/learning.ts), standardizing with training data and choosing among 0.01, 0.1, 1 and 10 by validation Brier score without a refit. Compare the expanded model with the two-input model, training prevalence and 0.5 on identical dates. Track hits using a strict 0.5 threshold.

For each of the 15 paired mean squared error differences, control minus expanded, generate 10,000 circular moving-block draws of five consecutive weekly observations per block, truncated to 39. Restart with 20261213 per comparison. Update the unsigned 32-bit state with `1664525 * state + 1013904223` and select the starting index by scaling to 39 and rounding down. Use the sorted zero-based draw `floor(10000 * 0.05 / 15)` as the simultaneous one-sided lower bound. A positive result requires a positive fitted coefficient for the extra input, a mean improvement **strictly greater than 0.01** against all three controls and three strictly positive lower bounds. No pooling for selection, alternate signs, revised cutoffs, feature search or retraining after scoring. The short test window and reused historical dates limit any inference.
