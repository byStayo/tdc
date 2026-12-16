# A second price feed for the five historical calendars

This private check asks how much the choice of daily price series affects the [frozen historical forecasts](FIFTEEN_FUND_CALENDARS.md). It can find measurement problems. It cannot qualify a rule, confirm an exchange auction, or add a prospective result.

## Freeze before a second source

Require the forecast index digest `ee056ffb09f87ab7f32149818fa1e353c42b9e7bdac05d673e4b3caf514a4d29` and its five file digests. Require the original calendar, cohort, code and price identities. No model selection, extra feature, backfill or dropped date. Keep the first provider's labels intact.

Use the same January 3, 2022 through November 2, 2026 research calendar for SPY, QQQ, IWM, DIA and TLT. Require full [Market History](https://getmarkethistory.com/docs/bars/) regular, consolidated, New York daily files with raw and splits-only requests. Require one ungapped, correctly dated row per session with the expected instrument ID and valid OHLC. The raw and split-only opens and closes must match within each source on every date. Stop on a discrepancy between those two bases. Use no all-adjusted returns. A cash dividend with an ex-date on the session does not belong to an investor entering at that open and exiting at that close.

A signed capture costs at most ten requests of 1,300 free bar units. Check a free-only balance and reserve 10,000 units before each file. Never debit paid units or buy a plan. Store each response once outside Git and reuse it on every replay. Keep raw rows and per-date scores private under the [source terms](https://getmarkethistory.com/docs/terms/). Both providers may use common exchange inputs. This checks provider sensitivity, not independence of the underlying tape.

## Fixed comparison

1. Across 6,065 session pairs, count exact open, exact close, agreement within one cent on both, three-way sign agreement and strict-up label agreement. Record every mismatch privately. Show the same checks over the 1,770 model rows, assigned to the initial history (724) and the forward tests (1,046). The three-way sign distinguishes a tie from a fall. A tie receives label zero.
2. Keep every frozen forecast unchanged and score it against each series. Compare directional hits and mean squared probability error by fund for the joint fit, equal probabilities, majority of the fifteen single fits, each of the fifteen single fits, always-up and constant 50%. A probability above 0.5 indicates up. Use the majority strictly above seven. Treat vote fraction as an uncalibrated share for the probability metric. Never average away a missing fund or treat overlapping ETFs as independent.
3. Separately refit the same expanding windows with the second source providing **both** prior full-session technical returns and target labels throughout. Preserve all other inputs, dates, penalties and selection windows. A fold sees only historical labels available before its first forecast. Report the change in predictions and metrics against the second series. Do not pick a preferred source by the resulting score.

Keep this sensitivity check apart from the original inferential screen and from every production vote, training set, admission decision, holdout, public price row and edition.
