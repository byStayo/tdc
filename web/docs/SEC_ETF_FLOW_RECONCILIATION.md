# Comparing SEC filings with ETFIQ daily share flows

The weekday publisher checks for new SEC filings and amendments, then runs this comparison. When the five filing identities and reviewed exchange sessions match an existing comparison, it replays that receipt with zero ETFIQ requests. To check an announced ETFIQ historical backfill against the same filings, use `--collect`. Each new comparison retains its first local timestamp.

This private check compares each fund’s public Item B.6 fiscal quarter with the computed daily flows in its original ETFIQ history. Each comparison carries the fund, SEC accession, reporting period, EDGAR acceptance time, ETFIQ observation date, original source hashes and first local comparison time. [SEC filings and verified fund identities](SEC_ETF_FLOW_CONTROL.md)

ETFIQ calculates daily flow from the change in issuer share counts valued at the earlier NAV, adjusting the earlier count for confirmed splits. It dates that amount to the later count. For each economic order session in the SEC quarter, the primary comparison selects exactly one ETFIQ row whose NAV date is that session and whose count date is the immediately following reviewed exchange session. This includes the first trading-day count after quarter-end. A separate diagnostic includes the later count dates inside the fiscal quarter. It exposes how much changing the two boundary observations affects the dollar difference. [ETFIQ fund-flow methodology](https://etfiq.com/methodology/flows)

The issuer comparison shows two SEC definitions. One subtracts redemptions from sales, while the other adds dividend and distribution reinvestments as ETFIQ does for its filed-month figures. The independent side reads the individual fund’s daily share-count calculations. ETFIQ’s own published monthly series and filing comparisons can use the same SEC accession. The daily flow includes both legs of identified round trips. Split-adjusted daily amounts already incorporate the provider’s adjustment. [SEC Item B.6](https://www.sec.gov/about/forms/formn-port.pdf#page=9) · [ETFIQ’s filed-month and daily definitions](https://etfiq.com/methodology/flows)

The report lists coverage, measured zero days and excluded economic dates. A held or multi-session observation, a provider warning, a duplicate, an unverified source or a missing or conflicting date prevents a complete-period difference. A partial period has a subtotal only when at least one order session qualifies. The reported differences preserve the issuers’ decimal precision and ETFIQ’s published whole-dollar daily observations. Differences and agreement on direction describe these observed windows. Predictive testing is separate.

Run from `web` after collecting the SEC originals. Give the replay command the 64-character `receipt` emitted by the first command.

```sh
python3 -B scripts/reconcile-sec-etfiq-flows.py --collect
python3 -B scripts/reconcile-sec-etfiq-flows.py --replay RECEIPT_SHA256
python3 -B -m unittest discover -s tests -p test_sec_etfiq_comparison.py
```

Each private receipt under `.consensus/private-sec-etfiq-comparisons/v1/` pins the original ETFIQ response hashes, dated daily computed amounts and their quality markers. The offline replay verifies the SEC originals and recomputes coverage and differences from the permitted ETFIQ fields and the publisher’s exchange calendar. Issuer NAVs, net assets, share counts, vendor split factors and prices are discarded during collection. Rechecking the full ETFIQ response hash requires the original provider response. [ETFIQ licence and attribution](https://etfiq.com/license/)

## TLT accounting differences and QQQ's opening balance

The November 20 follow-up replays the original comparison and an independent TLT shareholder report. All 64 June–August share-count dates passed the original calendar and source checks. The daily sums minus the issuer's B.6 net were +$371,261.84 in June, −$20,217.67 in July and −$1,233,742.55 in August. The quarter difference is −$882,698.38. Summing whole-dollar daily values instead of using ETFIQ's three computed monthly totals accounts for +$2. The file reports zero split events and zero round trips. ETFIQ's own August comparison failed its NAV-precision and fee check. The timing of individual AP orders, charges and full-precision valuations remains unavailable. [ETFIQ TLT flows](https://etfiq.com/funds/tlt) · [Issuer's quarterly B.6 filing](https://www.sec.gov/Archives/edgar/data/1100663/000207169126024225/0002071691-26-024225-index.htm)

TLT's semiannual financial statement gives a second accounting benchmark. The 127 March–August observations assigned to the economic order session come in $812,042 below the shareholder report's net capital transactions. On the later share-count date, the total comes in $786,322.91 below the sum of the two quarterly B.6 filings. Shifting the boundary records changes the ETFIQ total by $373,635,852. These observations identify which date basis more closely matches each filing for this period. The issuer says its financial-statement sales can include variable transaction charges, and the earlier annual filing states historical fee rates. Neither supplies the fees or orders behind the remaining difference. [Semiannual financial statements and Note 9](https://www.sec.gov/Archives/edgar/data/1100663/000110066326000074/primary-document.htm) · [March–May B.6 filing](https://www.sec.gov/Archives/edgar/data/1100663/000207169126016714/0002071691-26-016714-index.htm) · [Annual fee disclosure](https://www.sec.gov/Archives/edgar/data/1100663/000141036826044733/primary_doc.xml)

QQQ's separate shareholder report identifies its March 31 opening share count and NAV. EDGAR accepted that report on June 1. ETFIQ's dated QQQ share-count flow history starts October 6. The April–June comparison still has zero of 62 daily flow pairs. Hong Kong's listing circular identifies the same trust and an exchange publication route for outstanding units, but HKEX requires permission for scripted retrieval and model use. Invesco's US site also restricts automated and derivative uses. A dated GitHub candidate multiplies scraped TradingView share-count changes by a Yahoo market close. That formula cannot reproduce the issuer-NAV comparison. [QQQ shareholder report](https://www.sec.gov/Archives/edgar/data/1067839/000119312526250483/8deb6f921189c0e.htm) · [Invesco US terms](https://www.invesco.com/us/en/resources/terms-of-use.html) · [HKEX listing circular](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2025/ce_SEHK_CT_020_2025_1.pdf) · [HKEXnews terms](https://www2.hkexnews.hk/Global/Exchange/Terms-of-Use?sc_lang=en) · [GitHub candidate's collection code](https://github.com/isaergun/etf-flows-data/blob/b4fc4a2f021ef57b66baab79849aed7483cba931/etf_scraper/collect.py)

The diagnostic requires the immutable all-five comparison and its five original filings. Collection fills missing, hash-pinned inputs and saves an owner-only verification receipt under `.consensus/private-sec-etf-flows/issuer-diagnostic-v1/`. If ETFIQ's current file changes, use the retained source projections. The daily comparison reads the individually computed flows. ETFIQ's filing-based monthly tags are used solely to identify the original B.6 month slots, which must match uniquely. The shareholder report is independently replayed from its compressed SEC HTML, including the two separate tables that state TLT's capital transactions. Run from `web`.

```sh
python3 -B scripts/diagnose-sec-etfiq-discrepancies.py --collect
python3 -B scripts/diagnose-sec-etfiq-discrepancies.py --replay
python3 -B -m unittest discover -s tests -p test_sec_etfiq_discrepancies.py
```

### Checking the TLT difference against both sides of the filing

From `web`, run `python3 -B scripts/diagnose-tlt-flow-accounting.py` to replay the frozen 64 daily observations, each monthly sales and redemption amount, and the independent shareholder-report receipt. The SEC data dictionary places the three monthly slots in chronological order. The command checks that ordering directly against the fiscal quarter. [SEC N-PORT data dictionary](https://www.sec.gov/files/nport_readme.pdf) · [TLT filing](https://www.sec.gov/Archives/edgar/data/1100663/000207169126024225/0002071691-26-024225-index.htm)

Adding offsetting purchases and redemptions within a day increases both gross totals equally when their share quantities, dates and valuation basis agree. The ETFIQ daily net exceeded the issuer’s June net by $371,261.84. Even allowing $1 of reporting error on each of 21 days, at least $371,240.84 of June’s difference requires something beyond a nonnegative charge added only to issuer sales. The original quarter difference remains −$882,698.38. Identifying its cause requires the dated share counts, full-precision valuation basis or order accounting for those same months. [ETFIQ TLT flows](https://etfiq.com/funds/tlt) · [Form N-PORT Item B.6](https://www.sec.gov/about/forms/formn-port.pdf#page=9)


### Weekday share-count check

The private TLT adapter reads the fund-level outstanding share count from two issuer documents. It verifies their source hashes, fund identity, publication time and printed valuation, trade and settlement dates. It compares the change in shares separately on the two candidate dates. The file terms restrict pricing and attribution. Only nonpricing fields are retained for this internal check. Raw documents, personal credentials and amounts stay outside the public release. [File-delivery terms](https://www.ishares.com/us/literature/holdings/fdf-terms-of-use.pdf)

Run `python3 -B scripts/research-tlt-share-counts.py --scheduled` from `web` for the last four completed trading sessions. The installed weekday job already does this after collecting the morning edition. It uses the existing exchange calendar and Poppler. The private directory is `.consensus/private-tlt-share-counts/v1/`. To reproduce one comparison offline, pass the printed receipt to `--replay`. A partial result reports separate sample sizes and dates for both clocks. The adapter saves verified dates independently when the provider is late. An unresolved clock or missing price basis cannot authorize forecast training.

## QQQ statement reconciliation for April through September 2026

The new check compares the issuer's own disclosures. It leaves the ETFIQ calendar comparison unchanged. ETFIQ's [QQQ history](https://etfiq.com/funds/qqq) checked December 14 contained 43 dated entries through December 11. Its first date was October 6. None covers a July through September NAV date.

The [March 31 interim statement](https://www.sec.gov/Archives/edgar/data/1067839/000119312526250483/8deb6f921189c0e.htm) and [September 30 annual statement](https://www.sec.gov/Archives/edgar/data/1067839/000119312526488043/8df522241e0b31c.htm) have the same opening number of shares and the same prior-year comparatives. Subtract each first-half amount from its full-year counterpart. Shares outstanding increased by 33,750,000 in the second half. This agrees with shares issued less shares repurchased. Both filings refer to the same series and class as the N-PORT originals.

| US dollars | [June N-PORT](https://www.sec.gov/Archives/edgar/data/1067839/000106783926000030/primary_doc.xml) plus [September N-PORT](https://www.sec.gov/Archives/edgar/data/1067839/000106783926000035/primary_doc.xml) | Annual less interim | Difference |
| --- | ---: | ---: | ---: |
| Sales | 585,534,315,174.27 | 485,401,833,753 | 100,132,481,421.27 |
| Repurchases | 462,173,546,715.14 | 462,173,546,715 | 0.14 |
| Net | 123,360,768,459.13 | 23,228,287,038 | 100,132,481,421.13 |

The two dollar-rounded statements allow at most one dollar of combined rounding. Only repurchases agree. On December 14 the SEC index showed no amendment to these four documents. Fresh downloads of the N-PORT XML matched the saved SHA-256 values. The comparison cannot identify which reporting basis or entry explains the gap. Do not infer a corrected month, derive daily shares or promote a net capital signal from it. Holdings checks use separate fields.

Run `npm run consensus:compare-qqq-flows` from `web` to replay the private originals. The optional `-- --collect` retrieves only missing shareholder documents and verifies them against the pinned hashes. Both original quarterly receipts are required. The offline result always grants zero new daily observations and no model approval, even when the statement checks agree.
 The weekday SEC check replays this comparison offline. A newer period or accession needs separate review. Neither changes the earlier comparison.

## Annual creation and redemption activity for the five funds

Run `npm run consensus:sec-participants` for the dated review of [Form N-CEN Item E.2](https://www.sec.gov/files/formn-cen.pdf#page=35). The command replays the filed dollar amounts on each side. Add `-- --collect` to request missing approved originals and compare the four SEC submissions lists. The existing weekday collector reuses those same four lists from its N-PORT check. It makes no extra network request for this review. A revised accession, a shortened list, or a changed original withholds the current comparison. Inspect the filed original before refreshing the references. The [private board](../.consensus/private-research/study-progress.html#sec-flows) always labels this table as historical.

| ETF | Period ended | Filed | Active firms / listed rows | Three largest creation shares combined | Three largest redemption shares combined |
| --- | --- | --- | ---: | ---: | ---: |
| [SPY](https://www.sec.gov/Archives/edgar/data/884394/000141036826023904/primary_doc.xml) | Dec 31, 2025 | Mar 13, 2026 | 26 / 42 | 65.59% | 66.95% |
| [QQQ](https://www.sec.gov/Archives/edgar/data/1067839/000106783926000042/primary_doc.xml) | Sep 30, 2026 | Dec 11, 2026 | 26 / 38 | 72.11% | 75.35% |
| [IWM](https://www.sec.gov/Archives/edgar/data/1100663/000100472626009545/primary_doc.xml) | Mar 31, 2026 | Oct 9, 2026 | 15 / 36 | 58.07% | 61.64% |
| [DIA](https://www.sec.gov/Archives/edgar/data/1041130/000141036826023903/primary_doc.xml) | Dec 31, 2025 | Mar 13, 2026 | 15 / 42 | 53.24% | 61.21% |
| [TLT](https://www.sec.gov/Archives/edgar/data/1100663/000141036826044733/primary_doc.xml) | Feb 28, 2026 | May 14, 2026 | 12 / 36 | 81.99% | 81.14% |

One active firm has a positive dollar amount on at least one side. Inactive aliases can repeat. Check each active firm's legal entity identifier including its checksum, normalized broker file number, CRD and name for duplication. Use decimal dollars and sort purchases and redemptions independently. The firms leading one side can differ from those leading the other. Only SPY and DIA have the same full-year reporting period. Report dates and SEC acceptance times remain separate.

The [original IWM filing](https://www.sec.gov/Archives/edgar/data/1100663/000100472626004646/primary_doc.xml) and October amendment contain the same ETF section for that series. Four more recent iShares Trust indexes concern other series. Check all four and exclude TLT from the two March indexes. QQQ reports a short period, and its [earlier transition report](https://www.sec.gov/Archives/edgar/data/1067839/000106783926000018/primary_doc.xml) has no ETF detail. Do not compare the September report as a full year.

The three N-PORT quarters from January through September record $708,977,881,933.30 in sales. QQQ's short-period E.2 records $628,342,475,243.64 in purchases. If the short period includes all those months and the valuation definitions agree, purchases in the contained months exceed the reported total by $80,635,406,689.66. Those conditions are unverified. This cross-check cannot locate a faulty entry or repair missing daily values. Keep the E.2 reports separate from customer flows, positioning and forecasts.

### Replaying the first six months

The [December 31 N-PORT](https://www.sec.gov/Archives/edgar/data/1067839/000106783926000016/primary_doc.xml) and [March 31 N-PORT](https://www.sec.gov/Archives/edgar/data/1067839/000106783926000024/primary_doc.xml) provide the first half of the same fiscal year. Compared with the interim statement, gross sales differed by −$0.10, repurchases by −$0.46 and net sales by +$0.36. Each is inside the $0.50 rounding tolerance for one statement. The April through September difference remains unresolved. `npm run consensus:compare-qqq-flows` checks all four quarters. The weekday SEC comparison with ETFIQ returned 64/64 SPY, 0/64 QQQ, 64/64 IWM, 63/63 DIA and 64/64 TLT. These are matched dates. They do not establish that the amounts agree.

### Which QQQ period needs a closer look?

On the publisher run `npm run consensus:compare-qqq-flows -- --assets`. The first run on a new host can add `--collect` to check the two original schedules against their index entries and SHA-256 digests. The regular comparison and the weekday collector make no additional requests. Use the [December schedule](https://www.sec.gov/Archives/edgar/data/1067839/000106783926000016/edgar.htm), the [March statement](https://www.sec.gov/Archives/edgar/data/1067839/000119312526250483/8deb6f921189c0e.htm), the [June schedule](https://www.sec.gov/Archives/edgar/data/1067839/000106783926000030/edgar.htm) and the [September statement](https://www.sec.gov/Archives/edgar/data/1067839/000119312526488043/8df522241e0b31c.htm).

For each quarter, subtract the net share sales and the two investment gain components from the change in net assets reported in the schedules and statements. Count every [N-PORT B.5.c](https://www.sec.gov/files/formn-port.pdf#page=9) derivative category once after checking all seven instrument subtotals. Add B.5.d for other investments. Income, distributions and differences in accounting can remain in that calculation. At each half year verify the statement's opening assets, net investment income, distributions, gains and net share sales against the ending balance.

| Quarter ending | N-PORT net assets minus schedule or statement | Change remaining after net sales and gains |
| --- | ---: | ---: |
| December 2025 | −$0.16 | $212,281,039.20 |
| March 2026 | $1,385,868,746.08 | −$71,342,550.75 |
| June 2026 | $4,345,016,922.66 | −$1,611,163,309.13 |
| September 2026 | −$1,367,925,931.00 | −$98,518,448,583.04 |

Start the next review with the July through September sales records. In April through September the gain difference is −$10,064,267.96 and statement income after distributions is −$7,194,739. Neither accounts for the $100,132,481,421.13 net share-sales discrepancy. The March net assets also disagree despite first-half sales matching. A remaining change alone cannot identify a faulty month, justify a replacement value or recover missing daily observations.
