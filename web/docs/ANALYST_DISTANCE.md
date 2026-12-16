# Do analysts see more upside after the stock has moved?

## Comparison set before joining targets to closing prices

Use [Dalsna Finance](https://dalsnafin.com/analysts/methodology#download) compiled targets (credit [dalsnafin.com](https://dalsnafin.com), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Discard retractions. Keep published target dates and numbers in the publisher's private directory. Do not use article text, third-party market prices, the site's outcomes, ratings, or membership data.

Treat this as a current observation. The archive does not establish when each record first became available. A historical report date cannot be used to claim a historical forecast. The first review on December 15 counted the records, markets and matched pairs before comparing any target with a share price.

### Scope and dates

- Use the last 84 US trading sessions (four standard 21-session periods) ending with the previous week's final session. Fix one comparison per ETF per week. Never switch the dates on late deliveries.
- Reopen the four latest verified [SEC N-PORT filings](https://www.sec.gov/data-research/sec-markets-data/form-n-port-data-sets). Require positive, long US equity in USD with a matching US ISIN and CUSIP. Take one position per issuer with a unique normalized company name in the [SEC exchange directory](https://www.sec.gov/files/company_tickers_exchange.json), one US listed ticker and a matching target company name. This is a subset of reported holdings. Companies can belong to several funds. Treat each fund separately. Exclude TLT.
- Select the last two different publication dates for each firm and ticker in the window. Use only the default one-year horizon on both dates, each with one unambiguous target. For each of these two dates exclude conflicting same-day figures, nontrading dates and repeated links across dates. Never move back to a third date to replace an invalid pair. A research firm can change the individual analyst.
- Use the [Market History regular-session daily close](https://getmarkethistory.com/docs/bars/) in as-traded units for each publication date. Require every session of the selected window on the consolidated series. No prices, trade identifiers or source rows leave the private publisher. [Market History licence](https://getmarkethistory.com/docs/terms/).

### Calculation

Divide each target by the corresponding close, subtract one, multiply by 10,000 and round to the nearest basis point with halves away from zero. Take the later figure less the earlier one. This compares the distance to a target at two dates. It can fall even when the target rises. It is not a return. Each ratio uses one day's share basis. A stale quote or a mismatched currency or split basis could still skew the comparison. Never use this data to settle an ETF forecast.

Count each firm once within an issuer. A majority of increases over decreases counts as wider upside. The reverse counts as narrower. Equal counts are unchanged. Combine issuers by the same rule, with one count per issuer. Require at least five covered issuers and three research firms per fund. Withhold the affected fund if a selected source record cannot be reproduced. Resolve no gap by dropping an inconvenient estimate.

A wider distance does not predict a gain. The source links and direction counts describe a change in analyst expectations relative to prices. Keep the registered SentiSense tests, all archived votes and model reservations unchanged.
