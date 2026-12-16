# Five-fund FinLab check

**Current scope** · Source qualification only. This reader never opens the forecast archive, model, training queue or holdouts. Its outputs cannot admit a price, label, family vote or trading call.

## Access and use

[FinLab’s U.S. ETF catalog](https://finlab.finance/data/us-stock-data/us-etf-price) describes free daily observations since January 2016 and adjusted fields for distributions and share changes. Its December 14 snapshot listed 12,241 columns and coverage through December 11. A column count does not prove a particular instrument is present.

The financial-data clauses of [the provider’s terms](https://finlab.finance/terms) allow commercial product use and continued private retention with attribution for external use. Include **財經資料來源：FinLab** on any future output using its data. The check verifies these clauses in order, then the free-access notice and table fields. Recheck the terms in full before release, including any new conditions affecting the underlying product. The [earlier US database guide](https://finlab.finance/blog/us-stock-database-user-guide) discusses restrictions on Sharadar data. Do not infer identical provenance or terms for this ETF table.

The [official SDK](https://studio.finlab.finance/en/docs/details/get_data) requires an account for full data. The [CLI documentation](https://studio.finlab.finance/en/docs/cli) describes local sign-in. Do not paste credentials into the repository, terminal history or chat. The project does not export credentials. A free account suffices for this test. Decline a payment request or an upgrade.

## Public example

From `web`, `python3 -B scripts/review_finlab.py --example` checks the first free example and the original [SEC pricing supplement](https://www.sec.gov/Archives/edgar/data/831001/000191870426025096/form424b2.htm), retaining the reviewed originals under `.consensus/private-finlab/v1`. Reusing a saved example requires no requests. Review mode with no flag exits 2 when the local five-fund receipt is absent.

The August 19–26 QQQ illustration contains six rounded adjusted closes. A separate [Trading-Commodity Guide](https://trading-commodity.com/download/qqq/) daily file agrees with the disclosed August 26 closing value. Each example value defines an interval of possible common multipliers given half a cent of rounding. All six intervals intersect even though none of the displayed adjusted closes equals the ordinary daily close. This tests scale consistency over six dates. There are no opens or ex-dividend events in the example.

## Complete private comparison

Open [check-finlab-etfs.command](../scripts/check-finlab-etfs.command) on the publisher Mac. It uses `uv`, the installed Python 3.11 runtime and the pinned [FinLab package](https://pypi.org/project/finlab/2.3.21/). The first download uses the provider’s sign-in flow. Subsequent checks read the first complete receipt offline. The check never starts from a scheduler.

1. Read `us_fund_price` for open, close, adjusted open and adjusted close. Use the SDK’s memory cache. Select exactly SPY, QQQ, IWM, DIA and TLT from each table. Check 28 U.S. sessions from November 3 through December 11. Skip a closed date only if all five cells are empty. Stop on missing, duplicated, misdated or nonpositive entries. Preserve only the selected window and source checks privately.
2. Compare each raw pair with the matching daily file and the two [independently replayed controls](../scripts/private_source_comparison.py) for as-traded and split-only prices. Include the calendar, three-basis-point opening limit, fifteen-basis-point closing limit and direction check. Preserve every disagreement.
3. Reconstruct adjustments from the preceding close and verified gross issuer cash. Apply one common scale from the final close. Require both adjusted endpoints within one part per million of the reconstructed series. This sample contains DIA on November 20 and TLT on December 1. The two independent raw and split comparisons must agree. The window lacks an actual split, so a successful run cannot establish how the provider treats split events in general.
4. Compare 140 single-session, 120 five-session and 40 twenty-one-session windows. Exclude cash earned by prior holders from an ex-date opening purchase. Report counts, exceptions and dates privately. An SDK comparison alone cannot identify listing-market execution times or linked corrections for the November 27 shortened day. Keep the existing auction requirements and all prior decisions intact.

`python3 -B tests/test_finlab.py` exercises the timing, field, basis, grant and receipt safeguards with fixtures. The separate five-fund rehearsal using retained Trading-Commodity files and issuer-derived adjustments tests the checker only. It does not represent a download from FinLab.
