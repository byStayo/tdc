# ETFIQ daily fund-flow context

## Opposite portfolios on one benchmark

The [comparison design](OPPOSING_FUND_FLOWS.md) and [original plan](../scripts/pair-flow-plan.json) were recorded before joining the ETF outcomes. The [SEC directory](https://www.sec.gov/files/company_tickers_mf.json), [September filings](https://data.sec.gov/submissions/CIK0001174610.json) and ten prospectuses confirmed the exact ticker, class, index and multiplier. Each link below opens the original prospectus. The paired numbers are daily targets before expenses.

| Reference | Benchmark | +2× | −2× |
| --- | --- | --- | --- |
| SPY | S&P 500 | [SSO](https://www.sec.gov/Archives/edgar/data/1174610/000117461026001012/f46053d1.htm) | [SDS](https://www.sec.gov/Archives/edgar/data/1174610/000117461026000995/f46125d1.htm) |
| QQQ | Nasdaq-100 | [QLD](https://www.sec.gov/Archives/edgar/data/1174610/000117461026001007/f46054d1.htm) | [QID](https://www.sec.gov/Archives/edgar/data/1174610/000117461026001042/f46153d1.htm) |
| IWM | Russell 2000 | [UWM](https://www.sec.gov/Archives/edgar/data/1174610/000117461026001041/f46138d1.htm) | [TWM](https://www.sec.gov/Archives/edgar/data/1174610/000117461026000977/f46142d1.htm) |
| DIA | Dow Jones Industrial Average | [DDM](https://www.sec.gov/Archives/edgar/data/1174610/000117461026001006/f46059d1.htm) | [DXD](https://www.sec.gov/Archives/edgar/data/1174610/000117461026001004/f46148d1.htm) |
| TLT | ICE U.S. Treasury 20+ Year Bond | [UBT](https://www.sec.gov/Archives/edgar/data/1174610/000117461026000994/f46025d1.htm) | [TBT](https://www.sec.gov/Archives/edgar/data/1174610/000117461026001055/f46036d1.htm) |

From `web` on the publishing Mac, run `npm run --silent consensus:pair-flows` to reproduce the frozen comparison. Use `python3 -B scripts/verify-pair-flows.py` for the separate reconstruction of every date, issuer objective, model prediction, comparison score and block-bootstrap calculation. These are offline checks. The [private study board](../.consensus/private-research/study-progress.html#pair-flows) suppresses the results if the sealed comparison or source controls change.

The histories of all ten products covered 360 eligible sessions. Only 11 also had valid flows for all five direct funds. That original control remains unscored. In the separate test with the previous session as control, the added flows gave 238 correct decisions versus 244 without them across five funds on the same 100 later dates. None passed all three error comparisons. There is no new vote, model or production label.

The historical test uses [ETFIQ](https://etfiq.com/flows/) figures collected December 15, 2026. Each fund link on the owner board identifies its source. ETFIQ’s [full licence](https://etfiq.com/license/) applies to computed figures. Issuer levels, holdings and prices are excluded. `npm run --silent consensus:pair-delivery` reads the current morning’s optional coverage check. Only `-- --capture` can request the two policy pages and the 15 files on a new eligible date. The control expects the ETFIQ effective date two trading sessions before the opening, its preceding NAV date, and an identical printed date for the ten ProShares counts. Missing, held, multi-session, flagged, split and round-trip observations are never converted to zero. Exit 2 indicates incomplete or ineligible coverage. This failed test has no scheduled request, publisher dependency or holdout access.

## All five fund histories and their comparison groups

ETFIQ revised its November 20, 2026 aggregate. Its earlier file omitted SPY and DIA. At 07:03 New York on November 24, all five net flows matched the individual fund histories exactly. The source NAV date was November 19. Each fund is compared with the other eligible ETFs in its provider category. [ETFIQ market file](https://etfiq.com/data/flows/daily/latest.json) · [Methodology](https://etfiq.com/methodology/flows) · [November 23 licence](https://etfiq.com/license/)

| Fund | Net flow, USD | Flow / prior net assets | Other ETFs with inflows | With outflows | Flat |
| --- | ---: | ---: | ---: | ---: | ---: |
| SPY | −1,539,201,250 | −0.20% | 149 | 99 | 579 |
| QQQ | +612,981,544 | +0.14% | 148 | 100 | 579 |
| IWM | +435,781,797 | +0.60% | 148 | 100 | 579 |
| DIA | −24,539,606 | −0.06% | 149 | 99 | 579 |
| TLT | −96,374,380 | −0.20% | 54 | 43 | 301 |

The market file reported $2,197,614,281 of net creations across 2,684 eligible funds. It held 84 for review and excluded 49 with counts spanning sessions. SPY, QQQ, IWM and DIA use the Stocks group. TLT uses Bonds. Other and unclassified funds are outside those groups. Genuine zero flows count in the group denominator. Each fund is excluded from its own comparison.

Once the first group of requests finishes, the publisher reads the market file and each eligible fund history. Only an interrupted connection gets a second attempt, at the same URL after 750 milliseconds. A returned HTTP error, rate limit, held row, missing fund or failed validation ends that read. All successful files still need independent checks before the cutoff. Issuing a reviewed draft never makes a recovery request. Shared private receipts under `.consensus/private-etfiq-flow-peers/v1` store the comparison members and signs, target computed flows, dates, native hashes and first capture times. A history mismatch withholds that comparison. The public aggregate and other funds are checked separately. The two representations come from the same provider. [Collector](../lib/consensus/etf-flow-peers.ts)

The private forward study tests whether the fund's net flow percentage adds predictive value beyond the difference in fractions of peers with inflows and outflows. The target is the next ordinary session's open-to-close return sign. It requires the immediately prior session's count date, the preceding NAV date, a morning public witness and inputs first captured after registration. Across the first eight distinct archived pre-open mornings with an ETFIQ sample, one had the immediately prior count date. Friday's flows supply dated context on Tuesday, November 24. [Study policy](../lib/consensus/etf-flow-study-policy.ts)

Register once with `npm run consensus:fund-flow-study -- --register`. The weekday verifier enrolls qualifying inputs and the native evaluator settles the final witnessed edition. Read per-fund counts with `npm run consensus:fund-flow-study -- --status`. Training, validation and sealed testing require 300, 100 and 100 qualified observations per ETF.

## Keep both count dates for the same opening

The fund percentage study needs the immediately preceding count. The registered net creation rule needs a count two full sessions back, supported by its earlier NAV and the private peer evidence received after the intervening close. ETFIQ can advance its daily file between two editions for one US opening.

The publisher preserves the originally issued count only if it is the exact registered date, its earlier issue has the same target and the newer issuer history confirms that amount, issuer and NAV date exactly. Both native aggregate and history receipts must replay. Each fund occupies one slot. The optional `etfFlowUpdate` contains only the newer permitted computed fields, clocks and peer evidence. The newer date drives the public fund card, the descriptive panel and the one-session study. The two-session rule keeps the earlier, unchanged source and receipt. The newer history is checked again against the reviewed issue and the preceding archive at publication.

A revised or missing historical day leaves the newer fund observation intact and the earlier input out. A transport failure preserves the most recent reading with its original date and failure note. Advancing the opening retires the pairing. A re-download cannot move either registration date or create a material edition on its own. There is no history reconstruction or extra provider request.

The December 13 public issue reproduced all five December 10 fund comparisons from the two original files per fund. Those counts predate registration. A synthetic file change across the December 14 opening window exercised opposite signed counts, a revised day, missing evidence, an unreadable original, a changed parent edition and a target change. No synthetic date is an enrollment.

## Initial November 9 qualification

Verified November 9, 2026 (US Eastern). Source: https://etfiq.com/data/flows/daily/latest.json; methodology: https://etfiq.com/methodology/flows; explicit licence: https://etfiq.com/license/ (updated November 9).

ETFIQ explicitly permits quotation, commercial republication, retained use and model use of its computed figures with attribution and a link. Its grant excludes issuer NAVs, net assets and shares outstanding and raw vendor prices/distributions. Public signals contain only the provider's computed net flows, round trips, computed flow percentages, observation dates and coverage counts. The underlying net-assets values are used transiently to validate percentages; they are never copied to signals, fixtures, public APIs or editions. Name ETFIQ with the original observation date; no endorsement is implied.

The actual November 6 file contains 2,154 rows: 1,944 valid one-day observations, 68 held for review and 142 whose counts span more than one session. Usable rows sum exactly to the reported $6,834,906,761 net flow. QQQ is +$2,785,439,956; IWM +$542,672,422; TLT −$204,757,455. SPY and DIA are absent from this particular file, which does not establish zero flow. These are dated counts and may be corrected by the source. A flow dated November 6 reflects the previous trading day's orders under the provider's count convention; the three named observations use November 5 NAVs.

## Operation

- Full collection includes the feed once. A bounded, scoped addition/refresh is `node --experimental-strip-types scripts/publish-consensus.ts --etf-flows-only`; add `--publish` after validation/review to append a genuine edition.
- Both full/scoped paths insert the same six identities before the established analyst/TWSE/private-credit tail. Only the new source changes during scoped collection; existing source timestamps/values and editorial reports remain intact.
- Existing lock, archive reconciliation, observation identity, immutable index, hashed snapshots and frozen voting engines apply. A retrieval-only change cannot create an edition. Reads never call ETFIQ.
- All horizons and directional scopes remain empty/null. Creation/redemption direction does not demonstrate price direction, investor identity, private-equity capital flows or predictive accuracy.
- Missing, held and multi-session rows stay unavailable. A genuine zero is available only when backed by eligible observations; no eligible daily fund leaves the aggregate unavailable.
- Hashes, cutoff clocks, licence metadata, schema, duplicates, dates, percentages, aggregate arithmetic and saved contracts fail closed. Only classified transport errors may retain older verified values, preserving dates and showing the outage notice. Staleness is seven days from the flow date, not from retrieval.
- The morning panel uses the selected snapshot only. Old editions without these signals render no new flow panel; current values never fill an old edition. Raw provider fields are not added to the Research Desk's separate saved-workspace API.

## Verification

Synthetic fixtures are labelled and cannot enter publication. Tests cover signed/zero/missing/held/multi-session observations, no-coverage withholding, positive-coverage zero, one fetch, full/scoped order, corrupt hashes/clocks/terms/schema/arithmetic, saved voting scope and real component historical/instrument isolation. A fresh independent review found the all-excluded false-zero edge; a failing regression reproduced it and the implementation now withholds it. No further required finding was reported. The final rendered and deployment receipt is maintained in HANDOFF.md.
