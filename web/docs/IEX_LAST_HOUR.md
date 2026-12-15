# Closing-hour trades on IEX

## Question set on December 15 before reading historical IEX prices

Does the last traded price relative to the volume-weighted average trade price on IEX during the closing hour improve a next-session forecast? The time of the update is relevant. The December 15 catalog supplied December 14 trades on this venue for all five funds and only December 11 on the consolidated tape. This is a single venue measure. It says nothing about which party initiated the trades.

Use the [Market History IEX feed](https://getmarkethistory.com/docs/coverage/) with [one-hour regular bars](https://getmarkethistory.com/docs/bars/), exchange alignment, no adjustments. Keep every price and volume private under the [data license](https://getmarkethistory.com/docs/terms/#5-data-license). Use an account only after verifying a zero paid balance and a sufficient free allowance. Never fill a gap with the other feed.

## Source test

For a regular day expect the opening half hour and six more buckets aligned on the hour. On a shortened day use the first four buckets. Spot missing and repeated buckets by the actual New York market clock. The final hour must contain trades, no filled gap and a positive VWAP inside its price range. Test all 825 required observations from the prior trading dates for the first 165 dates in the [historical comparison](FAMILY_ADDITIONS.md), separately from later weekday deliveries. Keep even an incomplete first download. Report any absent or invalid buckets. Missing earlier hours do not change a complete last hour. A missing final hour blocks the comparison. No substitute windows.

## Historical test

Lock the original 165 training dates by their compact JSON digest `f094cdff21ffbd9839f718b4586d59f27cf911ae9fb667e342371980f25f3c82`. Use only IEX history from January 3 to December 9, 2024. The only new feature is ln(last / VWAP) from the previous session’s final regular hour on IEX. Prior-day hours use the reviewed session calendar. Require the feature to precede its target and do not use prices from the target day to form a feature.

For each fund run the same five expanding training folds, 65 to 145 dates in steps of 20, predicting 20 dates at a time with regularization 10. The 100 predictions must match the original controls on the same targets. Add one feature to the three-family model with its original prior regular session technical return, leaving the other controls intact. Compare mean squared probability error with the original three-family model, that model plus the prior technical return, training frequency and 50%. Count a strict probability above 50% as up. The actual target is a close strictly higher than the regular open.

Report all five funds and the equal-weight average loss across the same dates. Draw 100,000 circular block samples of length 100 with blocks of 10 complete dates. Use shared draws from the unsigned 32-bit recurrence `s = 1664525 * s + 1013904223`, starting from 20261215, updating once before each block at index `floor(100 * s / 2^32)`. Use the zero-based position `floor(100000 * 0.05 / 24)` for each lower bound. A comparison needs a gain over 0.01 and a positive lower bound against every control. Report any failure. A retrospective test cannot register a live vote, change public labels, consume a holdout or authorize a trading call.
