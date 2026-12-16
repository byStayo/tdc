# Do creations in opposite portfolios help?

This private comparison addresses a single capital-flow question. It neither estimates retail ownership nor registers another forecast. It uses [computed ETFIQ figures](https://etfiq.com/flows/) under the [attribution licence](https://etfiq.com/license/). The [methodology](https://etfiq.com/methodology/flows) dates the ProShares calculation one session after the stated share count, which already includes its own day's orders. Apply no second shift.

## Original control and coverage result

[The recorded design](../scripts/pair-flow-plan.json) at `5c1b146` fixes two-session lag, full-day screens, five benchmark pairs, target, date range and score checks. It compares the difference in the two flows, scaled by their combined absolute size, with the sign of the unlevered fund’s flow. New cash entering the negative portfolio subtracts from the difference. It measures the balance of creations in two products. It cannot identify investors, motive, hedge exposure or market-wide positioning.

A coverage-only read on December 15 used the 15 histories in receipt `93956aaab514e77b8630ef8b4fecd9e53974beb353ba3d87b24af5ef6d8f088f`. There were 376 possible dates, 364 with four ordinary sessions and only **11** with all 15 flow records. [The QQQ file](https://etfiq.com/funds/qqq) started on October 6, 2026 and had 43 observations in total. There are too few training observations for this question. Keep it unscored. Do not supply missing QQQ flows from another ETF.

## Separate prior-price control

Before joining any outcomes, fix `etfiq-pairs-prior-session-body-v1` as a different question for all five instruments. Compared with the previous full session’s open-to-close sign in the same unlevered ETF, does the existing pair balance add information? Retain exactly the policy at `5c1b146` except for the direct control and the requirement to have its cash data. Require ten out of ten opposite-fund observations on each date. With the same source receipt, 360 dates satisfy this test. Do not select among pairs. Do not try the opposite polarity. A zero prior return supplies a zero control and a tie in the target counts as zero.

Use the frozen raw and split-only historical file matching the original date and its preceding session. Exclude all dates after November 2, 2026. The first 200 shared dates train each fit. The next 60 select its penalty. Score each of the final 100 once in the comparison, including 100 contemporaneous tests per fund. These are **100 shared days**, with labels studied previously. The revised histories are not point-in-time releases. Neither historical design supplies new outcomes, trial admissions, a production vote or a live model.
