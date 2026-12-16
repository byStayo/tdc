# Trading on IEX before the US open

## Scope fixed before comparing the two periods

The first December 14 check found multi-trade observations for IWM and TLT in two overlapping hours. To test whether an observation can be repeated, use 15 earlier full trading days from November 19 through December 11, 2026. This excludes Thanksgiving and the November 27 short day. Check every fund. Do not open forecast outcomes or returns in this exercise.

Use the [IEX trading hours](https://www.iex.io/resources/trading/trading-hours-holidays) and [Market History IEX hourly bars](https://getmarkethistory.com/docs/coverage/#iex-feediex) for extended trading. This measures a single exchange. The [data licence](https://getmarkethistory.com/docs/terms/) permits derived comparisons. Keep all original trades, bars, sizes, exact price changes and receipts private.

The half-hour grid, aligned using [the time zone option](https://getmarkethistory.com/docs/bars/), has two non-overlapping buckets. IEX begins trading at 8 a.m. New York time, so the bucket starting at 7:30 covers trading from 8 to 8:30. The next spans 8:30 to 9:30 and excludes the regular open. Use the volume-weighted average price in each period. Require the two venue and session labels, exact timestamps and symbol identities, full coverage through the prior close, strictly positive, consistent prices within the bar, no synthetic fills, at least ten trades and 100 shares in **each** period.

To consider a fund as a backup, require at least 10 of the 15 dates to pass. Each new day must qualify separately. A thin or empty delivery stays absent. Compare the two averages rounded as a percent change to the nearest tenth of a percent. A tie is neutral only after both observations qualify. Require all four equities for any market comparison. This cannot be used to replace the full consolidated premarket in a registered study, to infer an entry price, to change an earlier issue or to cast a vote.

## Result

On December 16 at 03:03 UTC a private free-tier capture returned 647 hourly rows across all sessions and five funds. The two premarket periods were selected by their New York timestamps. The source test was fixed in commit `64d0084`.

| Fund | Both periods present | Both met the activity minimum | Required |
| --- | ---: | ---: | ---: |
| SPY | 15 | 1 | 10 |
| QQQ | 12 | 1 | 10 |
| IWM | 3 | 2 | 10 |
| DIA | 1 | 0 | 10 |
| TLT | 8 | 1 | 10 |

All five fell short. The source stays out of the daily fallback. From `web`, run `python3 -B scripts/verify-iex-morning.py` to repeat the offline audit of the five originals. It checks the fixed archive digest and the provider response before counting eligible periods. It opens no return ledger or future outcome.
