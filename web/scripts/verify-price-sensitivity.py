"""Independently reconstruct the alternative labels, technicals, fits, paired bounds and totals."""
from csv import DictReader
from decimal import Decimal
from io import StringIO
import math
from pathlib import Path
import runpy
from statistics import fmean

ADD = runpy.run_path(str(Path(__file__).with_name("verify-family-additions.py")))
STUDY, STORE, DATA, get, check, FUNDS, STARTS, BASE, CANDIDATES = (
    ADD[k] for k in ("STUDY", "STORE", "DATA", "get", "check", "FUNDS", "STARTS", "BASE", "CANDIDATES"))
FINAL = DATA / "private-research/price-sensitivity-v1/comparison.json"
SEAL = "0b84f39c084ba91401590ecc30e3ee6285fa43b3b9cf061d6887da5ba9172457"
COMPARISON = "21d4b7bf7b8014ec19514067f1541084d0cd4e3c846535d15c9997c5b303cf37"


def new_rows(ticker, pin, dates):
    path = DATA / "private-trading-commodity/daily-2026-12-14" / (ticker + ".csv")
    records = DictReader(StringIO(STUDY["private"](path, pin).decode("utf-8-sig")))
    accepted = {}
    for row in records:
        date = row["date"]
        if date in dates:
            o, h, l, c = [Decimal(row[k]) for k in ("open", "high", "low", "close")]
            check(date not in accepted and 0 < l <= min(o, c) <= max(o, c) <= h and int(row["volume"]) > 0,
                  "Incomplete or duplicate training endpoint")
            accepted[date] = o, c
        if date >= max(dates):
            break
    check(sorted(dates) == list(accepted) and len(accepted) == 197, "Missing price on a required date")
    return accepted


def count_inputs(native, sample, days, positions, prices, report):
    revised, changes = [], []
    at_open, at_close = [], []
    technical_changes = 0
    for i, ((values, outcome), (day, earlier)) in enumerate(zip(sample, positions, strict=True)):
        before, today = native[days.index(day)-1:days.index(day)+1]
        check(before["session"] == earlier and today["session"] == day and earlier < day, "Wrong prior session")
        o, c = prices[day]
        oo, cc = prices[earlier]
        x = values.copy()
        x[3] = math.log(float(cc) / float(oo))
        technical_changes += x[3] != values[3]
        revised.append((x, int(c > o)))
        changes.append(outcome != revised[-1][1])
        at_open.append(abs(o / Decimal(str(today["open"])) - 1))
        at_close.append(abs(c / Decimal(str(today["close"])) - 1))
    counts = {"dates": 165, "exactOpen": at_open.count(0), "exactClose": at_close.count(0),
              "withinOpen": sum(d <= Decimal("0.0003") for d in at_open),
              "withinClose": sum(d <= Decimal("0.0015") for d in at_close),
              "changes": sum(changes), "laterChanges": sum(changes[65:]), "technicalChanges": technical_changes}
    check(all(counts[k] == report[k] for k in counts), "Historical target differences did not reproduce")
    return revised


def replay(sample, previous, recorded):
    def changes(a, b):
        return sum((x > .5) != (y > .5) for x, y in zip(a, b, strict=True))
    forecast = ADD["fit"]
    actual = [v for _, v in sample[65:]]
    controls = [forecast(sample, ())[0], [fmean(y for _, y in sample[:k]) for k in STARTS for _ in range(20)],
                [.5] * 100]
    check([changes(a, b) for a, b in zip(previous["reference"], controls, strict=True)] == recorded["controls"],
          "Different revisions to control directions")
    models = {}
    for col, name in enumerate(CANDIDATES, 3):
        prior, seen = previous["models"][col-3], recorded["models"][col-3]
        values, flags = forecast(sample, range(3, 15) if name == "combined" else [col])
        check(name == seen["name"] == prior["name"] and changes(prior["values"], values) == seen["changes"],
              "Different revisions to forecast directions")
        models[name] = values, all(flags)
    return actual, controls, models


def verify():
    import json
    plan = ADD["validate"](STORE)
    method = Path(__file__).with_name("price-sensitivity.json").read_bytes()
    check(ADD["sha"](method) == SEAL and json.loads(method)["dates"] == plan["pin"]["dates"], "Changed plan")
    spec = json.loads(method)
    result = get(FINAL, COMPARISON)
    check(result["seal"] == SEAL and result["planHash"] == ADD["SEAL"] and result["sample"] == "training-only",
          "Unexpected study scope")
    observations = get(STUDY["ROOT"] / "inputs.json", STUDY["INPUTS"])["rows"][:165]
    positions = [(r["day"], r["previous"]) for r in observations]
    dates = {date for pair in positions for date in pair}
    check([r[0] for r in positions] == plan["days"] and min(dates) == "2024-01-03" and max(dates) == "2024-12-10",
          "Different training period")
    days = STUDY["support"]["trading_days"]("2022-01-03", "2026-11-02")
    folder = DATA / "private-technical-momentum"
    original = get(folder / "prelaunch-technical-momentum-volatility-v1.json", BASE["CONTROL"])
    predictions = get(STORE / "predictions.json",
                      "f23748b16b829d891c51cc0cd29846824fb52cca15e0742ff980b785480930b1")["predictions"]
    reference = get(STORE / "comparison.json", "a084c5f1de590731f321b0f414f8e8ae018983fc66a8664e60ddd0db353bcc4d")
    check(all(reference[k] == v for k, v in result["original"]["summary"].items()), "Original metrics changed")
    inputs = ADD["data"](plan)
    groups = []
    for j, fund in enumerate(FUNDS):
        counts, revisions = result["sources"][j], result["predictions"][j]
        check(counts["fund"] == fund == revisions["fund"] == predictions[j]["fund"], "Wrong ETF")
        native = BASE["domestic"](folder, original["cohorts"][j], fund, days)
        fresh = new_rows(fund, spec["daily"][fund], dates)
        values = count_inputs(native, inputs[fund], list(map(str, days)), positions, fresh, counts)
        groups.append(replay(values, predictions[j], revisions))
        print(fund, "verified 165 dates, 70 fits and all direction changes", flush=True)
    comparison = result["alternate"]["summary"]
    check(all(comparison[k] == reference[k] for k in ("dates", "windows", "draws", "tests")), "Different folds")
    schedules = ADD["bootstrap_dates"]()
    for n, (scope, metrics) in enumerate(zip(("all", *FUNDS), comparison["views"], strict=True)):
        check(metrics["scope"] == scope, "Incorrect scope")
        ADD["group_score"](groups if n == 0 else [groups[n-1]], metrics, schedules)
        print(scope, "verified controls, 13 models and all 39 paired bounds", flush=True)
    check(result == get(FINAL, COMPARISON), "Study changed")
    print("Verified five training panels, 500 later results, 78 screens and 234 adjusted bounds.")


if __name__ == "__main__":
    verify()
