# Does option delta add information beyond open interest?

Fixed before this comparison with price outcomes, December 13, 2026. This is a private prelaunch sensitivity check for SPY, QQQ, IWM, DIA and TLT. Results on previously studied history cannot validate a production model. No post-launch target, existing reservation, social data, published direction or production parameter enters or changes.

## Inputs

- Use only the five archived November 18 one-year [SentiSense options histories](https://sentisense.ai/docs/api/options/) and the independently captured December 11 session packet. These are two vintages of the same provider. Match ticker, route, daily record, source hashes, clocks and ordered dates. Keep the source fields and all prices private under the [API terms](https://sentisense.ai/agreement/api-terms/). Data after the cutoff may authenticate a delivery but must never enter a feature.
- The December packet digest is `0afbc98d0d8802b117f3c247b488ab6ead93d1d362f4642c13dfcf0a6397fa4b`. November file digests in SPY, QQQ, IWM, DIA, TLT order follow. Require all 224 overlapping rows per fund through November 2 to agree on date, net delta, positive integer call and put open interest and positive integer contract count.

  - SPY `f015bdcdc5d9d58bb94fb5417e98f3c241e651abcdd63cc9e4867fd362c2aff9`
  - QQQ `e81b00431fc1bf3ac4a33a3340958dec7e5975d3bbf8f9f1891bf202b704322e`
  - IWM `7fd7fee2579d928775b8d84c5606d7ddd2363ae4dd030f2646096960fb195f98`
  - DIA `b3fd07775e699530494e040258de47d7067083997e4d8f1099156efb685aed7e`
  - TLT `eadbdd1e7eb307d439b4e04970a21aa46156f42fa8510ff014332fc32e9b0548`

- Use the original prelaunch [raw and split-only controls](../lib/consensus/prelaunch-domestic-prices.ts) subject to their exact index and per-fund hashes. Require equal raw and split-only open and close. Use no price on or after November 3, 2026. The private target is 1 when the regular close exceeds the open and 0 otherwise, including ties. An opening-to-close comparison never crosses an ex-date.

## Frozen comparison

Take all full sessions from the December history's first common date, December 11, 2025, through November 2, 2026. For each target at 08:00 in New York, take the exact exchange date five sessions earlier. The four intervening sessions allow for provider revisions. This is a lag assumption. No reconstructed point has a contemporaneous receipt. Shortened sessions count in the calendar and may be feature dates. Exclude shortened targets. Require the complete 21 consecutive exchange dates ending on the source date in both files. Exclude a target with any missing date, without substitution or filling.

For each fund, divide net delta by call plus put open interest. The control divides call open interest by the same denominator. Compare each ratio to its own preceding 20 values. Give one point per smaller observation and half a point per tie, divide the sum by ten and subtract one. Positive values are higher rankings. Relative ranks make a constant unit multiplier immaterial. The exposure describes options outstanding. Dealer identity and net trading direction are unknown.

Fit the existing daily learner separately for each ETF on the control alone and on the control followed by the delta rank. Split chronologically 60/20/20 using the existing purge and all ordinary sample requirements. Seal dates, inputs, policy and implementation hashes before reading price outcomes for this comparison. Do not optimize the dates, lag, feature or polarity after evaluation.

Compare paired test Brier losses against the interest-only model, the training prevalence and 0.5. Require the learner's existing research checks, a positive incremental coefficient, improvement above 0.01 against all three and a positive lower bound for each difference. Reuse the [JOLTS comparison](../scripts/research-jolts-iwm.ts) moving-block calculation with blocks of three, seed 20261213, 161,999 draws and lower quantile 0.01/405. Report all five outcomes separately. No aggregation across funds, public performance claim or automatic promotion. A research pass would call for fresh independent observations.
