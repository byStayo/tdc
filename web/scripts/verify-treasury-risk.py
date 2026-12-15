"""Independent, offline, five-fund reconstruction. No pre-open or live outcomes."""
import json
import math
import re
import runpy
import xml.etree.ElementTree as ET
from bisect import bisect_left
from decimal import Decimal
from pathlib import Path

import numpy as np

WEB = Path(__file__).resolve().parents[1]
ROOT = WEB / ".consensus"
lib = runpy.run_path(str(WEB / "scripts/verify-international-funds.py"))
private, sha, js_hash, check, FUNDS = (lib[k] for k in ("private", "sha", "js_hash", "check", "FUNDS"))
POLICY = "fc9a82b6feb2df96bf5950481912e1eef07baa2dd51b1a38f624214e9ace4c70"
PRICES = "23a67560fef0f4708a2a97c89591012278d380cebd41f62df7b99e92a15d044c"
SOURCE = "baec668c9a976a8dfb724dcdc04034a6112cf0d4f5fab9aeeb85f277cf403ad0"
CALENDAR = "929621673b7076bcb0adcee9bbb8b3f1e5543b4cdbd5d868362187bce43e683c"


def schedule(days):
    yields = []
    originals = []
    for year in range(2022, 2027):
        d = json.loads(private(ROOT / "private-ads" / f"treasury-{year}.json"))
        url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml"
               f"?data=daily_treasury_yield_curve&field_tdr_date_value={year}")
        check(d["source"] == url and d["retrievedAt"][:10] == "2026-11-19" and
              sha(d["xml"].encode()) == d["sha256"], "Wrong agency receipt")
        originals.append(d["sha256"])
        for record in ET.fromstring(d["xml"]).findall(".//{*}properties"):
            day = record.findtext("{*}NEW_DATE").split("T")[0]
            if day > "2026-11-02":
                continue
            levels = [Decimal(record.findtext(f"{{*}}BC_{m}YEAR")) * 100 for m in (2, 10, 30)]
            check(all(x == int(x) for x in levels), "Yield precision")
            yields.append([day] + list(map(int, levels)))
    yields.sort()
    check(js_hash(originals) == SOURCE and len(yields) == 1208 and
          js_hash(yields) == "a79c7d0ad71a5840f8ac5726a593be5c903939051ada6f8cf5422b9697f797b5", "Unexpected curve")
    calendar = [r[0] for r in yields]
    levels = np.array([r[1:] for r in yields], dtype=float)
    deltas = np.diff(levels, axis=0)
    windows = []
    for i, d in enumerate(days):
        j = bisect_left(calendar, str(d)) - 1
        if j < 80 or i < 21 or calendar[j] != str(days[i-1]):
            continue
        # j is a level index. Its change is at j-1 in the differenced array.
        ratio = np.mean(deltas[j-20:j]**2) / np.mean(deltas[j-80:j-20]**2)
        windows.append((i, deltas[j-1, 1], math.log(ratio)/2))
    check(len(windows) == 1121 and js_hash([str(days[i]) for i, _, _ in windows]) == CALENDAR, "Target order")
    return windows


def variables(bars, windows):
    prices = [(Decimal(str(r["open"])), Decimal(str(r["close"]))) for r in bars]
    returns = np.array([float((b-a) * 100/a) for a, b in prices])
    X, direct, large = [], [], []
    for i, ten, ratio in windows:
        past = returns[i-21:i-1]
        X.append((np.mean(past > 0), math.sqrt(np.mean(past**2)), ten, abs(ten), ratio))
        a, b = prices[i]
        direct.append(int(b > a))
        large.append(int(abs(b-a) * 100 >= a))
    return np.array(X), {"direction": np.array(direct), "magnitude": np.array(large)}


def fit(x, y, test):
    center, scale = x.mean(axis=0), x.std(axis=0)
    check(np.min(scale) > 0, "Missing feature variation")
    z = np.column_stack((np.ones(len(x)), (x-center)/scale))
    beta = np.zeros(z.shape[1])
    penalty = np.array([0] + [10]*(len(beta)-1))
    def sigmoid(v):
        return 1/(1+np.exp(-np.clip(v, -30, 30)))
    for _ in range(600):
        beta -= (.08/len(y)) * (z.T @ (sigmoid(z @ beta)-y) + penalty*beta)
    return sigmoid(beta[0] + (test-center)/scale @ beta[1:])


def close(actual, expected):
    left, right = np.asarray(actual), np.asarray(expected)
    check(left.shape == right.shape and np.allclose(left, right, rtol=0, atol=1e-11), "Calculation mismatch")


def replay(x, y, record):
    values = dict(frequency=[], control=[], extended=[])
    for p in range(401, 1121, 20):
        train = y[:p-1]
        values["frequency"].extend([train.mean()]*20)
        for name, width in (("control", 4), ("extended", 5)):
            values[name].extend(fit(x[:p-1, :width], train, x[p:p+20, :width]))
    check(set(record) == {*values, "actual"} and list(y[401:]) == record["actual"], "Labels differ")
    for key, pred in values.items():
        close(pred, record[key])
    return {**values, "actual": y[401:]}


def resamples():
    def starts():
        state = 20261215
        for _ in range(100_000*72):
            state = (1664525*state+1013904223) % 2**32
            yield (state*720)//2**32
    return np.fromiter(starts(), dtype=np.int16).reshape(100_000, 72)


def measure(group, result, scope, samples):
    labels = np.array([row["actual"] for row in group])
    def performance(name, saved):
        pred = np.array([row[name] for row in group])
        errors = ((pred-labels)**2).mean(axis=0)
        close(errors.mean(), saved["brier"])
        check(saved["correct"] == ((pred > .5) == labels).sum(), "Classifications differ")
        return errors
    check(result["scope"] == scope and result["positive"] == labels.sum() and
          result["targets"] == labels.size, "Unmatched population")
    enhanced = performance("extended", result)
    ok = True
    for k, item in zip(("control", "frequency"), result["comparisons"], strict=True):
        check(item["name"] == k, "Mismatched controls")
        paired = performance(k, item)-enhanced
        blocks = sum(np.roll(paired, -i) for i in range(10))
        lower = np.partition(blocks[samples].sum(axis=1)/720, 208)[208]
        close([paired.mean(), lower], [item["gain"], item["lower"]])
        ok = ok and paired.mean() > .01 and lower > 0
    check(result["passed"] == bool(ok), "Unexpected study decision")


def main():
    check(sha((WEB / "docs/TREASURY_RATE_RISK.md").read_bytes()) == POLICY, "Design changed")
    folder = ROOT / "private-technical-momentum"
    raw = private(folder / "prelaunch-technical-momentum-volatility-v1.json",
                  "a84932843678688d749936b1952c41f215ca19c1cb8af751e194e54cdcfb4b65")
    check(sha(re.sub(rb'("(?:[^"\\]|\\.)*")|\s+', rb'\1', raw)) == PRICES, "Price source changed")
    index = json.loads(raw)
    check(index["before"] == "2026-11-03T06:28:30.460Z", "Unexpected history")
    days = lib["support"]["trading_days"]("2022-01-03", "2026-11-02")
    windows = schedule(days)
    dates = [str(days[i]) for i, _, _ in windows][401:]
    result = json.loads(private(ROOT / "private-research/treasury-risk-v1/score.json"))
    check(result["method"] == "treasury-risk-v1" and result["source"] == SOURCE and
          result["controlHash"] == PRICES and result["design"] == POLICY and result["training"] == 400 and
          result["dates"] == len(dates) == 720 and result["days"] == dates and
          result["first"] == dates[0] and result["last"] == dates[-1] and result["funds"] == list(FUNDS),
          "Study record changed")
    assets = {}
    for f, ref in zip(FUNDS, index["cohorts"], strict=True):
        bars = lib["domestic"](folder, ref, f, days)
        assets[f] = (*variables(bars, windows), js_hash(bars))
    samples = resamples()
    for event, evidence in zip(("direction", "magnitude"), result["evaluation"], strict=True):
        check(evidence["event"] == event and len(evidence["results"]) == 6, "Wrong target")
        group = []
        for i, (f, forecast) in enumerate(zip(FUNDS, evidence["groups"], strict=True)):
            x, labels, prices = assets[f]
            check(forecast["fund"] == f and forecast["hash"] == prices, "Different ETF")
            group.append(replay(x, labels[event], forecast["predictions"]))
            measure([group[-1]], evidence["results"][i], f, samples)
        measure(group, evidence["results"][-1], "all", samples)
    print("Verified 7,200 targets, 21,600 probabilities, 24 paired bounds and 12 decisions.")


if __name__ == "__main__":
    main()
