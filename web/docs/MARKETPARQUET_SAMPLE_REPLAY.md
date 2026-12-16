# MarketParquet sample qualification

The owner can replay a bounded evaluation of five ETFs for October 23 through November 20, 2026 and the November 28, 2025 early close. It covers TLT’s November 2 ex-date. The sample tool has no publisher, score, purchase or account integration. Use the existing licensed path for production. MarketParquet grants private retention, modelling and qualifying public derived outputs upon archive purchase. Its site prohibits scraping as a substitute for buying the product. [License](https://marketparquet.com/license) · [Terms](https://marketparquet.com/terms) · [Plans](https://marketparquet.com/pricing)

From `web`, pass the publishing installation’s existing `web` evidence root and the owner-only saved preview directory. The command replays entirely offline. Its standard output is an owner-private qualification report.

```sh
umask 077
node --disable-warning=ExperimentalWarning scripts/research-marketparquet-preview-window.mjs \
  "$PUBLISHING_WEB" "$PRIVATE_RESEARCH/originals" > "$PRIVATE_RESEARCH/replayed.json"
node --disable-warning=ExperimentalWarning scripts/research-marketparquet-preview-window.mjs \
  "$PUBLISHING_WEB" "$PRIVATE_RESEARCH/originals" --complete-controls > "$PRIVATE_RESEARCH/replayed-complete.json"
python3 -B tests/test_marketparquet_previews.py
```

## Compare one completed day without a download

For an ordinary session on or after December 14 with a [private closing receipt](CONSENSUS_OPERATIONS.md), run `npm run --silent consensus:check-marketparquet-session -- YYYY-MM-DD`. Use the day the sample evaluation ends on. It reads the owner's existing sample, preserved evaluation run and the actual archived edition verified before trading. No credentials, downloads or new price requests are involved.

The check reconstructs one daily outcome per ETF. It verifies the original issue, timestamps, five sample pairs, post-close distributions and the raw and split-only Kibot receipts. The open and close must agree within three and fifteen basis points, respectively, and the direction must match. A buy at the ex-date open earns no payment on that date.

- `eligibleOutcomes` counts reproduced sample outcomes with eligible model inputs. `matched` counts independent price comparisons. An abstention remains an abstention. Neither count is the number of public settlements or correct predictions.
- On each ex-date, `boundariesDue` counts funds with cash due. `boundariesVerified` requires the immediate previous session in the same run, the raw and split-only pairs on both sessions and a prior close difference strictly below half of the issuer payment. An unavailable prior session leaves that check open.
- The command exits 2 if either daily count is less than five or a boundary remains open. It exits 1 for a missing or inconsistent original. It cannot change approvals, the weekly or monthly review, training, votes, or the outcome ledger.
- Keep the output private. To repeat it when the sample advances, pass the four printed `replay` values in order after `--`. The dated run, report digest and original sample digest select the preserved files. No alternative day is tried on a mismatch.

### Owner board

Append `--record-board` to the single-date command once to freeze the current sample and record only the classifications needed by the private board. Refresh with `npm run consensus:evaluate-directions -- --board` and verify with `npm run consensus:verify-input-browser`. Open **Recent openings**. The sample line compares the two vendors. The separate private check can still be waiting for consolidated session evidence. Public settlement and research admission use their original rules.

Weekday preparation also runs this offline comparison just after resuming the requested closing studies. It reads the prior session's existing request and sample. It does not request a new date, download a sample, or initiate a purchase. It reuses the original receipt on repeat runs. Changed evidence triggers review. A pinned replay remains read-only. No receipt changes the live forecast.

## November 27 closing times

Run `npm run consensus:check-marketparquet-short-day` on the owner machine. It replays one separately offered [ETF evaluation table](https://marketparquet.com/browse/etf_daily) and the CSV for those same 50 rows. It never requests another sample or extends the earlier archive study. With `--record-board` it writes only a list of file fingerprints and the comparison to the private review directory. The [study board](CONSENSUS_OPERATIONS.md#which-dates-cover-the-most-forecasts) checks those fingerprints again before showing the five rows.

On November 27, 2026 the scheduled close was [1 pm in New York](https://www.kibot.com/quality/market-holidays.html). Each of the four FirstRate equity samples had all 210 regular minutes. Compare the 12:59 and 15:59 minute closes, whose timestamps mark the start of the minute. For TLT use two [consolidated hourly files](https://getmarkethistory.com/docs/bars/) on the exchange clock with extended hours. Compare the hours ending at 1 and 4 pm. Use the regular and later values even if a daily price falls within the existing tolerances. A match alone cannot identify a trade.

| Fund | Original Kibot raw / split-only | December 15 evening recheck | Difference against both daily sources on repeat |
| --- | --- | --- | --- |
| SPY | 1 pm / 1 pm | 1 pm / 1 pm | None |
| QQQ | 1 pm / 4 pm | 1 pm / 1 pm | None |
| IWM | 4 pm / 4 pm | 1 pm / 4 pm | Share basis |
| DIA | 4 pm / 4 pm | 1 pm / 1 pm | None |
| TLT | 4 pm / 4 pm | 4 pm / 4 pm | Within tolerance despite the later match |

The repeat used ten new single-session replies. Request scope or a vendor revision could explain the four differences. Preserve both sets. The earlier daily studies stay frozen. Both Market History bases matched the regular period on all five. No fund had a distribution ex-date that day.

The sample matched three NYSE Arca participant closes and two [Nasdaq closing executions](https://getmarkethistory.com/docs/auction-close/). The [exchange file](https://www.nasdaqtrader.com/files/crosses/CrossStats20261127.txt) corroborated both closing sizes. One of the three Arca opens matched exactly. The Nasdaq size report has no prices. QQQ and TLT still need opening execution and correction evidence. The private evaluation confers no production permission. No outcomes or votes use these samples.

## Free archive check

Use `npm run consensus:compare-marketparquet-samples` first. This offline replay compares the retained November records with both independent as-traded and split-only histories, including the issuer cash controls. The current set has 20 of the 28 sessions. November 24, 25, 27 and 30 and December 1 through 4 are missing.

For a separately registered [free sample](https://marketparquet.com/guides/free-historical-stock-data), `npm run consensus:check-marketparquet-free` uses only the private environment binding `MARKETPARQUET_SAMPLE_API_KEY`. With no binding the check exits 2 with zero requests. With a binding the script first checks the account plan and sample dates. A paid, ambiguous or incomplete entitlement stops the check. Only the 28 specified dates qualify, including the November 27 early close. The comparison runs in memory. No paid fallback, price rows, access keys, signed URLs, provisional outcomes or model updates are saved.

Keep the sample outside the public release. The [licence](https://marketparquet.com/license) for the owner-activated archive controls production use. Check that right separately even if the free sample agrees.

## Keeping the earlier report reproducible

The private sample refresh replaces the working ledger. Before replacement it now preserves its exact contents by SHA-256 in the ignored owner-only `.consensus/private-marketparquet/sample-history/` directory. A changed, missing or unreadable pinned file fails the check. The earlier comparison recognizes the original November ledger and the December 13 capture that added December 7–11. Both must have the same 12 November rows. Later days cannot enter the earlier comparison.

The two commands above reproduced both original reports byte for byte on December 14. The complete comparison still passed 103 of 105 fund-days. The earlier close difference for QQQ and the direction difference for DIA remain visible.

## Longer comparison through December 11

Run `npm run consensus:compare-marketparquet-samples` offline. It checks the November 3–December 11 calendar against both the independently decoded raw and split-only controls from Kibot and Market History. All five reviewed issuer histories and separate corporate-action records must replay. It reads no forecasts. The numbers below measure agreement between sources.

| Fund | Days inside both tolerances with matching direction | Five-session windows meeting all checks |
| --- | ---: | ---: |
| SPY | 20/20 | 12/12 |
| QQQ | 19/20 | 10/12 |
| IWM | 20/20 | 12/12 |
| DIA | 19/20 | 11/12 |
| TLT | 20/20 | 12/12 |

Of the 20 available sessions, November 3 comes from an independently replayed 50-row preview and 19 from full daily sample files. DIA disagreed on direction on November 3 and QQQ’s November 20 close missed the 15-basis-point limit. Both comparisons enforce a three-basis-point opening limit. Two windows include DIA’s November 20 distribution. The November 24, 25, 27 and 30 and December 1–4 samples are absent. The sample therefore cannot test TLT’s December 1 boundary, the early close or a continuous 21-session window. No vote, settlement or model training comes from these files.

## Original inputs

The provider’s yearly ETF catalogue offers a preview button for selected days. Each native page links to a CSV of the same displayed rows. The verifier compares both representations, requires all five funds, preserves the full precision of the input and records hashes. The nine qualification dates were chosen to fill missing regular days, one known ex-distribution boundary and one early close. Existing archive observations are replayed from prior pinned evidence. Each date needs exactly one native input. The first two retained HTML captures have a local reception time but no retained HTTP Date or MIME header. Both dates also have the separate, hashed CSV with its actual response headers. [ETF catalogue](https://marketparquet.com/browse/etf_daily) · [October 30 sample](https://marketparquet.com/preview/etf_daily/2026-10-30) · [November 2 sample](https://marketparquet.com/preview/etf_daily/2026-11-02)

The full replay checks independent controls and both opening and closing prices. For October 30 onward it decodes the four signed Market History raw and split-only hourly grids per fund. It confirms cash against the held issuer originals and separately classified corporate-action records. The original replay uses sealed Kibot guest evaluation records for October 23–29. The optional `--complete-controls` replay also verifies those five dates against 20 authenticated Market History hourly responses and five independent corporate-action responses. The two reports retain their own source clocks and fingerprints. The short-day sample is checked against executed Nasdaq crosses for QQQ and TLT and final primary-listing Arca participant summary records for SPY, IWM and DIA. The extended private report attributes a differing holding-period direction to its entry price, exit price and dividend factor. Final primary-listing records allow a separate check of the closing convention. The script also retests the saved QQQ closing auction and verifies the 5- and 21-session directions without consuming any forecast or reserved outcome. [Provider adjustment method](https://marketparquet.com/data-quality) · [Market History bars](https://getmarkethistory.com/docs/bars/) · [Corporate actions](https://getmarkethistory.com/docs/corporate-actions/) · [CTA historical summary](https://ftp.nyse.com/cts_summary_files/CTA.Summary.EODSUM.20251128.csv) · [Nasdaq historical tape](https://emi.nasdaq.com/ITCH/Nasdaq%20ITCH/S112825-v50.txt.gz)

The ETF series includes the vendor’s share adjustments and excludes cash dividends. The verifier applies the issuer’s gross distribution once. For a preceding close \(P\), an ex-date close \(C\) and a distribution \(D\), the project computes the adjusted close-to-close return as \(C/(P-D)-1\). An investor holding one share and a cash receivable has a return of \((C+D)/P-1\). A separate decimal implementation checks both conventions, prior-session opening and closing adjustments, and the unmodified ex-date endpoints. The ordinary-session test uses the project’s existing 3 and 15 basis point tolerances and matching direction. Window direction agreement and agreement of every constituent are reported separately. [iShares TLT distributions](https://www.ishares.com/us/products/239454/ishares-20-year-treasury-bond-etf)

A per-date offline replay checks only cached inputs and prints the date, fund count and evidence hash. The optional `--collect` flag retrieves only a missing, expressly offered sample from the nine fixed dates of this study. It never requests a full archive file or uses credentials.

```sh
python3 -B scripts/qualify-marketparquet-previews.py "$PRIVATE_RESEARCH/originals" 2026-11-02
```
