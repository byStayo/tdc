# Common U.S. equity sessions through 2028

The December 13, 2026 review confirmed the two outstanding 2027 dates. The [Nasdaq holiday schedule](https://www.nasdaq.com/market-activity/stock-market-holiday-schedule?display=b2b) and [NYSE holiday table](https://www.nyse.com/trade/hours-calendars) both show a 1 p.m. Eastern equity close on Friday, November 26. The [Nasdaq 2027 trading calendar](https://www.nasdaq.com/docs/2027-trading-calendar) marks December 24 as a market holiday. Its yellow marker on December 31 denotes an MSCI event. The NYSE table explicitly says there is no observed holiday for January 1, 2028. December 31 therefore has the normal 9:30 a.m. to 4 p.m. session.

Each additional day has its own identifier, `us-equities-core-2027-11-26-reviewed-2026-12-13-v1` and `us-equities-core-2027-12-31-reviewed-2026-12-13-v1`. Consecutive coverage now runs from January 1, 2026 through July 2, 2028. Previously covered windows keep their original identifiers. Windows spanning multiple reviews record each applicable identifier in date order.

NYSE Group published its 2026–2028 holidays and special closes on December 23, 2025. Nasdaq General 3 Rule 1030 defines its business holidays and their weekend observance. Nasdaq Equity 1 defines its ordinary core session. The SEC’s April 2026 approval of Nasdaq’s expanded hours preserves the 9:30 a.m. opening cross, the 4 p.m. ordinary close and Nasdaq’s authority to designate an earlier close. The times in this table concern the core session in New York. [NYSE dated announcement](https://ir.theice.com/press/news-details/2025/NYSE-Group-Announces-2026-2027-and-2028-Holiday-and-Early-Closings-Calendar/default.aspx) · [NYSE exchange table](https://www.nyse.com/trade/hours-calendars) · [Nasdaq holiday rule](https://listingcenter.nasdaq.com/rulebook/nasdaq/rules/nasdaq-general-3) · [Federal Register holiday rule filing](https://www.govinfo.gov/content/pkg/FR-2021-12-03/html/2021-26242.htm) · [Approved Nasdaq trading hours](https://www.govinfo.gov/content/pkg/FR-2026-04-15/html/2026-07259.htm)

## Capacity for full-session comparisons

The November 24, 2026 reference calculation counts a target only if both the target and the immediately preceding session last 390 minutes. A confirmed short session can support a calendar-based outcome when the necessary price evidence is available. It excludes both that day and the following session from this full-session comparison.

| Part of the reviewed calendar | First eligible target in this part | Possible full-session pairs |
|---|---|---:|
| November 24, 2026–November 25, 2027, including the November 23 lookback | November 24, 2026 | 248 |
| November 26, 2027–July 2, 2028 | November 30, 2027 | 148 |
| July 4–November 23, 2028 | July 6, 2028 | 99 |
| November 25–December 31, 2028 | November 28, 2028 | 23 |

There are 518 possible pairs in this reference period. The 300th falls on February 11, 2028 and the 500th on December 4, 2028. Requiring two prior full sessions leaves 513 possible targets with the 500th on December 11, 2028.

For a December 13, 2026 registration that requires the latest source day to follow registration, the first possible prior-day comparison targets December 15. The upper bounds through 2028 are 506 targets with one prior full session and 502 with two. Their 500th dates are December 20 and December 27, 2028 respectively. Each recorded observation still requires its own original evidence, timely witness, eligible settlement and any required separation between test windows.

## Dates awaiting an exchange notice

July 3 and November 24, 2028 remain unresolved. NYSE schedules 1 p.m. closes. The reviewed Nasdaq and FINRA materials do not yet establish the common hours for either date. The exchange calendar ends on December 31, 2028.

The SEC-approved national market system procedure assigns any different regular hours to the participant maintaining the primary listing. NYSE’s schedule therefore settles Arca’s published dates. Nasdaq’s own designation or an applicable UTP/FINRA notice naming the common equity session can resolve these two gaps. The November 24 fetch of Nasdaq Trader’s usual calendar PDF returned a real PDF for 2026 and HTML error pages for 2027 and 2028. [SEC order, section X](https://www.govinfo.gov/content/pkg/FR-2001-04-17/html/01-9504.htm) · [Nasdaq Trader schedule](https://www.nasdaqtrader.com/Trader.aspx?id=Calendar) · [UTP SIP Thanksgiving notice](https://www.nasdaqtrader.com/TraderNews.aspx?id=UTP2026-34) · [FINRA schedule](https://www.finra.org/filing-reporting/market-transparency-reporting/holiday-calendar) · [Cboe exchange CSV](https://www.cboe.com/us/equities/holidays/csv/)

Dates in separate intervals can appear together in a settlement inventory. An individual outcome from issue time through exit, a consecutive feature or a corporate-action adjustment must stay within one contiguous interval. A new edition on the first ordinary day after a gap can have a daily target. A feature that needs the preceding ordinary day must wait for another session.

## Treasury statement dates

The separate [Federal Reserve K.8 calendar](https://www.federalreserve.gov/aboutthefed/k8.htm) covers 2026–2030. Daily Treasury Statement comparisons use Reserve Bank business days. Banks remain open on the preceding Friday for Saturday holidays, including December 24 and December 31, 2027 and November 10, 2028. They close on the following Monday for Sunday holidays, including November 12, 2029. The statement window ends on the bank day before publication. All six dates still require the Treasury records. Bank dates beyond 2028 confer no equity-session coverage.

## Reproduce the review

The Python verifier covers the eight sources from the November 24 review. Its offline mode checks their pinned SHA-256 hashes. For the December extension, check the Nasdaq 2027 table and the color legend in the linked PDF against the NYSE table, then check the K.8 Reserve Bank footnotes separately. From `web`, the following commands cover the earlier source review and the calendar regressions.

```sh
python3 -B scripts/verify-exchange-calendar-sources.py --live
python3 -B scripts/verify-exchange-calendar-sources.py --saved .consensus/private-common-equity-calendar
node --experimental-strip-types --test --test-isolation=none tests/consensus-exchange-calendar.test.ts tests/treasury-savings.test.ts tests/marketparquet.test.ts
```
