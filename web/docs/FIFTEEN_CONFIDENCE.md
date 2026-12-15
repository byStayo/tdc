# Does past forecast reliability improve the next estimate?

## A retrospective comparison with fixed dates

The [fund calendars](FIFTEEN_FUND_CALENDARS.md) and [two-feed replay](FUND_CALENDAR_PRICE_CHECK.md) already revealed higher squared probability errors than a constant half. That observation motivates this experiment. We have seen the results on these dates. Treat all estimates here as exploratory. Never use this replay as new evidence for a live family, a model promotion or a prospective holdout.

Freeze the earlier forecast manifest `ee056ffb09f87ab7f32149818fa1e353c42b9e7bdac05d673e4b3caf514a4d29` and original comparison `0d85f54346953e65bf743f381d2293857665ab1b3235dcad55d0fa1bbbebae56`. Require the independently verified second-feed report `d5cdd81d0bba19a8d9c7c1628ef33603558680094fc588d8bc937b400751a8a1`, the same 1,046 tests and the same labels. The underlying features include historical proxies. X measures participation only.

## Predict each day before observing its result

Use a different accumulator for every ETF and each of its 16 series, the original joint fit and the 15 individual fits. Each prediction uses only its own ETF’s earlier labels. Process in increasing time order. The first estimate is 0.5. Keep the accumulators across fold changes. Never include an in-sample fitted probability.

Let d be an earlier forecast minus 0.5 and y its observed binary result. Reduce the next departure from 0.5 by a factor

    a = clamp(sum(d * (y - 0.5)) / (0.25 + sum(d * d)), 0, 1)

This minimizes cumulative squared error plus a fixed penalty of 0.25 times the square of the factor. We can temper an unreliable prediction or return to even odds. We cannot reverse a signal or increase conviction. No alternative penalties or starting windows. Each accumulator uses only earlier actual test dates with an exchange close before the next forecast's 8 a.m. New York timestamp. Test both approaches on every date.

1. Apply the factor for the joint fit to its current estimate.
2. Independently temper each family's estimate. Average all fifteen resulting probabilities, including 0.5 for any fully discounted input.

After saving both estimates, update the accumulators with that session's result. Score every prediction, including neutral ones. For the directional summary show correct calls out of non-neutral estimates and report abstentions explicitly. Count a closing price equal to the open as a non-rise under the original event definition.

## Controls and diagnostics

For each fund compare both approaches to the original joint fit, equal probabilities, majority fraction, the original twelve, the macro model, the price-trend model, the expanding training frequency and constant 0.5 on the identical dates. The primary metric is [mean squared probability error](https://confluence.ecmwf.int/pages/viewpage.action?pageId=240849388). The gain is the control's error minus the adjusted error. Preserve the previous 50,000 paired circular block samples of length ten and rank `floor(50000 * 0.05 / 285)`. Require a gain above 0.01 with a positive lower bound over **all eight** controls to warrant further research. No pooling for inference.

For the original joint model and both alternatives separate the excess loss over 0.25 into the mean squared departure from 0.5 and minus twice the mean product of the forecast departure and the observed departure (y minus 0.5). Check the identity exactly up to floating-point rounding. Show each individual family's raw, corrected and constant errors separately. Record a separate end-of-history factor for diagnostics only. Preserve all source, expiry and reporting limits of the original study.
