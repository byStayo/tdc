# Independent comparison with quarterly filings

Use the same frozen ETFIQ receipt and each of the ten ProShares fund share classes in the original five pairs. Compare the four complete fiscal quarters ending November 2025 and February, May and August 2026, the full overlap with the frozen SEC accessions inventory. Use the latest unambiguous public N-PORT for each class and quarter in that inventory. Keep original filings, listings, amounts and receipts private.

For each quarter sum [ETFIQ's computed daily flow](https://etfiq.com/methodology/flows) by the **order date** on the NAV record. For ProShares the same date must be the share-count date, and the displayed date must be the next exchange session. Include short sessions. Reject the entire leg for any missing, spanned, held, flagged, split or duplicate reading. Never fill a gap with zero. Compare with [SEC Form N-PORT, item B.6](https://www.sec.gov/files/formn-port.pdf), sales less redemptions across all three months, excluding reinvested distributions. Track any nonzero reinvestment separately. Require agreement to within half a dollar for each integer daily estimate for a rounding match. Compare positive, zero and negative signs separately. Compare long less inverse only when both legs are complete. Count failures and gaps across all 40 legs and 20 pairs, including those with no usable reading.

This is a historical measurement check only. A quarterly match cannot establish daily accuracy, an investor's motive, the original delivery time or predictive value. Do not select an alternative convention, reverse a sign or admit a family to production from this comparison.

### Reproduce the comparison

Run `npm run --silent consensus:pair-filings` offline on the publisher. The immutable issuer and flow bundle is described in [Opposing fund flows](OPPOSING_FUND_FLOWS.md). The first authorized collection uses `-- --capture` once. It uses the registered 497K identities, the frozen SEC submissions list and a separate public series lookup. Each of the 40 original index and XML pairs is checked against the latest matching accession and acceptance time. The reader verifies CIK, registration, series, share class, portfolio LEI, public status and period. Replays verify the original captures and reviewed fingerprint. Exit 2 indicates incomplete agreement or a new capture needing review. A source failure raises a separate error. The offline owner board replays verified filings under “Did flows into opposite funds help?”

### December 15 review

| September 2025 through August 2026 | Usable | Same direction | Within rounding |
| --- | ---: | ---: | ---: |
| Fund quarters | 39/40 | 37/39 | 12/39 |
| Long less inverse | 19/20 | 19/19 | 5/19 |

A separate calculation using Python decimals, a different exchange calendar implementation and the original filing XML reproduced the counts. The ten histories each had 251 expected order dates. The SDS observation spanning December 1 and 2, 2025 excluded its quarter. QID and TBT differed in sign for the quarter ending February 28, 2026. No filing had a nonzero reinvestment. Only 8 of 19 complete differences were within 1% of the filed absolute net difference. Keep the estimates separate from filed values.

The study still had 238 correct directions out of 500, compared with 244 without the flows. None of the five comparisons met the probability tests. This source review leaves every forecast, reservation and eligibility test intact.
