# Does the size of recent Treasury moves help with the next ETF session?

## Retrospective design fixed on December 15, 2026

Use a free [Treasury par curve](https://home.treasury.gov/treasury-daily-interest-rate-xml-feed) to measure how much interest rates have been moving. The [GitHub research note](https://gist.github.com/0xzoz/354f05fba7f979ea04e618e6bded6551) prompted the question. This test uses the three maturities in the publisher and no fitted index conversion. Realized rate variation is a different measurement from an implied volatility, a yield direction or a traded index.

For each fund answer two questions separately. Does the regular session finish above its open? Is the absolute change from open to close at least 1% of the opening price? Handle the 1% boundary exactly in decimal units. Flat sessions are negative cases for both questions. No overnight position or cash dividend enters either answer.

### Source and time

- Keep the original five annual XML files under `.consensus/private-ads`. Their ordered SHA-256 list has digest `baec668c9a976a8dfb724dcdc04034a6112cf0d4f5fab9aeeb85f277cf403ad0`. Read the 2-, 10- and 30-year nominal par rates in that order. Through November 2, 2026 the 1,208 ordered arrays of date and integer basis points have digest `a79c7d0ad71a5840f8ac5726a593be5c903939051ada6f8cf5422b9697f797b5`.
- Reopen both price bases for every ETF using the prelaunch control index `23a67560fef0f4708a2a97c89591012278d380cebd41f62df7b99e92a15d044c`. Require the exact 1,213-session exchange calendar from January 3, 2022 through November 2, 2026, inclusive. No online fetch, live outcomes, reservations, new labels or reinterpretation of an old publication.
- Require the most recent preceding curve date to equal the preceding ETF session. Use 81 consecutive curve observations through that date. Exclude calendar mismatches and the initial warm-up. The resulting 1,121 target dates have digest `929621673b7076bcb0adcee9bbb8b3f1e5543b4cdbd5d868362187bce43e683c`. All digests here are SHA-256 of compact UTF-8 JSON arrays.
- The historical observations were acquired later. Assume preceding yields were known by the next opening for this reconstruction only. A live calculation requires an actual pre-open delivery. These dates have been used for other experiments and are exploratory.

### Fixed comparison

1. Compute the root mean square of the changes in all three yields over the last 20 observations and separately over the preceding 60 changes. Use basis points per curve day, equal weight on every change, no mean subtraction or annualization. The extra input is the natural log of the recent RMS divided by the earlier RMS. Reject a zero denominator or numerator.
2. In the baseline, use the fraction of up sessions and RMS of simple open-to-close percentage returns over the 20 ETF sessions ending two sessions before the target. Add the latest ten-year yield change in basis points and its absolute value. Use the same features for both questions. Compare the baseline and the extended fit with the expanding training frequency of the positive event.
3. Fit each fund and question separately. Use `fitLogisticModel` (600 steps of 0.08, penalty 10) and `predict` as of `0e432b1`. Train on the first 400 eligible cases. Leave a single case gap before each 20-date test block. Refit after each block on 20 more cases. Make 720 predictions per fund per question with no test-time tuning, alternate windows or selective data removal.
4. Report mean squared probability error and correct classifications with a strict probability above 0.5. Compare the extended model to both baselines. For each question report each ETF and the equally weighted five-fund result. Average the losses within date before pooling. Report the change in error as baseline minus extended error.
5. For each of the 24 differences, draw 100,000 circular block resamples of 720 dates, ten dates per block. Share draws across funds and questions. Start at 20261215, update the unsigned 32-bit state with `1664525 * state + 1013904223` before each block. Start at `floor(720 * state / 4294967296)`. Take sorted value 208 counting from zero for a one-sided familywise 5% lower bound. Require both gains above 0.01 and both bounds above zero to flag a comparison for further research.

An improvement on the size of a move does not authorize a directional forecast. Every result stays private. A historical pass would justify a prospective test only. Existing enrollment, model approval and voting rules remain unchanged.
