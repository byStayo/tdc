# Can the number of X authors improve on mention volume?

The private historical comparison covered 149 regular sessions per ETF. Distinct-author participation improved the held-out Brier score for QQQ by 0.00351. The required improvement was greater than 0.01 against each of three baselines. The QQQ coefficient also had the opposite sign from the prediction. The other four funds scored worse when author participation was added. Zero funds qualified.

| ETF | Authors and mentions | Mentions alone | Training frequency | Fixed 50% |
| --- | ---: | ---: | ---: | ---: |
| SPY | 0.24951 | 0.24839 | 0.24916 | 0.25000 |
| QQQ | 0.24630 | 0.24981 | 0.25478 | 0.25000 |
| IWM | 0.26187 | 0.26169 | 0.26203 | 0.25000 |
| DIA | 0.25611 | 0.24671 | 0.25417 | 0.25000 |
| TLT | 0.26577 | 0.26322 | 0.25028 | 0.25000 |

Each score is a mean squared probability error on the last 30 dates. Lower is better. The preceding 89 dates trained each model. The next 30 selected regularization. All five comparisons used the same calendar. A second Python implementation reconstructed every input, matched the open-to-close signs on both price bases and reproduced all 20 aggregate error scores to an absolute tolerance of 0.000000000003.

## Did splitting a post between funds help?

[The protocol](X_SHARED_ATTENTION.md) at `8c29429` was fixed before the outcome join. We processed all 28 complete monthly partitions of [X Cashtag Mentions 2024–2026, TwitterAPI.io](https://huggingface.co/datasets/twitterapi-io/x-cashtag-mentions-2024-2026/tree/f1485ca2d83e6f770ed6d28522dde60f8071bebe) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We screened the original posts by date and contributor counts and divided the weight of each post across the tracked funds it named. We retained only aggregated measurements from days with at least ten reported authors per ETF. We did not request text, profiles or access to X.

The 784 eligible days contained 1,208,239 distinct posts, 476,666 of which named multiple funds. Full counting produced 1,871,004 mentions. A separate implementation that matches exact ticker combinations recomputed the split weights for 183,557 posts on the 83 eligible dates in the first, largest and last complete months.

The calendar produced 530 common targets. The first 330 dates trained both fits and the next 100 determined their penalties. Both fits used prior price direction, mention and author shares, total activity and search coverage. Only the second fit used the shift in attention when each multi-fund post contributed one count divided among its mentions. The last 100 shared dates ran from October 7, 2025 to April 24, 2026.

| ETF | Correct with original counts | Correct with split feature | Original Brier | With split feature |
|---|---:|---:|---:|---:|
| SPY | 45 | 49 | 0.255806 | 0.261706 |
| QQQ | 55 | 55 | 0.259151 | 0.258540 |
| IWM | 53 | 49 | 0.256256 | 0.259895 |
| DIA | 53 | 53 | 0.257511 | 0.257263 |
| TLT | 41 | 40 | 0.263927 | 0.277895 |

The raw control got 247 of 500 calls right. Adding the split feature gave 246. A smaller Brier score is better. SPY made four more correct calls while giving less reliable probabilities. **No fund passed.** The Python calculation reproduced all 500 estimates and 15 paired checks. These dates were used for other historical comparisons. This is retrospective, with no inference about how early the archive would have been available. No changes to the production signal, original April audit, price approvals, training or reserved dates.

### Replaying the shared-post result

On the owner Mac, from `web`, run `npm run --silent consensus:x-shared-source` for the offline monthly and contributor checks. Use `npm run --silent consensus:x-shared` for the frozen offline comparison, then `npm run --silent consensus:verify-x-shared` for independent input, date, price and probability verification. The study expects the original four inventories, 28 monthly receipts and the existing historical price controls. See [the private result](../.consensus/private-research/study-progress.html#x-shared).

Only when the original aggregate receipts are missing, `npm run --silent consensus:collect-x-shared` uses the cached Arrow environment and fetches missing files by exact revision. It requires the original source inventories first, including their free-use notice. It holds one partition at a time in memory, rejects a UTC date inconsistent with the record and verifies all five ticker counts and six collection totals before preserving an eligible day. `npm run --silent consensus:recount-x-shared` explicitly rereads three fixed public files and never loads record keys. Neither command joins prices. Never schedule these frozen comparisons as daily refreshes.

## Do the five ETF counts double-count X posts?

The private [ETF comparison](../.consensus/private-research/study-progress.html#x-overlap) uses the latest **complete** calendar month in the pinned [X (Twitter) Cashtag Mentions 2024–2026, TwitterAPI.io](https://huggingface.co/datasets/twitterapi-io/x-cashtag-mentions-2024-2026) release. Credit the provider and [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The changes here select a date range and five ticker tags, apply an author threshold, then compute the union of posts across the tags. The [X aggregate-analysis guidance](https://docs.x.com/developer-terms/restricted-use-cases) remains relevant. Never publish individual content or identifiers.

Across April 2026 the two independently delivered tables matched all 142 reported day-and-fund counts and all 157 reported day-and-query counts, including verification of absent cells. Of 30 UTC dates, 21 had at least ten distinct contributing accounts in **each** of the five full fund totals. All six collection methods reported posts on 19 of those days. A day may be missing a collection method. Cashtags can also collide with other financial products. These are coverage checks, with no directional labels or returns.

| Statistic on 21 qualifying dates | Count |
| --- | ---: |
| SPY mentions | 45,708 |
| QQQ mentions | 23,086 |
| IWM mentions | 5,881 |
| DIA mentions | 1,996 |
| TLT mentions | 1,273 |
| Sum of mentions | 77,944 |
| Distinct posts | 54,991 |
| Original posts among them | 36,346 |
| Posts mentioning multiple tracked funds | 17,729 |
| Extra counts if summed | 22,953 |

A post mentioning three tracked funds adds three to the sum and one to the union. The threshold applies to each fund's complete daily total. This source cannot establish how many distinct contributors wrote just the originals or the subset mentioning multiple funds. The coverage file contains no texts. The requested live author and language benchmark remains separate.

### Reproduction

From `web` on the publisher, run `npm run --silent consensus:x-overlap` for the offline report or `python3 -B scripts/verify-x-overlap.py` for a separate inventory check. The owner board reads only the independently pinned aggregate and database checksum. No daily query or paid X call is required.

The [policy](../scripts/x-overlap-policy.json) fixes the April 2026 object, grant, five ETF codes and minimum. Use the existing `collect-x-attention.py` input inventories. The initial download and the independent monthly cross-check used the following commands. A first capture needs only the public archive and the standard Python environment. The source file stays in memory. Repeating the first command with an intact receipt makes no further network call.

```sh
uv run --no-project --no-config --no-build --no-python-downloads --python 3.11 --with pyarrow==26.0.1 python -B scripts/x_overlap.py --collect
uv run --no-project --no-config --no-build --no-python-downloads --python 3.11 --with pyarrow==26.0.1 python -B scripts/verify-x-overlap.py --source
uv run --no-project --no-config --no-build --no-python-downloads --python 3.11 --with pyarrow==26.0.1 python -B tests/test_x_overlap.py
```

The main check validates a single complete monthly partition of 1,124,510 records by size, SHA-256, schema and distinct non-null post keys. The only operation on those keys is an in-memory cardinality check. It then projects dates, ticker sets, record type and query names. The second implementation reads only dates, ticker sets and record type and repeats the intersection one record at a time. Both calculations reproduce all 21 retained days. No text is requested and no account, identifier, post row, language classification or URL for a post is saved. `.consensus/private-research/x-overlap-v1/x-coverage.sqlite` contains one table, `coverage`, with daily totals only. This fixed historical audit never extends a live receipt’s expiry, reopens a holdout or adds a forecast date.

## What was observable

TwitterAPI.io first published this revision on November 16, 2026. Its historical counts cover January 1, 2024 through May 1, 2026. No contemporary morning copy of these counts was available for the 2024 comparison. This measures a retrospectively reconstructed relationship. It contributed zero as-issued forecasts and consumed zero production holdout reservations.

The authors of *X (Twitter) Cashtag Mentions 2024–2026* released the counts under CC BY 4.0. The native ticker file totals 81,342,452 tag mentions across the archive. SPY accounted for 901,149, QQQ for 607,857, IWM for 197,226, DIA for 101,003 and TLT for 76,910. The provider reports 38,747,722 distinct posts. Summing the per-query counts gives 39,836,807. The study uses the five funds' comparable ticker totals as the denominator. A post or account can count toward multiple symbols. Some symbols can also refer to a different asset. The archive has no independent bullish or bearish labels. [Provider's data card and licence](https://huggingface.co/datasets/twitterapi-io/x-cashtag-mentions-2024-2026/blob/f1485ca2d83e6f770ed6d28522dde60f8071bebe/README.md) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## How the comparison was made

The protocol was sealed at 08:35:15 New York on November 24 before opening target outcomes for this comparison. It asks whether a fund's share of distinct authors adds to what its share of mentions already predicts. Both inputs compare the preceding complete UTC calendar day with the four preceding instances of that weekday. Every fund must have at least ten distinct authors on all five input dates. Nineteen sessions lacked the full calendar lookback. A further nineteen spanned the June 3 change in the provider's collection. No current-day or later engagement count entered a feature. [Registered protocol](../scripts/x-attention-study-policy.json)

Only historical training dates from the previously completed technical study were eligible. The calendar reproduced that study's 22-session ordinary-hours condition and October 29 training boundary before any price join. The X cohort ran from January 30 through October 29, 2024. Its 30 comparison dates begin September 18. All their signs had already been available to that earlier study's training process. Each target used the same regular-session open and close, with a matching sign on raw and split-only data. An overnight distribution does not enter that intraday return. Kibot supplies the owner-only price evidence. [Kibot licence](https://www.kibot.com/license.html)

## Reproduce on the publishing host

From `web`, the first command fetches only missing pinned aggregate objects. The remaining commands are offline. The scripts read the original price receipts from `.consensus/private-technical-momentum` and retain this study under `.consensus/private-x-attention/v1`. They never hydrate an X post, request an API credit or alter the public consensus.

```sh
python3 -B scripts/collect-x-attention.py --collect
npm run consensus:research-x-attention -- --cohort
npm run consensus:research-x-attention
python3 -B scripts/verify-x-attention.py
```

The byte SHA-256 values are `44e30fe4918776c3aa3099b6340f41c2dc44e39ef4afb86bcd244f7d6e8eb92c` for the selected inputs and `63f0cbf46e05afd922d70634d8adc931aee7bf6bb13d3d665683d2c1ef5462ec` for the research result. Both replays require the first sealed records to match.
