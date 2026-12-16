# Weekly analyst comparisons from two opening editions

A change in the average price target can reflect a revised estimate or a change in who supplied it. This check measures changes in the published means across small sets of companies. It cannot identify an individual analyst's action. The comparison has no voting weight.

## When a comparison appears

The daily publisher checks the [ordinary issuer targets](../lib/consensus/issuer-analyst-source.ts), ETF rating ranges and specific fund samples first. The [weekly reader](../lib/consensus/weekly-target-source.ts) supplies a comparison only where that evidence is absent. A flat daily reading keeps priority. Neither the market view nor TLT uses the weekly comparison.

1. Select the last exchange sessions of the previous two completed Monday–Friday weeks. A holiday can move an endpoint. No other substitute dates are allowed.
2. Select the last pre-open public edition on each of the current week's first two trading days. Both need their original morning witnesses, source receipts and the correct public archive hash. The first eligible observation is after the second opening. The comparison expires at the final exchange close of that week, including shortened sessions.
3. Require both original [SentiSense histories](https://sentisense.ai/docs/api/analyst-ratings/) to agree on identity, snapshot dates, clocks, headcounts, high, low and mean for both endpoints. Recheck the original ticker lists, N-PORT holdings and SEC issuer directories for the small-cap and Dow samples. If an endpoint is missing or revised, withhold the whole five-name group. No replacements.
4. Require at least three contributing analysts per company at each endpoint. Treat changed headcounts as uncertain and retain at least three comparisons with equal counts. A positive or negative sign must survive assigning every uncertain company to the other side. Otherwise the result is neutral. Unchanged means count separately.

| Funds | Company sample |
| --- | --- |
| SPY and QQQ | AAPL, AMD, MSFT, NVDA, QCOM |
| IWM | TWST, TXG, UMBF, BTSG, GKOS |
| DIA | GS, CAT, MSFT, UNH, AMGN |

The SPY and QQQ views share one reading. Microsoft also appears in the Dow sample. The five-company counts do not estimate whole-index performance. Equal headcounts can still conceal analyst turnover. Published targets can also move with changes in share basis. These counts cannot stand in for same-day observations, supply a training label or satisfy a prospective analyst study.

## Reproduction

From `web` run `npm run --silent consensus:check-weekly-targets` for the offline comparison. Run `python3 -B scripts/verify-weekly-targets.py` for a second reading of all source texts with decimal arithmetic. The diagnostics require all three groups. A new draft can preserve an independently verified group if another group is missing. Once a group is in the reviewed draft, a failed replay stops publication.

The December 14 and December 15, 2026 opening archives both carried December 4 and December 11 endpoints. The independent reader matched 60 endpoints across 30 deliveries. The records refer to 15 company slots and 14 distinct companies. The next expiry is December 18 at 4 p.m. New York. A fresh pair of original editions is required for the following week.

Only the cross-company calculations, times, issue identifiers and commitments can appear in a new issue. Individual targets, issuer-level measures, entire API responses and credentials stay private. [SentiSense API terms](https://sentisense.ai/agreement/api-terms/) sections 3, 4, 5 and 10.5 govern internal use, original analysis, attribution and retention. The issuer price records here have no role in evaluating an ETF return.
