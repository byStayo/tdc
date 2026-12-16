# Two missing execution records

The [original test](CLOSING_CROSS_STUDY.md) requires 1,213 rows in each response. It stops for QQQ and TLT. August 20, 2026 is absent from both deliveries. The [Nasdaq file](https://www.nasdaqtrader.com/files/crosses/CrossStats20260820.txt) shows both ETFs had a closing cross of at least 100 shares. It gives share counts with no trade price or execution clock. Neither a zero volume nor a synthetic price is justified.

The other three funds meet the complete-file requirement. Each has one non-execution price report to exclude, as specified before collection. They are SPY on September 5, 2025, DIA on September 8, 2025 and IWM on August 20, 2026.

## Secondary replay specified before scoring

Run the original comparison on the three eligible funds. Also run a sensitivity check **only** for these two incomplete files. Bind the exact ordered set of all five original receipt digests with combined hash `695acae8ac42caa86a03826dacefee88880e460783197c85ce2f9e0eacab9f72`. Require exactly one omission on August 20 for each Nasdaq fund, 1,212 otherwise valid executions and no variation in any other field. Keep the same full trading calendar and mark the missing observation unavailable. Never use a 20-observation window that jumps over the gap. Exclude the following 21 forecasts for the affected fund. August 20 itself remains an eligible forecast because it uses earlier sessions. The outcome still comes from the frozen regular series. No exclusions based on returns, and no new model, parameter, threshold, reserve or label.

Each fund then has 480 initial training rows and 691 test dates. A shared exclusion count does not imply identical dates across funds. Record the actual omitted target dates and report both partial series distinctly. Even if these two sensitivity checks meet numerical thresholds, neither can satisfy the original full-history test.
