# Does S&P 500 option skew add information beyond VIX for SPY?

## Fixed historical comparison, December 13, 2026

Register one options study, `prelaunch-spy-spx-skew-v1`, before requesting either daily history. The hypothesis is that less negative risk-neutral skewness, conditional on implied volatility, predicts a higher probability that SPY closes above its regular-session open. SPX options measure the underlying index's risk distribution. This cannot identify SPY option trades, investor positions or dealer inventory.

## Sources and rights

Use Market History's stored daily [SKEW](https://getmarkethistory.com/api/v1/volatility/us/SKEW) and [VIX](https://getmarkethistory.com/api/v1/volatility/us/VIX) only. The dataset is `volatility/us`, Cboe, USD, United States. The [instrument identifiers](https://getmarkethistory.com/api/v1/universe?dataset=volatility/us&timeframe=1d&start=2022-01-03&end=2026-11-02&limit=100) are 4 and 5 respectively. Request each once at `https://getmarkethistory.com/query/v1/bars/volatility/us/{symbol}/1d?start=2022-01-03&end=2026-11-02&limit=1300&format=jsonl`. Keep only the private originals and their checksums for verification. [Section 5 of the provider terms](https://getmarkethistory.com/docs/terms/) permits internal backtesting, retention and derived work that prevents bulk reconstruction. Never publish individual observations or features.

Use the convention in the [Cboe white paper, page 5](https://cdn.cboe.com/resources/indices/documents/SKEWwhitepaperjan2011.pdf). The [October 5 consultation, pages 1–2](https://cdn.cboe.com/resources/indices/governance/Consultation-Regarding-Proposed-Changes-to-the-Cboe-SKEW-Index-Part-2.pdf) proposes recalculating history with a first value on January 22, 2013. The original series begins January 2, 1990. Before any authenticated request check both catalogues for that original start date and no logged revision. Recheck the retained metadata on replay. [Stored-bar corrections](https://getmarkethistory.com/docs/reliability/) are identified by the [catalogue revision field](https://getmarkethistory.com/docs/api/reference/). Halt on a changed basis or unresolved revision. These checks cannot establish each original publication time.

## Calendar, cutoff and inputs

Use the 1,213 U.S. equity sessions from January 3, 2022 through November 2, 2026. Require an ordered, unique, valid daily record at UTC midnight for each session except the known [November 29, 2024 SKEW gap](https://getmarkethistory.com/api/v1/volatility/us/SKEW/gaps?timeframe=1d). [VIX has no expected gaps](https://getmarkethistory.com/api/v1/volatility/us/VIX/gaps?timeframe=1d). Ignore separate weekday observations on U.S. equity holidays. Reject fills, missing full sessions, unexpected changes to the gap, duplicates and inconsistent identities or prices.

A decision at 7:48 a.m. New York time on session T requires T−2, T−1 and T to be consecutive 390-minute exchange sessions. Exclude all triples touching an early close without bridging. The 1,184 chronological triples begin January 3, 4 and 5, 2022 and end October 29, October 30 and November 2, 2026. The SHA-256 of the compact JSON array of date triples in that order is `751d3326161bf873e89a63f572a3b46252791ee639b4a2b87e2bb91edb7d8dc7`.

Use both closes from T−2. [The supplier](https://getmarkethistory.com/docs/guides/vix-historical-data/) expects the previous UTC day's data by approximately 15:00 UTC. That is after the U.S. open. Allow the entire intervening session and never substitute a more recent observation. The bar timestamp is a session date. The assumed delay and today's archive support only a historical reconstruction.

The sole control is the natural logarithm of VIX. The sole added feature is `(100 − SKEW) / 10`. Use unrounded values. Before joining any SPY prices, preserve both original receipts and an immutable manifest binding the policy, calendar, source hashes and derived feature hash. Never replace a frozen packet.

## One signed comparison

Use only the original prelaunch raw and split-only SPY controls with identical session clocks and prices. The first publication must remain at 2026-11-03T06:28:30.460Z. A strictly higher SPY close on T is 1. A tie or lower close is 0. No postlaunch dates enter the fit or evaluation.

Use the existing `trainCandidate` separately for the control and the augmented model. Standardize on the training set. Fit logistic regression with 600 gradient steps at 0.08 and penalties 0.01, 0.1, 1 and 10. Select the lowest validation Brier score, first on ties. Enforce the same chronological split in both fits.

| Partition | Decisions | First target | Last target |
| --- | ---: | --- | --- |
| Train | 710 | 2022-01-05 | 2024-11-18 |
| Validate | 237 | 2024-11-19 | 2025-11-12 |
| Test | 237 | 2025-11-13 | 2026-11-02 |

Require a strictly positive added coefficient and a test Brier score more than 0.01 lower than each of the VIX-only model, training prevalence and the constant 0.50 forecast. A failed sign or any failed margin ends this attempt. No sign reversal, alternative lag, second fit on different dates, replacement control or retuning. Historical dates overlap previous research. This study cannot change live votes, prospective reservations or confidence claims.

## Private operation

From `web`, invoke `node --experimental-strip-types scripts/research-spy-skew.ts` under the script's publication lock. The owner-only directory is `.consensus/private-market-history/prelaunch-spy-spx-skew-v1/`.

- `--capture` checks the protocol, obtains only missing source packets, and freezes the manifest without opening SPY evidence. Require zero paid balance, an adequate free balance and sufficient key cap if set. Reserve at least 10,000 units after all outstanding requests. The two requests together use at most 2,600 free bars. Keep successful packets even if validation fails.
- `--seal` works offline. Require the frozen manifest and revalidate all inputs before accessing the original SPY controls. Seal a single private comparison, regardless of the result.
- No argument replays an existing seal offline. A second seal must reproduce the same result. Missing or changed evidence blocks replay. Output consists of provenance, counts, digests and aggregate statistics only.
