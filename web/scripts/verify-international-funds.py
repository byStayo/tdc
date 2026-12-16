"""Independent, offline arithmetic replay of the fixed international comparison."""
import json
import math
import runpy
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

WEB = Path(__file__).resolve().parents[1]
support = runpy.run_path(str(WEB / "scripts/verify-ons-services-study.py"))
check, private, sha = (support[k] for k in ("check", "private", "sha"))
stamp, clock, ny = (support[k] for k in ("stamp", "local_clock", "NY"))
market_close, fit, js_hash = (support[k] for k in ("market_close", "fit", "js_hash"))
POLICY = "bac47344b59d79373eeaeb79002856db2f2857fa0e142f9a891019a0f45c6683"
CONTROL = "a84932843678688d749936b1952c41f215ca19c1cb8af751e194e54cdcfb4b65"
METHOD = "prelaunch-international-regular-v1"
FUNDS = ("SPY", "QQQ", "IWM", "DIA", "TLT")
REGIONS = {"VXUS": 12378, "VGK": 12155, "VPL": 12284, "VWO": 12375, "EWC": 3922}


def international(directory, witness, days):
    lookup = {}
    for (ticker, listing), pin in zip(REGIONS.items(), witness, strict=True):
        capture = json.loads(private(directory / (ticker + ".json")))
        text, headers = capture["text"], capture["headers"]
        expected = ("https://getmarkethistory.com/query/v1/bars/stocks/us/" + ticker +
                    "/1d?start=2022-01-03&end=2026-11-02&feed=consolidated&hours=regular&adjust=raw&tz=exchange&limit=1300&format=jsonl")
        check(pin["fund"] == ticker and capture["source"] == expected and capture["sha256"] == sha(text.encode()) and
              pin["digest"] == js_hash(capture) and pin["receivedAt"] == capture["receivedAt"] and
              headers["x-hours"] == "regular" and headers["x-feed"] == "consolidated" and headers["x-row-count"] == "1213" and
              headers["x-bars-paid-remaining"] == "0" and headers["x-bars-charged"] == "1300" and
              all(headers.get(k, "raw") == "raw" for k in ("x-adjustment", "x-adjust")), "Different international capture")
        values = []
        for line, day in zip(text.splitlines(), days, strict=True):
            bar = json.loads(line)
            check(bar["symbol"] == ticker and bar["symbol_id"] == listing and not bar["is_gap"] and
                  bar["trade_count"] > 0 and bar["volume"] > 0 and bar["gap_fill_method"] == 0 and
                  stamp(bar["timestamp"]) == stamp(clock(day, 0, 0, ny)) and
                  all(bar["high"] >= v >= bar["low"] > 0 for v in (bar["open"], bar["vwap"], bar["close"])),
                  "Unrecognized international bar or clock")
            # Emulate decimal rounding of the exact binary ratio used by the publisher.
            value = Decimal.from_float((bar["close"] / bar["open"] - 1) * 100)
            values.append(float(value.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)))
        lookup[ticker] = values
    return lookup


def domestic(directory, reference, fund, days):
    check(reference["instrument"] == fund, "Unregistered price reference")
    series = []
    for year in range(2022, 2027):
        dates = [d for d in days if d.year == year]
        prefix = f"{fund}-{year}-{dates[0]}-{dates[-1]}-"
        controls = []
        for name, basis in (("raw", "raw"), ("splitOnly", "splits")):
            block = json.loads(private(directory / (prefix + basis + ".json")))
            check(reference[name][year-2022] == block["sha256"] and block["priceDigest"] == js_hash(block["sessions"]),
                  "Private price control differs")
            controls.append(block["sessions"])
        check(controls[0] == controls[1], "Changed share basis")
        for bar, day in zip(controls[0], dates, strict=True):
            check(bar["session"] == str(day) and bar["openAt"] == clock(day, 9, 30, ny) and
                  bar["closeAt"] == clock(day, market_close(day), 0, ny) and min(bar["open"], bar["close"]) > 0,
                  "Price or calendar inconsistency")
            series.append(bar)
    return series


def score(days, lookup, prices, expected):
    data = []
    for j in range(1, len(days)):
        old, today = days[j-1:j+1]
        if market_close(old) != 16 or market_close(today) != 16:
            continue
        prior, target = prices[j-1:j+1]
        regional = [lookup[ticker][j-1] for ticker in ("VGK", "VPL", "VWO", "EWC")]
        net = (sum(v > 0 for v in regional) - sum(v < 0 for v in regional)) / 4
        data.append({"day": today, "up": int(target["close"] > target["open"]),
                     "features": [math.log(prior["close"]/prior["open"]), lookup["VXUS"][j-1], net]})
    a, b = len(data) * 3 // 5, len(data) * 4 // 5
    train, valid, test = data[:a], data[a:b], data[b:]
    check([len(data), len(train), len(valid), len(test)] == [expected[k] for k in ("samples", "train", "validation", "test")] and
          clock(train[-1]["day"], 16, 0, ny) == expected["trainEnds"] and clock(test[0]["day"], 8, 0, ny) == expected["testStarts"] and
          clock(test[-1]["day"], 16, 0, ny) == expected["testEnds"], "Different holdout calendar")

    def loss(predictions):
        return sum((r["up"] - p) ** 2 for r, p in zip(test, predictions, strict=True)) / len(test)

    rate = sum(r["up"] for r in train)/len(train)
    scores = {"baseRate": loss([rate] * len(test)), "coin": 0.25}
    for key, width in (("control", 1), ("international", 3)):
        scores[key] = loss(fit(width, train, valid, test)[1])
    scores["improvement"] = scores["control"] - scores["international"]
    check(all(abs(expected[k] - v) < 1e-10 for k, v in scores.items()), "Independent probability scores differ")
    passed = scores["international"] < min(scores["control"], scores["baseRate"], scores["coin"]) - 0.01
    check(passed == expected["researchPass"], "Research gate mismatch")
    return len(test), passed


def run():
    directory = WEB / ".consensus/private-market-history" / METHOD
    control = WEB / ".consensus/private-technical-momentum"
    report = json.loads(private(directory / "comparison.json"))
    baseline = json.loads(private(control / "prelaunch-technical-momentum-volatility-v1.json", CONTROL))
    check(sha((WEB / "docs/INTERNATIONAL_EQUITY_STUDY.md").read_bytes()) == POLICY == report["policyHash"] and
          report["boundary"] == baseline["before"] == support["CUTOFF"] and report["method"] == METHOD and
          report["from"] == "2022-01-03" and report["through"] == "2026-11-02", "Study registration differs")
    days = support["trading_days"](report["from"], report["through"])
    check(len(days) == 1213 == report["sessions"] and [item["fund"] for item in report["comparisons"]] == list(FUNDS),
          "Missing ETF or session")
    lookup = international(directory, report["originals"], days)
    checked, passed = 0, 0
    for i, ticker in enumerate(FUNDS):
        series = domestic(control, baseline["cohorts"][i], ticker, days)
        check(report["prices"][i] == {"fund":ticker, "hash":js_hash(series)}, "Price series differs")
        count, gate = score(days, lookup, series, report["comparisons"][i])
        checked += count
        passed += int(gate)
        print(ticker, "reproduced", count, "test labels", flush=True)
    print(f"Checked {checked} labels. {passed} cleared the historical research margin.")


if __name__ == "__main__":
    run()
