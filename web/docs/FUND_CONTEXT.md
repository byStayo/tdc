# What is the author describing?

## Private Stocktwits comparison · fixed before its first December 15 afternoon read

This diagnostic estimates an author's **own tag**, using the same [official symbol streams](https://github.com/stocktwits/stocktwits-mcp) under the [Stocktwits terms](https://stocktwits.com/about/legal/terms/) as the current private digest. It has no access to future returns. No anonymous vote, training record, archive entry or post database results from this test.

Reuse the complete fixed comparison from a single visit. Keep its 480-message and seven-day limits per fund, shared 100-request budget, 65-minute spacing, 210-second deadline, ten-person threshold and 24-hour expiry. Do not seek backfill for quiet funds. Remove copies, replies and conflicting fund assignments as before. Keep one latest eligible tagged original per author per ETF. A skipped text consumes its slot. Use no author feature, visible profile, label, other post or fitted parameter to estimate a tag. The same person can appear in two funds, so report each separately.

### Fixed alternative

The existing broad method can fall back to financial vocabulary or general emotion when the direct parsers abstain. Test one alternative that identifies what the words describe.

- Treat questions, conditional positions, reported opinions, derivatives, hedges, short interest and statements about other instruments as uncertain. Do not equate a profitable option, including a [covered call](https://www.optionseducation.org/strategies/all-strategies/covered-call-buy-write), with the underlying price.
- Prefer an unambiguous view about the named ETF. If a sentence mixes interest rates and a fund, require an explicit view attached to the ETF. For [TLT](https://www.ishares.com/us/products/239454/ishares-20-year-treasury-bond-etf), test the opposite direction only for a stand-alone forecast of a change in the long Treasury yield that specifically names 20 years, 30 years or the long end. The [Investor.gov explanation](https://www.investor.gov/sites/default/files/ib_interestraterisk.pdf) motivates a hypothesis about wording. It cannot establish the writer's intent. Never invert a fund distribution, the Fed policy rate or unspecified yields.
- For the remaining single-fund text, keep the current direct or tone reading, or use the finance-specific language assessment. General emotion alone is insufficient. Abstain on conflicts.
- Compare each method against self-tags on its own covered authors. For the shared set compare both methods and the most common tag on those exact authors. Suppress each comparison below ten distinct people. No pooling, selection of a winner, parameter tuning or automatic promotion. Report missing data. Neither a match nor an improvement constitutes independent validation.

Run `npm run --silent consensus:stocktwits-sample -- --context` once for an optional current comparison without replacing the morning receipt. Only the shared request timestamp changes. A normal complete digest includes the same aggregate comparison using its existing pages. Keep all words, identifiers and individual decisions in memory only.
