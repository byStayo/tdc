# Replay each historical decision

Open the local [signal replay](../.consensus/private-research/fifteen-walk-v1/report.html) or follow **Replay 15 calls** from the private [progress board](../.consensus/private-research/study-progress.html#walk-forward). Both files belong on the publisher. Never copy the report or the originals into the website, Git or a ticket.

Select an ETF, then use the date list, arrow keys or timeline to compare the actual open-to-close outcome against each estimate. The majority, mean and joint model are different ways of combining the same inputs. **Results** counts rise and no-rise calls separately. **Families** shows the effect of leaving one input out, the percentage correct and the change in probability error against a 50% estimate. Select a cell to inspect the source and each required comparison.

This is a retrospective test, including dates used in previous research. It cannot authorize production, supply as-issued outcomes or use a live holdout. X author counts do not classify language. The two CFTC inputs share a report. The [frozen protocol](FIFTEEN_WALK_FORWARD.md) details the calculations and links to the source and attribution notes.

## Reproduce the owner report

Run from `web` with the publisher’s retained, owner-only originals. Nothing here uses a vendor key, subscribes to a service or writes a forecast to the public ledger.

1. For an initial reconstruction only, run `npm run consensus:walk-forward -- --forecast` and then `npm run consensus:walk-forward -- --score`. A full run fits 5,100 models. Existing records must match the decoded objects exactly. On the original publisher `npm run consensus:walk-forward` replays both phases without creating missing evidence. Skip expensive refits when only checking the display.
2. To reconstruct features and outcomes from the underlying files independently, use `OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1 uv run --no-project --python 3.11 --with numpy==2.3.5 python -B scripts/verify-fifteen-walk.py`. With those dependencies already installed use `python3 -B scripts/verify-fifteen-walk.py`. The verifier implements a masked matrix fit and a second date-block sampler. It checks all five funds, 34 projections per window, gains, bounds, calibration and pass decisions.
3. `npm run consensus:walk-report` renders one offline HTML file with no external dependencies. The generator requires both independently checked byte hashes. `npm run consensus:walk-report -- --check` only verifies. Missing, changed, unsafe or unrecognized originals require investigation. Never update the pins just to make an error disappear.
4. `npm run consensus:verify-walk-browser` checks every fund, date, direction and rounded probability, all 75 comparisons, date navigation and phone through desktop widths in Chrome. Requests outside the offline file fail the check.
5. `npm run consensus:evaluate-directions -- --board` refreshes the private study board. It links the report only when the current renderer reproduces the saved file. `npm run consensus:verify-input-browser -- --require-inputs` checks the separate current-day input grid. A current sample expires. `npm run consensus:audit -- --require-complete` remains the production acceptance check.

This comparison requires no daily collection, recurring job or additional public build. The [follow-up diagnostic](FIFTEEN_SIGNAL_LIFT.md) asks whether the majority followed a common historical tendency. The display reads the prior training frequency from the earlier saved predictions and computes both directions. With the same Python environment, run `python -B scripts/verify-fifteen-lift.py` to recompute those frequencies from original prices and check the comparison by the median of the 15 probability estimates.
