# One change to the options measure

## Frozen before observing comparison scores

The original [fifteen-family specification](FIFTEEN_STUDY.md) and [calendar extension](FIFTEEN_EXTENSION.md) reached 275 common dates. The first scoring attempt stopped at the variation check before writing any forecasts or scores. It reached DIA after fitting the first three funds in memory. No score was reported or used to choose a replacement. This is an exploratory comparison. Do not represent it as a new live validation or an independent test of a trading strategy.

The CFTC's combined and futures-only asset manager net changes for DJIA × $5 are identical on all the selected dates. Their difference contains no variation for DIA. The [original twelve-input comparison](CONFLUENCE_STUDY.md) therefore had only eleven varying predictors for DIA. Leave that earlier record intact. The first all-family definition remains ineligible. Check this before reading domestic prices again.

## One rule for all five contracts

Use the same immutable [CFTC TFF reports](https://publicreporting.cftc.gov/Commitments-of-Traders/TFF_All/udgc-27he) for all five contracts. The [CFTC definition](https://www.cftc.gov/MarketReports/CommitmentsofTraders/ExplanatoryNotes/index.htm) measures options open interest on a futures-equivalent basis. For each contract subtract futures-only open interest from combined open interest. Take the difference between that amount and its value seven days earlier. Divide by the current week's futures-only open interest. This measures change in total options activity across all account groups. It is not a claim that the positions are bullish or bearish. Asset-manager futures changes remain the institutions input. The joint omission of both CFTC features remains mandatory.

Use this replacement in the fifteen-input fit and the matched twelve-input comparison. Change no other predictor, scaling procedure, time, session, date split, model, baseline, acceptance threshold or omission. Require five complete records for every date. All five normalized inputs vary over 45 reports in training. The last 55 dates on each fund are still used for historical tests only.

## Identity and repeatability

The unchanged calendar digest is `544a6aded7053509d1a38c2fc2cfbb5fa26e1b586bf72bc348dd4d7067745850`. Original panel digest `d444f2e9ac194a7f36007ff220ebff1cacf554b199b57dbaf997fe45182725f9`. Raw CFTC digest `54c6c9bae2f7036e31e3421211bea17ca049d3f442e6e383c85ee48b28df7813`. No additional provider call, selection between outcomes, substitute date or holdout access is allowed.

From `web`, the original `npm run consensus:research-fifteen -- --inputs` verifies the panel. The original scoring command reports the constant DIA column. Use `npm run consensus:research-fifteen -- --interest --inputs` to freeze the additional input separately before `npm run consensus:research-fifteen -- --interest --seal`. Use `npm run consensus:research-fifteen -- --interest` for offline replay and `python3 -B scripts/verify-fifteen.py` for the independent reconstruction. The private board depends on all four original files. Neither comparison authorizes votes or publication of the raw data.
