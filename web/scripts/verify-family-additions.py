"""Reconstruct the historical 3+1 checks using native inputs and Python, without the two later cohorts."""

import heapq
import math
import runpy
from pathlib import Path
from statistics import fmean

STUDY = runpy.run_path(str(Path(__file__).with_name("verify-fifteen.py")))
WEB, DATA, KEYS, FUNDS, check, close, sha, get, js_hash, MODEL, BASE = (
    STUDY[k] for k in ("WEB", "DATA", "KEYS", "FUNDS", "check", "close", "sha", "get", "js_hash", "MODEL", "BASE"))
STORE = DATA / "private-research" / "family-additions-v1"
SEAL = "4777d9cdfe878e99f1e2bcd58334bbbced588748c706cbf2e38dd120449f2579"
STARTS = (65, 85, 105, 125, 145)
REFERENCES = ("three", "frequency", "coin")
CANDIDATES = (*KEYS[3:], "combined")
METHOD = "family-additions-2024-v1"


def validate(directory):
    plan = get(directory / "inputs.json")
    check(js_hash(plan) == SEAL and plan["method"] == METHOD and plan["channels"] == list(KEYS)
          and plan["steps"] == list(STARTS) and sha((WEB / "docs/FAMILY_ADDITIONS.md").read_bytes()) == plan["policy"],
          "Unexpected addition plan")
    for file in plan["code"]:
        check(sha((WEB / file["path"]).read_bytes()) == file["sha256"], "Study code differs")
    return plan


def data(plan):
    root = STUDY["ROOT"]
    panel = get(root / "inputs.json", STUDY["INPUTS"])
    interest = get(root / "interest.json", STUDY["INTEREST"])
    days, common = STUDY["rebuild"](panel, interest)
    check(len(common) == 275 and 3 * len(common) // 5 == 165, "Wrong split")
    training = common[:165]
    dates = [str(days[c[0]]) for c in training]
    check(plan["days"] == dates and js_hash(dates) == plan["pin"]["dates"], "Different training dates")
    prices = DATA / "private-technical-momentum"
    pinned = get(prices / "prelaunch-technical-momentum-volatility-v1.json", BASE["CONTROL"])
    check(pinned["before"] == STUDY["support"]["CUTOFF"], "Unexpected ETF launch date")
    records = {}
    for j, fund in enumerate(FUNDS):
        original = BASE["domestic"](prices, pinned["cohorts"][j], fund, days)
        sample = []
        for k, (i, shared, positions, pre, analysts, authors) in enumerate(training):
            previous, today = original[i - 1:i + 1]
            check(today["session"] == dates[k] and previous["session"] == panel["rows"][k]["previous"] and
                  previous["closeAt"] < panel["rows"][k]["at"] < today["openAt"] < today["closeAt"] < pinned["before"],
                  "Late or shifted price")
            sources = dict(shared, technicals=math.log(previous["close"] / previous["open"]),
                           institutions=positions[j][0], options=positions[j][1], premarket=pre[j],
                           analysts=analysts, social=authors[j])
            sample.append(([sources[f] for f in KEYS], int(today["close"] > today["open"])))
        records[fund] = sample
    return records


def fit(sample, extra):
    indexes = (0, 1, 2, *extra)
    forecasts, varying = [], []
    for start in STARTS:
        enabled = [c for c in indexes if len({x[c] for x, _ in sample[:start]}) > 1]
        varying.append(len(enabled) == len(indexes))
        # Removing a constant is equivalent to zeroing its inputs in both partitions.
        training = [([x[i] for i in enabled], y) for x, y in sample[:start]]
        model = MODEL["fit"](training, 10.)
        forecasts.extend(MODEL["probability"](model, [x[i] for i in enabled])
                         for x, _ in sample[start:start + 20])
    return forecasts, varying


def rebuild_predictions(samples, recorded):
    out = []
    for (fund, sample), saved in zip(samples.items(), recorded, strict=True):
        actual = [v for _, v in sample[65:]]
        check(saved["fund"] == fund and saved["actual"] == actual, "Target or receipt differs")
        controls = [fit(sample, ())[0], [fmean(v for _, v in sample[:n]) for n in STARTS for _ in range(20)],
                    [.5] * 100]
        for proposed, observed in zip(controls, saved["reference"], strict=True):
            for p, q in zip(proposed, observed, strict=True):
                close(p, q, "Control probability mismatch")
        models = {}
        for k, (candidate, cached) in enumerate(zip(CANDIDATES, saved["models"], strict=True), 3):
            values, variation = fit(sample, range(3, 15) if candidate == "combined" else (k,))
            check(candidate == cached["name"] and variation == cached["variation"], "Changed model inputs")
            for p, q in zip(values, cached["values"], strict=True):
                close(p, q, "Different forecast")
            models[candidate] = (values, all(variation))
        out.append((actual, controls, models))
        print(f"{fund} verified all 1,600 probabilities", flush=True)
    return out


def bootstrap_dates():
    seed = 20261214
    result = []
    for _ in range(100_000):
        blocks = []
        for _ in range(10):
            seed = (seed * 1664525 + 1013904223) % 2**32
            blocks.append(seed * 100 // 2**32)
        result.append(bytes(blocks))
    return result


def lower(deltas, schedules):
    check(len(deltas) == 100, "Do not treat overlapping funds as independent")
    loop = deltas + deltas[:9]
    sums = [sum(loop[i:i + 10]) for i in range(100)]
    count = 1 + int(100_000 * .05 / 234)
    ordered = heapq.nsmallest(count, (sum(map(sums.__getitem__, b)) for b in schedules))
    return ordered[-1] / 100


def group_score(group, check_view, schedules):
    check(len(group) * 100 == check_view["count"], "Wrong denominator")

    def metrics(saved, vectors):
        errors, right = [], []
        for (y, _, _), forecasts in zip(group, vectors, strict=True):
            errors.append([(v - truth)**2 for v, truth in zip(forecasts, y, strict=True)])
            right += [int(v > .5) == truth for v, truth in zip(forecasts, y, strict=True)]
        series = list(map(fmean, zip(*errors, strict=True)))
        check(sum(right) == saved["hits"], "Direction totals differ")
        close(fmean(series), saved["brier"], "Probability error differs")
        return series, right

    references = {}
    for j, (name, item) in enumerate(zip(REFERENCES, check_view["controls"], strict=True)):
        check(name == item["name"], "Incorrect control")
        references[name] = metrics(item, [control[j] for _, control, _ in group])
    for model, item in zip(CANDIDATES, check_view["models"], strict=True):
        variation = all(by_name[model][1] for _, _, by_name in group)
        check(item["name"] == model and item["variation"] is variation, "Changed feature")
        risk, hits = metrics(item, [by_name[model][0] for _, _, by_name in group])
        pairs = list(zip(references["three"][1], hits, strict=True))
        check(pairs.count((False, True)) == item["fixed"] and pairs.count((True, False)) == item["spoiled"],
              "Inconsistent changes to directions")
        clears = variation
        for (name, (base, _)), metric in zip(references.items(), item["gains"], strict=True):
            difference = [x - z for x, z in zip(base, risk, strict=True)]
            if name == "three":
                folds = [fmean(difference[i:i + 20]) for i in range(0, len(difference), 20)]
                for measured, saved in zip(folds, item["folds"], strict=True):
                    close(measured, saved, "Period gain differs")
                clears &= sum(d > 0 for d in folds) >= 4
            bound = lower(difference, schedules)
            check(name == metric["control"], "Different comparison")
            close(fmean(difference), metric["gain"], "Estimated gain differs")
            close(bound, metric["lower"], "Bootstrap result differs")
            clears &= fmean(difference) > .01 and bound > 0
        check(clears is item["clears"], "Wrong screen result")


def verify():
    plan = validate(STORE)
    details = get(STORE / "predictions.json")
    report = get(STORE / "comparison.json")
    check(details["method"] == report["method"] == METHOD and details["planHash"] == report["planHash"] == SEAL and
          report["scores"] == js_hash(details) and report["dates"] == 100 and report["draws"] == 100_000 and
          report["tests"] == 234, "Changed forecast ledger")
    days = plan["days"]
    check(report["windows"] == [{"trained": n, "through": days[n - 1], "first": days[n], "last": days[n + 19]}
                                 for n in STARTS], "Different fold boundaries")
    rows = rebuild_predictions(data(plan), details["predictions"])
    schedules = bootstrap_dates()
    for k, (name, view) in enumerate(zip(("all", *FUNDS), report["views"], strict=True)):
        check(name == view["scope"], "Different scope")
        group_score(rows if k == 0 else [rows[k - 1]], view, schedules)
    check(validate(STORE) == plan and report == get(STORE / "comparison.json") and
          details == get(STORE / "predictions.json"), "Files changed during verification")
    print("Verified 500 later fund outcomes, 350 regressions, 8,000 probabilities, 234 adjusted bounds and 78 screens.")


if __name__ == "__main__":
    verify()
