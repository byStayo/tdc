# Five-fund price comparison

[Trading-Commodity Guide](https://trading-commodity.com/download/spy/) supplies separate daily and minute series for SPY, QQQ, IWM, DIA and TLT. The [data licence](https://trading-commodity.com/terms/) allows internal research and attributed results, charts and short extracts. Its reservation of third-party rights matters here. The [methodology](https://trading-commodity.com/editorial-policy/) does not identify the individual suppliers or specify which trade sets the daily open. Keep every download, price and receipt private. No publisher, training, settlement or approval script reads these prices.

## Extended hours compared with the original minutes

Run `npm run --silent consensus:check-extended-files` to replay the [bounded study](../scripts/trading-commodity-extended.json) without a download. The December 15 collection obtained four one-minute files through December 14. The TLT page failed to load on its one attempt. It has no file. Keep the failure and the original bytes. The extended download uses the bare fund, interval and days in its filename. The regular download adds `_regular-session`. Check the request, page, receipt, file identity and data separately.

### What agreed

| Fund | Premarket minutes on the same clock as FirstRate | Identical prices and volume | Identical prices | Full 4–9:29 a.m. endpoints out of 19 mornings | December 14 premarket rows with zero volume |
| --- | ---: | ---: | ---: | ---: | ---: |
| SPY | 5,968 | 3,188 | 5,892 | 19 | 300 |
| QQQ | 6,220 | 3,281 | 6,143 | 19 | 312 |
| IWM | 4,283 | 2,490 | 4,283 | 18 | 165 |
| DIA | 1,946 | 1,274 | 1,945 | 14 | 75 |

For the 19 sessions from November 16 through December 11 the first observed opening and last observed closing prices matched on all 76 mornings. All four December 11 sets of active minutes and their rounded moves agreed with the separately retained Market History records. An observed opening can be later than 4 a.m.

All 40 November mornings agreed with FirstRate minute for minute. All 36 December volume totals differed. Trading-Commodity showed higher volume in 8,184 shared minutes and lower volume in none. The records do not establish why. On December 14 every one of the 852 premarket rows reported zero volume. No premarket move is available for that date from these files.

### Regular hours and exclusions

- All 28,916 shared regular minutes agreed with the previous day's regular-only files, including the same four missing minutes for DIA. The November 27 interval ends at the 12:59 bar. Two files from one provider count as one source.
- All 76 regular opening and closing pairs agreed with raw and split Market History controls. The Kibot raw series agreed on 74 pairs and the split series on 73. The differences were confined to November 27. For December 14 each equity had 390 regular minutes with positive volume. The earlier nineteen-session comparison does not cover that date.
- Discard both copies of the twelve repeated final evening minutes on December 11, 14 and 15. Eight pairs contain different values. The check rejects repeated regular and premarket clocks, interior repeats, invalid values and out-of-order rows. It excludes the entire December 15 session. The saved originals are unchanged.

This comparison cannot supply the missing November 27 opening executions, qualify a volume signal or settle an archive outcome. The regular daily comparison and the FirstRate morning fallback continue separately.

## Weekday checks

Preparation requests the five tables for the previous completed New York session even if the consolidated daily feed is late. It checks both source policies before requesting the fund tables. The collector makes at most seven successive page requests for the prior trading date and has no alternate endpoints. A second run replays the exact retained pages. A partial or changed batch requires review. A failed comparison never overwrites a price or interrupts the other sources.

From `web`, use `npm run consensus:compare-trading-commodity` to reproduce the current comparison locally. Only an explicit `-- --collect` allows a first capture. The [private board](../.consensus/private-research/study-progress.html#etf-history) checks the retained files again. It compares each price to the verified Market History regular session through the prior exchange day and uses available closing prints for QQQ and TLT. Exact equality, three and fifteen basis point thresholds and opening-to-closing direction are separate tests.

For the original [15-session comparison](../scripts/trading-commodity-review.json), use `npm run consensus:review-trading-commodity`. This replay includes independent split checks and gross issuer cash once on each ex-date after entry. Ignore distributions already detached at the opening purchase. A five-day or monthly comparison requires every session. No missing endpoint can be borrowed from another provider.

### When the other feed is delayed

Read `tradingCommodity` in the private weekday receipt. A normal `checked` result compares all 15 sessions with Market History as before. If the primary feed is absent or the regular comparison fails, check `scope` for `private_table_delivery`. Open the [price check](../.consensus/private-research/study-progress.html#etf-history) on the owner board. A missing native comparison means there is no verified request for this session. A review flag needs an inspection of the originals. A confirmed delivery alone settles zero forecasts.

Run `npm run consensus:compare-trading-commodity -- --delivery` offline, or append the session date to replay stored pages, for example `--delivery 2026-12-14`. Use `--delivery --collect` for a first request for the current prior day when the regular feed is missing. It cannot refresh a previous request. The collector reopens all five pages and their policy records. It compares the 14 common dates with the preceding file, identifying changes by date and field. For an existing private closing study it verifies the pre-open witness, both native price bases and issuer evidence before checking each ETF separately. The limits are 3 basis points at the open and 15 at the close with the same direction. A purchase at the opening does not receive an ex-date payment on that date. No paid or guest requests result from that replay.

On December 15, 70 overlapping fund dates were unchanged. For December 14 all five directions matched the private native records. Four opens and two closes matched exactly. QQQ and TLT matched on both. The largest opening difference was below 0.38 basis points and the largest closing difference was below 0.42. Independently, the final Arca file agreed on all 45 closing marks across SPY, IWM and DIA. Of the 45 Arca openings, 43 fell within 3 basis points. Shared providers remain possible. The table cannot identify the individual opening execution.

## Listing markets

The [Nasdaq closing prints](https://getmarkethistory.com/docs/auction-close/) include price and execution size. The independent [November 27 cross report](https://www.nasdaqtrader.com/files/crosses/CrossStats20261127.txt) checks that day's closing size. The [CTA summary archive](https://www.ctaplan.com/files) supplies the final Arca participant records for SPY, IWM and DIA. The participant's first qualifying trade need not be the first across all venues. A final participant summary cannot establish the identity and correction history of an auction trade.

`npm run consensus:compare-trading-commodity -- --cta 2026-12-11` replays the 15 dates with the November 27 pinned summary and 14 compressed raw files. The optional `--collect` argument fetches missing CTA files one at a time. Append `--record` to retain the verified counts against the exact date and the five page hashes for the local board. Replaying against a different observation cannot replace those counts. Each file can approach 80 MB. A partial response leaves previous complete dates intact. This manual comparison never runs as part of the morning harvest.

### November 20 through December 11

The web tables matched all 30 Nasdaq closing executions and all 45 Arca participant closes. All 45 Arca directions agreed. Eight opens agreed exactly. SPY on December 10 and DIA on November 24 were more than three basis points from the final Arca participant open. The other 43 met the limit. The retained CTA comparison has source digest `16451589a5761784c9e6ee484b388fc63c34acda6f70397285c932beb9597a31`.

The two regular-session controls agreed with all 75 daily and all 55 five-session directions. Requiring both price checks and share basis left 71 daily and 44 five-session windows. The failures were the QQQ close on November 20 and three November 27 disagreements, QQQ share basis and the IWM and DIA closing comparisons. All 15 TLT days passed, including four five-session windows earning the December 1 gross cash payment. No opening print or correction evidence was inferred from those matches.

## Downloaded files

The separate [download plan](../scripts/trading-commodity-files.json) fixes the date, ETFs and calendar. Its manual Chrome reader uses the normal visible download button, with up to three symbols at a time, a shared request budget and a 12-minute break between batches. It cannot run on a different day or replace an existing attempt. Each file retains its original timestamp, source page, selection and byte hash. Use only the offline comparison for later review.

Exclude every minute beginning at or after the scheduled close. On November 27 the final eligible minute begins at 12:59 p.m. New York time. A 1 p.m. execution may set an official close, but a 1 p.m. minute can also contain after-hours trades. Never substitute a late minute or a 12:59 bar for an independently identified auction. The current incomplete date remains outside all comparisons.

### Regular minutes from November 16 through December 11

Run `npm run consensus:check-trading-files -- intraday`. All five files had the required early-close grid of 210 minutes. Omit every record from the incomplete December 14 date. Compare endpoints only when both exist and traded volume is positive.

| ETF | Complete grids out of 19 | Minutes excluded after early close | Matching Market History pairs | Matching Kibot opens | Matching Kibot closes |
| --- | ---: | ---: | ---: | ---: | ---: |
| SPY | 19 | 178 | 19 | 19 | 19 |
| QQQ | 19 | 177 | 19 | 19 | 19 |
| IWM | 19 | 127 | 19 | 19 | 18 |
| DIA | 15 | 36 | 19 | 19 | 18 |
| TLT | 19 | 99 | 19 | 19 | 18 |

DIA lacked one interior minute on November 23 and December 1, 3 and 4. Both endpoints were present. The five files included 617 bars beginning at or after the early close. Comparing the fifteen overlapping dates, only 43 daily opens equalled the 09:30 bar open and five daily closes equalled the last minute close. The agreement with Market History is consistent with a common input. It does not prove the feeds are independent.

## Five full daily downloads

On December 14 the five original daily CSVs were obtained with the regular download controls. `npm run consensus:check-trading-files -- daily` replays these owner-only originals. `npm run consensus:prepare-trading-controls` filled the first seven dates for four funds through the [Plover API](https://ploveranalytics.com/api/openapi.json). It reused the original TLT receipt and verified seven overlapping dates. Together with the previously pinned [SentiSense chart responses](https://sentisense.ai/docs/api/stocks/) this allows a three-way check across 28 completed sessions, November 3 through December 11.

| ETF | All three opens identical | All three closes identical | Same sign against raw and split histories | Daily within limits | Five sessions within limits | 21 sessions within limits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| SPY | 27 | 28 | 28 | 28 | 24 | 8 |
| QQQ | 28 | 28 | 28 | 26 | 15 | 0 |
| IWM | 28 | 28 | 28 | 27 | 19 | 0 |
| DIA | 27 | 28 | 27 | 26 | 18 | 0 |
| TLT | 28 | 28 | 28 | 28 | 24 | 8 |

Trading-Commodity differed from both other daily downloads at the SPY open on November 24 and the DIA open on December 4. All 140 directions were the same across these three products. Shared suppliers are possible. The display table differs from the higher-precision file on ten opening prices by at most half a cent. All 75 displayed closes are exact.

The separate raw and split histories add a different check. The DIA direction on November 3, QQQ close on November 20 and the three short-session conflicts above account for five failed daily comparisons. All 120 five-session and 40 monthly directions match. The cash calculation includes the DIA and TLT distributions in four weekly and eight monthly windows apiece. A mismatch inside a window prevents the window passing even when endpoints agree.

Across 67 issues, 740 elapsed targets represent 190 distinct fund and horizon windows. Prices met the numerical conditions on 561 targets. Among the 125 still awaiting approved prices, the 74 TLT targets pass the numerical test, and 51 QQQ targets include the disputed November 27 basis. Of these 125, 102 include that short session. This comparison reads forecast identities and dates only. It accepts no outcome and cannot prove exchange event identity, corrections, or public-use rights.

## How prices affect the 15-input historical experiment

The [fixed training procedure](TRADING_PRICE_SENSITIVITY.md) and [five file hashes](../scripts/price-sensitivity.json) use January through December 2024. `npm run consensus:price-sensitivity -- --record` saved only aggregate counts and scores in `.consensus/private-research/price-sensitivity-v1/comparison.json`. Subsequent calls need no arguments. `python3 -B scripts/verify-price-sensitivity.py` independently reads the annual files, rebuilds the earlier inputs, refits 350 regressions and checks the 234 adjusted bounds. Both implementations reproduced the changes on all five ETFs.

| Study result | Original controls | Trading-Commodity |
| --- | ---: | ---: |
| Correct with three inputs | 244 / 500 | 246 / 500 |
| Correct with all 15 inputs | 229 / 500 | 240 / 500 |
| Mean Brier gain from the other 12 together | −0.01819 | −0.01568 |
| Passing comparisons | 0 / 78 | 0 / 78 |

On 825 original training fund dates, 821 opens and 825 closes met the tolerances. Ten targets changed, six on the later forecast dates. The combined prediction changed direction 41 times. Ten-day block resampling treats the five funds on the same date as one unit. Negative gain means greater probability error. This sensitivity analysis uses historical proxies, preserves all holdouts and cannot add a vote or support a live accuracy claim.
