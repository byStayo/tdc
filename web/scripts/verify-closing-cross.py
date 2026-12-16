"""Rebuild the private listing-auction comparison offline from its original source files."""
import datetime as dt
import json
import math
from pathlib import Path
import runpy
from statistics import median

import numpy as np

P = runpy.run_path(str(Path(__file__).with_name("verify-fund-price-check.py")))
F, V, DATA, WEB, SRC, DAYS, read, check, sha = (P[k] for k in
    ("F", "V", "DATA", "WEB", "SRC", "DAYS", "read", "check", "sha"))
ROOT = DATA / "private-research/closing-cross-v1"
SKIP = dict(SPY="2025-09-05", QQQ="2026-08-20", DIA="2025-09-08", IWM="2026-08-20", TLT="2026-08-20")
SHORT = set("2022-11-25 2023-07-03 2023-11-24 2024-07-03 2024-11-29 2024-12-24 2025-07-03 2025-11-28 2025-12-24".split())


def executions(symbol, expected):
    cap, key = read(ROOT / f"{symbol}.json")
    check(key == expected["hash"] and sha(cap["raw"].encode()) == cap["sha256"] and
          expected["fund"] == symbol and expected["unavailable"] == [SKIP[symbol]], "Unexpected listing history")
    nasdaq = symbol in ("QQQ", "TLT")
    days = [str(day) for day in DAYS if not nasdaq or str(day) != SKIP[symbol]]
    result = {}
    for day, line in zip(days, cap["raw"].splitlines(), strict=True):
        row = json.loads(line)
        local = dt.datetime.fromisoformat(row["printed_at"]).astimezone(F["ny"])
        check(day == row["day"] == local.date().isoformat() and local.hour == (13 if day in SHORT else 16)
              and local.minute < 15 and row["symbol"] == symbol and
              row["venue"] == ("Nasdaq" if nasdaq else "NYSE Arca"), "Unexpected venue or time")
        if day == SKIP[symbol]:
            check(row["condition"] == "official_close", "Unexpected alternate price")
            continue
        check(row["condition"] == "closing_print" and row["size"] >= 100 and row["price"] > 0, "Bad execution")
        result[day] = (row["price"], row["size"])
    check(len(result) == 1212 and SKIP[symbol] not in result, "Unregistered missing executions")
    return result


def frame(bars, listing):
    rows, ids, omitted = [], [], []
    for i in range(21, len(DAYS)):
        window = [listing.get(str(d)) for d in DAYS[i-21:i]]
        if None in window:
            omitted.append(str(DAYS[i]))
            continue
        price, volume = window[-1]
        o, c = bars[i-1]
        pressure = max(-10, min(10, 10000*math.log(price/c)))
        size = max(-2, min(2, math.log(volume/median(v for _, v in window[:-1]))))
        rows.append([math.log(c/o), pressure, size, pressure*size])
        ids.append(i)
    check(len(omitted) == 21 and len(ids) == 1171, "Wrong auction sample")
    return np.array(rows), np.array(ids), omitted


def refit(x, y, test):
    mask = np.array([[1., 1.], [0., 1.], [0., 1.], [0., 1.]])
    w, intercept = np.zeros_like(mask), np.zeros(2)
    scale, center = np.std(x, axis=0), np.mean(x, axis=0)
    check((scale > 0).all() and len(y) >= 400, "Check closing features")
    a = (x-center)/scale
    def logistic(z):
        return 1/(1+np.exp(-np.clip(z, -30., 30.)))
    for _ in range(600):
        err = logistic(a @ w+intercept)-y[:, None]
        w -= .08*(a.T @ err + w*25)*mask/len(y)
        intercept -= .08*err.mean(axis=0)
    probs = logistic(((test-center)/scale) @ w+intercept)
    return np.column_stack([probs, np.full(len(test), y.mean())])


def forecast(x, bars, ids, panel):
    y = (bars[ids, 1] > bars[ids, 0]).astype(float)
    times = [DAYS[i] for i in ids]
    base = 480
    forecasts = []
    for block, fit in enumerate(panel["fits"]):
        year, quarter = 2024+block//4, 1+block%4
        stop = base + sum(1 for d in times if d.year == year and (d.month-1)//3+1 == quarter)
        check(fit == {"quarter": f"{year}Q{quarter}", "train": base, "through": str(times[base-1]),
                      "from": str(times[base]), "count": stop-base}, "Fold mismatch")
        forecasts.append(refit(x[:base], y[:base], x[base:stop]))
        base = stop
    actual = np.vstack(forecasts)
    expected = np.array([[c["control"], c["augmented"], c["rate"]] for c in panel["calls"]])
    check([str(d) for d in times[480:]] == [v["day"] for v in panel["calls"]]
          and actual.shape == (691, 3) and np.max(np.abs(actual-expected)) < 1e-11, "Wrong forecast or session")
    return actual


def score(bars, ids, proba, report, blocks):
    dates = np.array([DAYS[i].year for i in ids])
    up = (bars[ids, 1] > bars[ids, 0]).astype(float)
    ties = bars[ids, 1] == bars[ids, 0]
    loss = (proba-up[:, None])**2
    improvement = loss[:, 0]-loss[:, 1]
    hit = (proba >= .5) == up[:, None]
    bottom = np.sort(improvement[blocks].mean(axis=1))[99]
    check(abs(bottom-report["lower"]) < 1e-11, "Block bound differs")
    eligible = bottom > 0
    for key, row in zip([0, 2024, 2025, 2026], [report["overall"], *report["annual"]], strict=True):
        mask = dates == key if key else dates > 0
        check(row["n"] == mask.sum() and row["ups"] == up[mask].sum() == row["flat"]["hits"] and
              row["ties"] == ties[mask].sum() and row["flat"]["brier"] == .25 and
              abs(improvement[mask].mean()-row["improvement"]) < 1e-11, "Annual totals changed")
        eligible &= mask.sum() >= (100 if key else 600) and improvement[mask].mean() > 0
        for j, column in enumerate(["control", "augmented", "rate"]):
            check(row[column]["hits"] == hit[mask, j].sum() and
                  abs(row[column]["brier"]-loss[mask, j].mean()) < 1e-11, "Model score changed")
    eligible &= loss[:, 1].mean() < min(.25, loss[:, 2].mean()) and hit[:, 1].sum() > up.sum()
    check(report["passes"] == eligible, "Wrong historical threshold")
    return up, bool(eligible)


def verify():
    inputs, key = read(ROOT/"inputs.json")
    forecasts, pred = read(ROOT/"forecasts.json")
    report, report_key = read(ROOT/"results.json")
    source, stamp = read(P["HOME"]/"sources.json")
    check(inputs["protocol"] == sha((WEB/"docs/CLOSING_CROSS_STUDY.md").read_bytes())
          and inputs["omissionPlan"] == sha((WEB/"docs/CLOSING_CROSS_GAPS.md").read_bytes())
          and inputs["prices"] == stamp == P["CAPTURE"] and key == forecasts["intake"] and
          pred == report["predictions"] and
          report_key == "abad7f5d455955df22e46ad68b37ad067ae0772587ded214df40e9902c0d3e91", "Wrong study")
    control = DATA/"private-technical-momentum"
    index = V["get"](control/"prelaunch-technical-momentum-volatility-v1.json", SRC["CONTROL"])
    def draws():
        seed = 20261216
        for _ in range(10_000*35):
            seed = (1664525*seed+1013904223) % 2**32
            yield (seed*691)//2**32
    starts = np.fromiter(draws(), dtype=np.uint16).reshape(10_000, 35, 1)
    blocks = ((starts+np.arange(20, dtype=np.uint16)).reshape(10_000, -1)[:, :691]) % 691
    passed = []
    for k, symbol in enumerate(V["FUNDS"]):
        pin, panel, result = source["second"][k], forecasts["panels"][k], report["comparisons"][k]
        coverage = "sensitivity" if symbol in ("QQQ", "TLT") else "complete"
        check(symbol == pin["fund"] == panel["fund"] == result["fund"] and
              panel["coverage"] == result["coverage"] == coverage, "Wrong fund or coverage")
        daily = P["second"](symbol, pin, "raw")
        check(np.array_equal(daily, P["second"](symbol, pin, "splits")), "Wrong adjustment")
        other = np.array([(r["open"], r["close"]) for r in SRC["domestic"](control, index["cohorts"][k], symbol, DAYS)])
        x, ids, omitted = frame(daily, executions(symbol, inputs["sources"][k]))
        check(omitted == panel["omitted"] == result["omitted"], "Wrong omitted days")
        p = forecast(x, daily, ids, panel)
        targets = ids[480:]
        a, ok1 = score(daily, targets, p, result["marketHistory"], blocks)
        b, ok2 = score(other, targets, p, result["kibot"], blocks)
        check([str(DAYS[i]) for i in targets[a != b]] == result["different"] and
              result["canReview"] == (coverage == "complete" and ok1 and ok2), "Mismatched comparison")
        if result["canReview"]:
            passed.append(symbol)
    print(json.dumps(dict(predictions=3455, probabilities=10365, labelChecks=6910,
                          blockComparisons=100000, eligible=passed, report=report_key)))


if __name__ == "__main__":
    verify()
