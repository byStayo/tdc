# How much does changing the price source change the model?

This separate, offline owner study uses [Trading-Commodity](https://trading-commodity.com/terms/) for internal research. It compares the same 15 historical inputs using two price sources. It makes no changes to the source qualification check, public labels, live model, voting requirements or reserved observations. No licensed, social or pricing records leave the private workspace. Overlap between providers is possible.

## Predefined sample

Use only the 165 [training dates](FAMILY_ADDITIONS.md) from January 4 to December 10, 2024, plus each immediately preceding session for the technical feature. The compact date array has SHA-256 `f094cdff21ffbd9839f718b4586d59f27cf911ae9fb667e342371980f25f3c82`. Never substitute a date or a fund. The 55 validation dates, 55 test dates, all public editions, all post-launch prices and all prospective studies stay outside the experiment. Bind the five original CSVs to their private receipts before any comparison. Read observations for the training dates and their prior sessions only. Require complete and internally consistent volume and OHLC. Reject unexpected dates in the slice.

## Two matched runs

1. Require exact reproduction of the original predictions and comparison, including all controls, in `family-additions-2024-v1`. Keep every training input, ETF, fold, coefficient rule, timestamp, price definition and screen fixed.
2. Replace only the current regular-session target and the preceding session's technical return with the corresponding daily file values from Trading-Commodity. These are candidate daily endpoints. The issuer, venue, and opening and closing event definitions remain under review. Compare open and close separately against the original controls on the 165 dates. Count exact matches, deviations within the existing 3 and 15 basis point tolerances, changes in the up indicator and changes in the preceding return. Use every date regardless of agreement. The target is close strictly above open. A tie counts as zero. A same-session ratio cancels a common split factor. No ex-date cash is reinvested between a single open and close. This cannot establish a multi-session dividend adjustment.

Repeat all five expanding windows and score the same next 20 dates per window. Report all 12 individual additions to the three-family model and all 15 together for the five funds separately and by date across funds. Compare to the same three controls using the original 100,000 paired block draws and 234-test bound. Count the number of later target changes, revised predictions crossing 0.5, hits, gains and passing screens. The repeated experiment measures sensitivity only. The original screen is descriptive here and cannot generate a new statistical claim, pick a winning source or issue a vote. The historical inputs are proxies and may be revised.

Run `npm run consensus:price-sensitivity` with the original receipts available. No network, new downloads, authorizations or hand-edited answers are supported. Full predictions stay in memory. The private summary includes only aggregate statistics and hashes.
