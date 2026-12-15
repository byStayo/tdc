# Options on financial futures

Panel v16 has a fallback for a missing comparison. It uses the two dated Traders in Financial Futures (TFF) reports already verified by the collection process. It makes no extra requests on page load. The input remains part of the positioning evidence. Counting it again as an independent vote would double count shared information.

## What the change measures

The [CFTC explanation](https://www.cftc.gov/MarketReports/CommitmentsofTraders/ExplanatoryNotes/index.htm) describes how the agency expresses options in futures equivalents. For each market and date, take the leveraged fund net position (long less short) in the combined report and subtract the equivalent in the futures-only report. Subtract the previous result from the latest one. A higher value indicates greater net exposure, which can change with option sensitivity even when the number of contracts stays fixed. The observation cannot establish ETF trading volume, initiator, liquidity or a profitable direction.

| Fund | CFTC contract | Exposure comparison |
|---|---|---|
| SPY | 13874A | S&P 500 E-mini |
| QQQ | 209742 | Nasdaq-100 E-mini |
| IWM | 239742 | Russell 2000 E-mini |
| DIA | 124603 | Dow E-mini |
| TLT | 020601 | Treasury bond |

For the market, count increases less decreases among the four equity contracts. Do not substitute ten-year notes for the bond contract. A fund comparison requires an absolute change greater than two futures equivalents to clear rounding. A market comparison needs all four equity changes above this floor.

## Evidence requirements

- Keep existing option measures first. A source outage does not grant permission to substitute a forecast, extend expiry or repair a failed proof.
- Require a cutoff at or after 18:30 UTC on December 15, 2026. Require one common pair of dates, matching report identities and the verified publication clock across all five markets. The original [TFF table](https://publicreporting.cftc.gov/Commitments-of-Traders/TFF_All/udgc-27he), independent futures-only table and both sets of dated CFTC prints remain subject to the existing publisher checks.
- The last weekly pair expires December 16 at 3:30 p.m. New York. The [semiweekly schedule](https://www.cftc.gov/PressRoom/PressReleases/9336-26) then uses Monday and Wednesday observations released Wednesday and Friday, respectively. At the next scheduled release, drop the old comparison even if replacement evidence is late. Require actual creation timestamps. A scheduled time cannot substitute for one.
- Require the issue time and any evaluated opening to precede expiry. Never apply the rule to an earlier edition. No price labels, probabilities, model families or holdout assignments change.
- Acknowledge the Commodity Futures Trading Commission under its [website policy](https://www.cftc.gov/WebPolicy/index.htm). Store source receipts and historical results privately.

## Independent replay

From `web` run `python3 scripts/verify-cftc-options.py --edition 2026-12-15T12-53-18-971Z` with the original private captures. Omit the edition to verify the latest one. This reconstructs all 14 positioning fields and open interest for two sets of five contracts on two dates, checks source clocks, and rebuilds all five account groups independently. It does not edit or issue anything. The December 15 morning issue verifies the source inputs only. Its original panel remains unchanged.
