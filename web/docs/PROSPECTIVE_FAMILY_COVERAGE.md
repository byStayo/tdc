# Prospective coverage by family

## Delivery and voting on each ETF

Use `npm run --silent consensus:inputs` on the publisher or see [ETF inputs](../.consensus/private-research/study-progress.html#input-delivery) after regenerating the private study board. Open any ETF to see the status of each of its 15 inputs. The five ETFs occupy 75 cells. The broad market stays separate. Each row under a fund is one family regardless of the number of providers.

- A **vote** is an as-issued daily family score, including a neutral score. A **comparison** is a measured change from the archived edition with no vote. Context without a measured comparison leaves the cell pending.
- A **private language check** requires the validated Stocktwits sample across all five feeds, plus at least ten distinct contributors with interpretable financial language for that particular ETF. A discussion count alone does not qualify. The fixed sample spans up to 480 messages per fund or seven days. The matched streams can cover different lengths of time. This check does not measure X or Instagram.
- Both the ordinary weekday collection and the private sample command bind the sample, source cutoff and actual verification time. An earlier observation from a visit that completed after cutoff stays out. A legacy sample without a verified completion time cannot establish timely delivery. The current receipt expires 24 hours after its observation cutoff. Do not retain earlier private readings or substitute a later sample.
- `npm run --silent consensus:inputs -- --require-inputs` returns 2 unless all 75 inputs were delivered by the cutoff of the current New York day’s pre-open edition and the private comparison remains current. The owner board preserves only the review status in this panel. No words, sentiment totals, contributor counts or identifiers enter the grid. Regenerate the board for another review.
- `npm run consensus:audit -- --require-complete` remains the separate product acceptance test. A complete data check cannot make the price labels, private interpretation test, 300/100/100 forward comparisons, model or any new vote pass. Never add social readings to a public archive.

### What supplied a particular reading?

Open the [private input grid](../.consensus/private-research/study-progress.html#input-delivery), a fund and the family. The first part shows the actual published calculation. Each source lists its observation, release when supplied, and retrieval. A chart fallback is marked. Matched OPRA entries use the recorded pair time. An ETFIQ update uses the later delivery only if the published calculation used it. Composite readings can cite sources in more than one family.

The study below a reading has its own provider, source date, method and next step. For example, an earlier, fixed flow date can be required even if a more recent reading appeared in the issue. The social line reports timing and threshold eligibility only. It retains no text, direction, identities or counts from individual posts.

Refresh with `npm run --silent consensus:evaluate-directions -- --board` and check `npm run --silent consensus:verify-input-browser`. The owner view works offline without scripts.

## Which missing readings affect more than one comparison?

The existing weekday collector counts source requirements on the private draft. Expand **Proposed readings** on the owner board. For the published issue, expand [Opening checks](../.consensus/private-research/study-progress.html#opening-sources). Each excluded comparison appears once, grouped by provider, family and reason. The same missing reading may hold back its own ETF and four separate market comparisons. If two ETFs are missing from one market reading, those four comparisons still count only once.

The machine-readable draft is at `studyBoard.pendingRules.breakdown` in the private preparation summary. The issued copy is at `rules.breakdown` in `.consensus/private-research/study-readiness.json`. Read `lines[].inputs` for the individual IDs. The draft counts checks after registration with verified originals. A draft cannot enroll a study. The issued calculation counts entries witnessed, settling or admitted. Inspect the relevant dated inputs before publication. Never backfill a missed opening. A missing reading can reflect an empty result, missing evidence or a delayed service. Overlapping rating ranges have their own status.

On December 15 the collector’s earlier source checks and the public morning receipt yielded 54 entries out of 101. Fourteen missing readings affected 26 tests. Two missing ETF news readings accounted for six of those, including the four common market comparisons. Eighteen other observations predated registration and three analyst comparisons had no direction. This count is independent of input coverage, market votes and settled samples.

## December 13 daily qualification

Use the [public roadmap](https://thedailyconsensus.com/roadmap) for what readers received. On the publisher, `npm run consensus:evaluate-directions -- --board` regenerates `.consensus/private-research/study-progress.html#qualification`. The board shows the source check, the first eligible release, any missing morning witness, enrollment, first settlement and test stages. A draft can change those source counts before it earns any study credit.

The publishing host registered the 30 policies on December 13 at 14:46:52 UTC. At enrollment all 101 comparisons were awaiting a fresh event. Each needs its own later source event, a public issue witnessed before the open and a qualifying settlement. Previous issue replays contribute no enrollment dates.

The first all-source replay for the December 14 opening used the December 13 00:19 Eastern edition and retained originals. It reproduced 27 of the 101 new comparisons from the existing issue. The first offline candidate matched 88. A separate original statements check at IWM companies increased that to 89. The second replay independently verified all 89, with 62 gains and zero lost matches. Its 68 proposed readings divide into 11 each for the market and the four equity ETFs and 13 for TLT. Each market reading has four distinct equity comparisons. This explains why a single missing Taiwan return accounts for eight gaps. Neither an offline result nor the presence of a proposed input changes an issued vote.

| Family | Daily market evidence | Fund tests and boundaries |
| --- | --- | --- |
| Liquidity | Existing vote | TLT tests accepted reverse repo dollars per counterparty, excluding exercises. |
| Rates | Existing vote | Retain original scope and cadence, including TLT. |
| Currency | Existing vote | TLT tests the median change in the currency effect across seven ECB fixes. |
| Price and mathematics | Four regular session directions | Compare each ETF with its previous full regular session. |
| Before the bell | Four premarket directions | Require every minute accounted for from 04:00 through 09:29. Keep actual first and last trades. |
| Institutional positioning | CFTC equity changes on the first opening of the week, then Taiwan futures trade breadth | Match contracts by index. For IWM label broad equities explicitly. TLT uses US bond futures, then proprietary dealer activity in a Taiwanese fund on the same long Treasury index. |
| International | Completed TAIEX total return on the forecast date | Apply the same time constraint to equities. TLT uses two prior days of German government yields. |
| Capital flows | Net creation breadth on the second previous session | Match each ETFIQ peer history, count day and preceding NAV. |
| Options | Put turnover relative to outstanding contracts | Compute one direction per ETF from verified SentiSense profiles. |
| News | Number of positive versus negative ETF readings | Five trading days, equal weight by publication and a minimum of three sites. |
| Analyst revisions | Five issuers’ mean target changes | The equity tests need separated peer intervals from the opening date. TLT tests an inverse response to growth-company revisions. No analyst is represented as forecasting TLT. |
| Binary catalysts | Change in the quarter-point cut versus hike spread | Use the same Fed meeting and complete dates for both sides and hold. |
| Retail | New Treasury savings purchases versus the previous five bank days | Equity and Treasury directions were fixed separately. Exclude accrued interest and redemptions. |
| Earnings | Breadth of year-over-year earnings changes in original filings | Use the listed-company comparison for SPY, QQQ and DIA, the original statement test for IWM holdings, and a separate inverse corporate-profit test for TLT. |
| Social | Current sample with its own expiry | Remains outside the vote. Check privacy, delivery, distinct contributors and independently reviewed interpretation before designing a prospective comparison. |

The [protocol](../lib/consensus/daily-rule-protocol.ts) defines 30 signed rules across 13 families. Eleven of those families need a market vote. Two already contribute to the market but lack TLT coverage. The earlier private studies remain separate and cannot be promoted. The [operating instructions](CONSENSUS_OPERATIONS.md#qualifying-a-new-daily-vote) describe how to reproduce and review this work.

The 89 source matches break down as ten market readings times four ETFs, nine each for SPY, QQQ, IWM and DIA, and 13 for TLT. The remaining gaps are eight same-day Taiwan checks and four same-morning analyst comparisons. Their requirements are date-specific. Repeating a past reading cannot meet them.

## December 13 option turnover

At 02:22:12 Eastern the publisher registered the [four-fund policy](../lib/consensus/option-pressure-policy.ts). Its first complete [historical input window](CONSENSUS_OPERATIONS.md#etf-option-turnover-and-relative-pricing) was verified at 02:22:18. Read the enrollment status with `npm run consensus:option-pressure-study -- --status`. QQQ, IWM, DIA and TLT each test whether greater call trading relative to the existing balance of open contracts adds information beyond the relative put premium. Both features use each ETF's own history. SPY retains its original term-structure test. There are now 13 policies and 30 ETF comparisons across 11 distinct families without daily market votes.

Each ETF needs a genuine target-morning witness of the final pre-open edition. The saved five-fund profile and compact receipt must agree before the issue cutoff, and the new window must postdate registration. The first eligible native outcome after issue can enter training. Holdouts stay reserved. Per ETF the protocol freezes 300 training observations, 100 validation observations and 100 subsequent test observations. The one-time test requires a positive candidate coefficient, improvement above 0.01 against all three controls, positive lower confidence bounds and the preregistered multiplicity correction. A passing comparison goes to review.

## December 12 forward inventory

The publisher registered a [second events comparison](../lib/consensus/inflation-odds-study-policy.ts) at 11:35:17 p.m. Eastern. The original Treasury auction comparison remains limited to TLT. The new SPY hypothesis tests whether lower implied odds of accelerating core inflation help explain the next session after controlling for the previous BLS reading. Only fresh, post-registration observations can enter. The first live replay exercised the importer and supplied no training label.

There are now 12 policies across 11 of the 12 families without a daily market vote and 26 fund-level cohorts. Social still needs independent annotations and a permitted forward sample. The [Stocktwits diagnostics](BLUESKY_SAMPLE.md#stocktwits-private-coverage) isolate self-applied sentiment tags from the blind review. Neither discussion volume nor an author tag changes the model.

## November 24 snapshot

At 1:43 p.m. New York on November 24, liquidity, rates and FX voted on the daily market. Institutional positioning and capital flows also voted weekly and monthly. Eleven of the twelve other daily families have registered studies connecting a pre-open ETF observation with its first verified outcome. On the publishing host, five November 24 decisions are awaiting settlement, four equity premarket and one SPY options. The two new registrations are TLT Treasury auctions and QQQ issuer earnings. Social still requires an independently labelled sample. [As-issued edition](https://thedailyconsensus.com/consensus/2026-11-24T18-43-39-817Z.json) · [All families by horizon](https://thedailyconsensus.com/research/connections.html#family-status)

The source counts below are the edition’s current MARKET observations. The study column describes the fund-level experiment. After-open expiry removed the MARKET premarket observation. Four funds still had genuine morning captures for that day.

| Daily family | Current / expected sources | Which inputs can reach an independently settled prospective outcome? |
| --- | ---: | --- |
| Social | 0 / 2 | X search returned HTTP 402. Instagram lacks professional caption access. The Bluesky private benchmark can verify a specific contributor’s consent and withdraw an expired record. It has zero genuine approvals. [Social intake](BLUESKY_SAMPLE.md#optional-bluesky-consent-by-direct-reply) |
| Retail | 4 / 5 | The NY Fed household stock-expectations release has a future monthly-input study for SPY, QQQ, IWM and DIA. No release was enrolled on November 24. ETFIQ monthly retail order share measures participation and provides no buy/sell direction. |
| Institutional positioning | 17 / 18 | The new TLT study compares weekly dealer inventory changes in two Treasury maturity groups. It requires two original reports and a stable reporting panel. CFTC positioning supplies longer-horizon context and votes under the existing policy. |
| Options and volatility | 2 / 4 | SPY’s short/long volatility band against VIX rank had a witnessed November 24 target. The other funds have no equivalent registered comparison. |
| Price and mathematics | 1 / 1 | The registered five-session versus one-session comparison covers the four equity funds. The latest verified close for this pair was November 20, older than the November 23 prior session needed on November 24. SEC MIDAS provides four unsigned market-activity ratios per ETF. The 64 sessions in its third-quarter file share a later release and cannot become 64 pre-open observations for those same dates. |
| Before the bell | 0 / 1 | Four equity funds enrolled their November 24 pre-open decisions using the prior full session’s premarket return and regular-session close location. Three witnessed editions per fund target the same day. Only the final eligible edition can settle. TLT lacked the required pair. |
| Binary catalysts | 8 / 9 | The TLT study now compares the high-minus-median accepted yield with three previous comparable Treasury auctions. The November 24 five-year result was 6.9 basis points against 5.5 previously. The first possible target requires a pre-open November 25 observation. [Source and test](TREASURY_AUCTION_DISPERSION.md) |
| Analyst revisions | 1 / 2 | The SPY comparison uses consecutive witnessed Quantisnow vintages to measure new upgrades versus downgrades against the previous balance. The November 24 registration had zero eligible targets. |
| News | 3 / 11 | TLT has a payroll-revisions comparison against the original headline. It can enroll on the first eligible session after a qualifying BLS release. Other headline feeds supply context. |
| Earnings | 6 / 8 | The registered QQQ comparison uses original AMD and NVIDIA guidance retained before the earnings release and confirmed by a separate statutory filing. Neither company had an eligible new observation at the cutoff. [Source and test](research/EARNINGS_PROSPECTIVE.md) |
| International | 13 / 14 | A separate QQQ comparison can enroll the prior U.S. session’s Taiwan semiconductor return relative to the TAIEX against the broad TAIEX return. Both dated official originals must arrive before the original forecast cutoff, and the Taiwan session must start after host registration. The ONS and Bank of Canada studies used separate historical held-out data. [Taiwan sources and registration](TAIWAN_INDICES.md#qqq-semiconductor-comparison) |
| Capital flows | 11 / 13 | ETFIQ has a five-fund comparison against peer inflow/outflow breadth. Eligibility requires the immediately preceding count date and matching prior NAV, strictly checked against the individual fund history. No eligible November 24 target was enrolled. The quarterly SEC fund-flow totals describe a different period. |

The five November 24 morning study decisions were four premarket fund/session pairs and one SPY options pair. Editions published again before the open cover the same physical target. Those targets were still open at the time of this audit. The twelve-family study inventory comes from the ordinary verification and transaction code. [Pre-open verification](../scripts/verify-live-consensus.ts) · [First-settlement intake](../lib/consensus/secondary-studies.ts)

## Treasury dealer study

From `web`, run `npm run consensus:dealer-study -- --register` once before a future source receipt. The registration is idempotent. `npm run consensus:dealer-study -- --status` reads private registration and enrollment counts. The ordinary full source preparation records the first observed weekly originals. The normal pre-open verifier enrolls the TLT decision, and the production evaluator sends its first supported settlement through the shared private study mechanism.

Candidate and control are the reported weekly changes for nominal Treasury coupons maturing in over 21 years and over 11 through 21 years, respectively. The registered hypothesis expects a negative relation between dealer long-duration inventory growth and the next eligible TLT session. Each change must equal the difference between two separately retained weekly balances. The issuer’s additions and removals list must verify an unchanged reporting panel. The data and roster come from the Federal Reserve Bank of New York. The Daily Consensus calculates the signed predictor and performs the research. [Primary Dealer Statistics](https://www.newyorkfed.org/markets/counterparties/primary-dealers-statistics) · [Dated roster changes](https://www.newyorkfed.org/markets/primarydealers) · [Source terms](https://www.newyorkfed.org/privacy/termsofuse)

The first receipt must follow registration and fall eight to fourteen calendar days after the reporting date. The target is the first full exchange session whose 7:48 a.m. New York cutoff follows actual receipt, within fifteen days of the reporting date. The roster and weekly sources must have arrived by the earlier of that cutoff and the issued forecast cutoff. Late corroboration cannot move that target. The first saved release for a week also binds suppressed fields or later corrections. An independent native core settlement, a final public pre-open witness and the original sealed pair are required before the private outcome can be admitted.

On the November 11 report, all four official fields agreed with the separately delivered NY Fed series. The two differences reproduced against the November 4 balances in those series. The ordinary collector first retained the November 11 original at 05:35:14 UTC on November 24. Its private directory had no separately retained, earlier November 4 release. This example opens zero prospective labels. The earlier historical cohort remains at 15 of its required 120 reporting weeks.

The forward study needs 300 training, 100 validation and 100 held-out reporting weeks. Even uninterrupted weekly releases require about a decade before a full comparison. Real source exclusions and the currently reviewed exchange calendar through December 2028 lengthen that timetable. Daily publication, the other families and the core model gates operate during collection. [Frozen comparison](../lib/consensus/dealer-study-policy.ts) · [Reviewed calendar](US_EQUITY_CALENDAR_REVIEW.md)
