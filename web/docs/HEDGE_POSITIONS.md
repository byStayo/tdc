# Weekly positioning in options and volatility futures

## Question fixed on December 13, New York time

Can two additional measures of leveraged fund positioning reduce the error of a next-session estimate based on the underlying futures alone?

The existing [futures comparison](FUTURES_ACCOUNTS.md) fixes 195 release mornings and the two control features. Reuse that calendar, those previously studied labels and the existing separate estimates for SPY, QQQ, IWM, DIA and TLT. This is a private historical screen. It cannot enroll a date, provide fresh holdout evidence, or change the model used for publication.

## Two features added together

For the ETF’s corresponding futures market, subtract leveraged funds’ signed net futures-only position from their signed net combined position. Divide by futures-only open interest for that market. For TLT use the Treasury bond contract. Separately take leveraged funds’ signed net position in VIX futures divided by the open interest in that contract. Net always means long less short. Compute the change in each of these ratios from the previous report. An option delta can change without a trade. This calculation cannot identify the purpose of a hedge.

For every fund, test both measurements together in that order. The first two inputs remain changes in asset manager and leveraged fund shares of open interest from the original comparison. No sign selection, refitting after inspection, trading threshold search, or alternate predictor order. Check for constant features before loading prices.

## Sources and cutoff

Use the [CFTC public table](https://publicreporting.cftc.gov/Commitments-of-Traders/TFF_All/udgc-27he) and the [agency’s yearly downloads](https://www.cftc.gov/MarketReports/CommitmentsofTraders/HistoricalCompressed/index.htm) from 2022 through 2026. Verify each used long count, short count and open interest in the two formats. Confirm both futures inputs against the previous frozen study. Compare the latest revised figures only when their original table creation and update clocks precede 8 a.m. New York on the original session. A late correction or an unmatched position fails the comparison. Never switch dates to fit the data. Discard all post-launch observations before any pairing.

## Decision

Freeze the ordered inputs before reading prices. Use the existing 117 training, 39 validation and 39 test sessions. Apply the same logistic fitting and penalty selection to both widths. The outcome is a close above the regular open. Carry unchanged raw and split checks, session clocks and tie handling from the earlier comparison.

Use Brier error as the primary measure. Compare the four features with the two-feature estimate, the training up rate, and a fixed 50% estimate. For each of the five ETFs require a gain over 0.01 against every control and positive one-sided lower bounds using the original 10,000 circular block draws, block size five and familywise 5% divided by 15 comparisons. Report every fund even when a check fails. Independently reconstruct the predictions and bounds before describing a result as verified. Retain raw values, forecasts, labels and original receipts only in ignored owner directories.
