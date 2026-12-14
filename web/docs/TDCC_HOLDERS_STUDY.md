# Does growth in the number of Taiwanese ETF holders anticipate US direction?

This is one exploratory test fixed on December 14, 2026 before joining the archive to prices. These ETF prices have already been used in other historical work. A pass can justify a separate replication. This study has no authorization to change a vote, admit a test label, publish a price or touch an issued outcome.

## Sources and use

Taiwan Depository & Clearing Corporation, 2026, [集保戶股權分散表 (Table for Spread of Shareholdings under TDCC Custody), open dataset 1-5](https://data.gov.tw/dataset/11452), catalogue 11452, no separate data version specified. The Open Data is made available to the public under the Open Government Data License, User can make use of it when complying to the condition and obligation of its terms. [Open Government Data License 1.0](https://data.gov.tw/license) · [English terms](https://data.gov.tw/en/license) · [Official CSV](https://opendata.tdcc.com.tw/getOD.ashx?id=1-5) · [Tier definitions](https://schema.gov.tw/gsp/frontstage/resource.download/9f7d9184-20a0-49eb-b7dd-96e23686c4ef). The Daily Consensus calculates the holder changes and comparisons.

[The depositary](https://www.tdcc.com.tw/portal/zh/smWeb/qryStock) groups holdings by ID on the final business day of each week. The [public archive](https://github.com/wirelessr/tdcc-opendata-archive/tree/1a7bf43d886dac3e82f9d32114408333fac4a9c9) preserves weekly snapshots. Require the archive's December 11 CSV to match the separately captured official file byte for byte. Keep the raw files and analytical results private. [Kibot's evaluation terms](https://www.kibot.com/license.html) apply to the separate US price check.

| Taiwan listing | US comparison | Shared benchmark |
| --- | --- | --- |
| [Yuanta 00646](https://www.yuantaetfs.com/product/detail/00646/Basic_information) | [SPY](https://www.ssga.com/us/en/intermediary/etfs/spdr-sp-500-etf-trust-spy) | S&P 500 |
| [Fubon 00662](https://www.fubon.com/asset-management/ph/NASDAQ00662/index.html) | [QQQ](https://www.invesco.com/qqq-etf/en/home.html) | Nasdaq-100 |
| [Cathay 00668](https://www.cathaysite.com.tw/fund-details/E93) | [DIA](https://www.ssga.com/us/en/intermediary/etfs/spdr-dow-jones-industrial-average-etf-trust-dia) | Dow Jones Industrial Average |
| [Yuanta 00679B](https://yuantaetfs.com/product/detail/00679B/Basic_information) | [TLT](https://www.ishares.com/us/products/239454/ishares-20-year-treasury-bond-etf) | ICE US Treasury 20+ Year Bond Index |

These are holdings of separate local securities. Currency, timing, creation activity, special accounts and motives can differ. A higher holder count cannot establish net buying, investor type or US ETF ownership. No verified local Russell 2000 counterpart was found. Exclude IWM. Match the codes exactly after removing right padding, excluding 00668K. The [November 00662 split](https://www.twse.com.tw/zh/ETFortune/announcement?company=A00010&date=20260910&fund=00662&seq=1&type=all) came after the study window.

## Fixed measurements

1. Freeze the original GitHub commit for each of the 27 weekly reports from April 30 through October 30, 2026. The earlier 2021 backfill lacks a contemporary archive date. Later dates cannot supply historical targets. Require consecutive ISO weeks and all four listings in every report. Use rows 1–15 for the holdings bands. Reconcile the holder count to row 17. Subtract row 16's adjustment from summed shares and require agreement with row 17. Never add another holder for that adjustment. Stop if a selected row or report fails.
2. For three consecutive weeks with holder counts A, B and C, compare C/B with B/A by taking the sign of A×C − B². Faster participation growth predicts an up session, slower growth predicts a down session. An exact tie abstains. The premise is that accelerating participation could signal demand. Use this single polarity and no optimized parameters.
3. For each group use the first US regular session strictly after both the third week's Friday and the latest of the three GitHub commit dates in New York. These archive times give a conservative historical approximation, without proving contemporaneous public availability. Require a distinct target in the next calendar week, a full regular session and a full preceding session. Never roll a failed entry forward. Stop at November 2, 2026. Pin features and target dates before opening US prices.
4. Replay the existing private prelaunch price reference and its raw and split-only annual controls, as in the [international comparison](INTERNATIONAL_REPLAY.md). Require matching positive opens and closes on the reviewed exchange clocks. A cash payout does not change the open-to-close direction of that day's new position. No price or return is exported.

## Test and decision

Assign 0.55 to up, 0.45 to down and 0.50 to a tie. The outcome is one if the US close strictly exceeds the open and zero otherwise. Count directional hits excluding abstentions, include ties in Brier loss, and compare on the same dates with 0.50, always up at 0.55, and the preceding US regular session's own direction mapped the same way.

Report control loss minus candidate loss for all four funds and their equal-weight mean per date. Use complete common dates. Resample all funds together in circular blocks of four dates for 10,000 draws with xorshift32 seed 20261214 (left 13, right 17, left 5). Start each block at the floor of the unsigned state times the number of dates divided by 2³². Truncate to the original length. Use zero-based rank floor(10000 × 0.05 / 15) for each one-sided lower bound. This adjustment covers only these 15 comparisons. Record a replication lead only if there are at least 20 dates, all three Brier gains exceed 0.01 and all three adjusted lower bounds are positive. The short weekly history limits inference even if this screen passes. Preserve failures and ties.
