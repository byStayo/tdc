# Does the full set of dated readings improve on the issued families?

Method `opening-balance-v1`. First possible opening December 16, 2026. Private measurement on the protected training prefix, fixed before any eligible open. No fitting, selection, approval, simulated orders, new public call or change to any registered trial.

## Before the opening

1. Use only SPY, QQQ, IWM, DIA and TLT. Require a full US session, a prospective issue dated that morning in New York, the current engine, model permissions and verified same-morning public delivery of those archive bytes before 9:30 a.m. Use the verified release checkout and the existing publication lock. Keep [all reservations](../lib/consensus/prospective-family-outcomes.ts) intact. No backdating. No later session can supply a missing morning record.
2. Use [opening panel version 21](../lib/consensus/opening-panel.ts) to take one discrete sign per family at the open from the as-issued evidence. Follow the original expiry checks. Keep positive, negative, neutral and unavailable separate. The social slot must be unavailable here. Its private current-only sample, volume and sentiments never enter this record.
3. For each fund sum the signs that were actually issued, with one equal weight per family. Independently sum all fourteen non-social signs **only if all fourteen exist**, even when one or more are neutral. The prediction is up for a positive sum, nonpositive for a negative sum. A tie or an empty input set makes no prediction. Retain the actual issued call separately. A measured sign can describe a change without being a validated vote.
4. Save the calculation once, including the exact source issue hash, policy hash, fund, family identifiers, rules, results and three UTC times for issue, observation and recording. Reopen the record and require an exact replay. Neither the record nor its filesystem creation and modification times can cross the bell. A replacement edition needs its own receipt. Ignore a superseded edition even if the final issue has no usable receipt.

## After the close

Use the [independently verified private closing comparison](PRIVATE_CLOSE_COMPARISON.md). Recheck the dated morning record, edition, observed time, training eligibility, all fifteen family slots, totals and published call against the independently reconstructed panel. Include only funds with a verified outcome on the same date and edition. A flat session belongs with nonpositive returns. Keep missing evidence and abstentions visible. Count each fund and session once. Count the number correct for both methods and always up **on identical dates where both methods made predictions**. Show matched dates by ETF. Do not pool for qualification. No release, automatic promotion, predictions on reserved dates, historical fill or substitution of an expired social signal.

Raw inputs and checked prices stay in their original private stores. This experiment writes only the local receipts and owner view. A reader must distinguish a missing receipt, missing reading, tie, pending close and verified result. A check failure cannot invalidate a public release or remove an earlier record.
