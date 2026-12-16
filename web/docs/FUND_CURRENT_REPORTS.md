# Company disclosures inside an equity fund

## Measurement fixed before the event counts

For each of SPY, QQQ, IWM and DIA use the latest locally verified public [SEC Form N-PORT](https://www.sec.gov/files/formn-port.pdf) known by the cutoff. Require a portfolio date at most 155 days old. We measure an identified sample from the disclosed holdings, without inferring the current holdings. TLT holds Treasury debt. Company filings cannot describe its issuers.

Take the 30 highest-weighted long positions in US common equities denominated in dollars, ordered by disclosed weight then class identifier. Match the [SEC company directory](https://www.sec.gov/files/company_tickers_exchange.json) using a normalized name only to shortlist a unique issuer. Check the exact class identifier from the holding's US security identifiers against a [Schedule 13G](https://www.sec.gov/files/sched13g.pdf) naming that issuer CIK. Take the latest unambiguous filing or amendment from the last year in the issuer's SEC submissions list. Never substitute a smaller holding, a different class or an earlier schedule when that check fails. Freeze the verified list before counting current reports. Count each issuer only once per fund. Require at least 20 verified issuers in each published sample. State its actual weight and portfolio date.

Use the ten consecutive completed US trading dates ending on the prior session. For each block of five, count distinct verified issuers with at least one original [Form 8-K](https://www.sec.gov/investor/pubs/readan8k.pdf) in the [EDGAR daily indexes](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data). Exclude amendments, duplicate and off-date rows. An absent or incomplete index withholds that window. Zero means no matching original report in a verified window. Require at least one matching issuer across the two periods for a comparison. Compare the change in count, with the same members on both sides.

This measures reporting activity. A filing can concern positive or negative news and the event can precede its filing date. Never interpret increased activity as an upward call. Keep this reading separate from article sentiment and from the registered news trial. Use it in the daily evidence panel only where the fund has no qualifying article reading. It creates no vote, price, training example or holdout decision. Keep originals and identifiers on the publishing host and publish aggregate measurements only.

## Run and verify

Use the normal daily preparation. It checks the source under the publication lock after the nightly EDGAR earnings readers have finished. On the first use of a new set of N-PORT filings it checks the company identities again. On ordinary days it reopens the same private originals and requires just the new trading date. A missing index, changed receipt, stale portfolio, delivery after cutoff or missing quarter keeps that comparison out of the issue. One fund with fewer than 20 identities cannot borrow from another fund.

- `npm run consensus:fund-current-reports -- --capture` saves the first verified receipts for that window, including on the first run with a new quarter. Rerunning a completed window is offline. The automatic daily step does the same work.
- `npm run consensus:fund-current-reports` checks the saved issue only, before that session opens. Exit 2 means fewer than four qualifying funds.
- `python3 -B scripts/verify-fund-current-reports.py YYYY-MM-DD` independently recounts the original filing records for a saved issue date. It uses no network. The issue publisher also reconstructs the full public signal from the private receipts before accepting it.
- Keep the private data under `.consensus/private-issuer-updates/v1`. The original N-PORT documents stay in the shared SEC holdings archive. Never move either folder into an export or a build.

## SEC topics inside each period

The daily preparer uses the exact reporting issuers in those two lists. It looks up the [EDGAR filing detail](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data) for each distinct issuer and accession once. It checks the filing type, company identifier, accession number, New York acceptance time, filing date, period of report and [Form 8-K item numbers](https://www.sec.gov/files/form8-k.pdf). Requests are sequential. The owner retains the original response and hash for offline reuse. A late capture cannot enter an earlier publication. A failure in this extra check withholds only the topics.

Public output contains report totals, the number filed after the reported event date, and counts by item for each of the two five-session periods. A report can cover several items. These counts are distinct from the unique issuer counts. The topic selection provides context only. The [private report](../.consensus/private-research/study-progress.html#filing-events) links each company to its primary document. It explicitly dates checks that finished after the cutoff. It never needs a browser login. The aggregate is rebuilt from originals for issuance. The checked edition remains immutable.

From `web` run `npm run consensus:filing-events -- YYYY-MM-DD`, using the date of the saved comparison. Only `--capture` for today's comparison can fetch missing pages. A separate offline parser, `python3 -B scripts/verify-filing-events.py YYYY-MM-DD`, reads the master index and compares any dates before the verified holdings lookup to the corresponding [SEC submissions](https://www.sec.gov/search-filings/edgar-application-programming-interfaces). The two implementations should return the same proof. Regenerate the private board using `npm run consensus:evaluate-directions -- --board`.

On December 15 the first check reproduced 34 issuer reports from 26 companies over ten sessions. All 34 item lists, acceptance clocks, filing dates and event dates agreed with the saved issuer submissions. The 45 fund assignments reflect overlapping holdings. This was a later private review. The morning archive was already closed.

## First source check on December 15

The SEC [daily master](https://www.sec.gov/Archives/edgar/daily-index/2026/QTR4/master.20261214.idx) and [JSON index](https://www.sec.gov/Archives/edgar/daily-index/2026/QTR4/index.20261214.json) can reflect different versions of unrelated forms. For example, the December 1 JSON was revised on December 10 and included 19 additional filings on the original date. Both contained the same 210 original current reports. The check requires an exact match of all original 8-K issuer and filing keys on each date, after validating both files and their clocks. Amendments and records filed on other dates are excluded. Separate cofilers may share an accession.

Both implementations agreed on 2,076 issuer and filing pairs across all ten sessions and on every sample count. The chosen names remain fixed across both periods. The table counts companies and does not give any company more than one observation per period.

| ETF | Holdings as of | Verified issuers | Disclosed weight | Dec 1–7 | Dec 8–14 |
| --- | --- | ---: | ---: | ---: | ---: |
| SPY | Sep 30 | 22 | 36.92% | 4 | 5 |
| QQQ | Sep 30 | 24 | 57.16% | 3 | 6 |
| IWM | Sep 30 | 28 | 8.07% | 7 | 6 |
| DIA | Jul 31 | 24 | 72.10% | 5 | 4 |

In the pre-issue check, IWM and DIA lacked qualifying article samples. The other funds retained their prior methods. The sign for IWM and DIA describes only the change in company count. It gives no information about whether the announcements were favorable. Neither article trial can use the counts.
