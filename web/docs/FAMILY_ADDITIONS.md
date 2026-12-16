# Does adding one input help the three-input model?

This owner-only diagnostic looks at the 12 additional families individually. It asks a different question from removing one family from an already large model. It is a retrospective test on previously studied training observations. It cannot qualify a production signal, open a prospective reservation or establish trading performance.

## Fixed sample

- Rebuild the [original panel](FIFTEEN_STUDY.md), [calendar extension](FIFTEEN_EXTENSION.md) and [nonconstant option measure](FIFTEEN_INTEREST.md). Use the 165 original training dates from January 4 to December 10, 2024. Their compact JSON date list has SHA-256 `f094cdff21ffbd9839f718b4586d59f27cf911ae9fb667e342371980f25f3c82`. Keep the same dates for SPY, QQQ, IWM, DIA and TLT. No pairwise deletion.
- Verify the original input files and both native domestic price series. Their full-file hashes protect the inputs. Only form targets for the first 165 dates. Keep the separate 55 validation dates, 55 test dates, all public editions and all forward evidence outside this analysis.
- The target is a regular close strictly above the same session's open. A tie counts as zero. Inputs must precede the open and previous results must precede the next forecast. These are reconstructed dates. Their historical archives can contain revisions. The X input measures historical cashtag participation only. There is no live post collection, language classification or reuse of current-only community data.

## Expanding chronological test

Start with 65 dates. Predict the next 20 without refitting. Then grow the fit by 20 and repeat, using training lengths 65, 85, 105, 125 and 145. This yields 100 later-date comparisons per ETF from June 4 to December 10, 2024. Each fund has its own fits and predictions. The first training sample is deliberately larger than the four inputs in each individual experiment.

Use the [existing logistic estimator](../lib/consensus/learning.ts) with the largest regularization in its original grid, 10, fixed before running this diagnostic. Standardize inside each training period, never across the full history. Keep a constant predictor in an early fit at zero weight. A comparison lacking training variation in any period cannot clear this screen. No recalibration, threshold optimization, model selection or retries at other settings.

The baseline uses the existing rate, liquidity and currency measures in [the historical reconstruction](CONFLUENCE_STUDY.md). This is a fitted historical baseline. It cannot reconstruct the as-issued public score. Separately add each other family to those same three. Include one all-15 comparison. Also compare each candidate against the frequency of up sessions in its training period and a constant 50% probability. For direction counts use probabilities strictly above 50%. Count when a changed direction fixed a baseline miss or spoiled a correct prediction.

## Readout and limitations

Compute paired Brier gain as reference squared error minus candidate squared error. Positive values indicate improvement. Report all five periods and the full sample. Average the five paired losses on the same date before calculating an across-fund interval. A day contributes once. Keep the directional counts over all 500 fund outcomes separately.

Draw 100,000 circular moving-block bootstrap samples of 100 paired dates in blocks of ten consecutive observations. Draw identical blocks for all funds and models. Start the unsigned 32-bit generator at 20261214. Each step multiplies by 1664525 and adds 1013904223 modulo 2^32. Divide by 2^32 and multiply by 100, rounding down for each start. The lower bound is the zero-based order statistic at floor(100000 × 0.05 / 234). There are 13 candidates, six views and three controls. The bound describes these predictions and conditions on the fits. It is sensitive to the small number of blocks, missing dates and correlated observations.

Flag a result only if it has training variation, improves on the baseline in at least four of five periods, and has mean improvement above 0.01 and a positive adjusted lower bound against **each** control. Show the results regardless of sign. No automatic promotion. These historical proxies differ from the definitions in the registered daily studies.

## Reproduce

From `web`, run `npm run consensus:research-additions` and `python3 -B scripts/verify-family-additions.py`. Initial setup uses `-- --freeze` for the inputs and code and `-- --score` for the fixed experiment. Subsequent calls replay the same private results. The verifier independently rebuilds the panel and dates, fits each regression, and checks the forecasts, gains, count changes, periods and adjusted bounds. The private directory is `.consensus/private-research/family-additions-v1/`.
