"""Independent arithmetic check of the Fed release, calendar and 660 test dates."""
import calendar
import csv
import io
import json
import re
import runpy
import xml.etree.ElementTree as ET
from decimal import Decimal
from pathlib import Path

import numpy as np

WEB = Path(__file__).resolve().parents[1]
ROOT = WEB / ".consensus"
DIR = ROOT / "private-research/econ-futures-v1"
risk = runpy.run_path(str(WEB / "scripts/verify-treasury-risk.py"))
lib, sha, private, js_hash, check = (risk[k] for k in ("lib", "sha", "private", "js_hash", "check"))
fit, close, funds = (risk[k] for k in ("fit", "close", "FUNDS"))
policy = "a1b48b3e7671105429311de711e6c4ae6f99556ae382ffc1fb994db1ad401c53"
matched = "7198ddb9c7b8016caa62f7bd6f87b1348d7e655ddf1ee4a0db635524fc98fda9"
pins = ["748f728d0d4733b0dfacfc3a75178ddc48b3f87183c1e2d4936b972b97c3ad05",
        "dd26d4a471a8250269249dac4a1679e97edce99682e4dc7f98fa37f2f6950d9e"]


def releases():
    check(sha((WEB / "docs/FED_EXPECTATIONS_RESEARCH.md").read_bytes()) == policy, "Different policy")
    raw, moments = json.loads(private(DIR / "originals.json"))
    for data, pin in zip((raw, moments), pins, strict=True):
        check(sha(data["text"].encode()) == data["sha256"] == pin, "Different source release")
    def dataset(file):
        return csv.DictReader(io.StringIO(file["text"]))
    month = {calendar.month_abbr[i].upper(): i for i in range(1, 13)}
    reported = {(r["date"], r["contract_preamble"]): r for r in dataset(moments)}
    check(len(reported) == 7238, "Missing moment")
    groups = {}
    for row in dataset(raw):
        day, ticker = row.pop("date"), row.pop("contract_preamble")
        vol = Decimal(row.pop("volume"))
        other = reported.pop((day, ticker))
        check(vol == Decimal(other["daily_volume"]) and vol >= 0, "Different volume")
        vector = {Decimal(k): Decimal(v) for k, v in row.items() if v != "NA"}
        mass = sum(vector.values())
        check(abs(mass-100) <= Decimal("1e-6") and min(vector.values()) >= 0, "Wrong mass")
        expected = sum(k * p for k, p in vector.items()) / mass + Decimal(".125")
        check(abs(expected-Decimal(other["mean"])) <= Decimal("1e-7"), "Mean differs")
        _, code = ticker.split("-")
        maturity = f"20{code[:2]}-{month[code[2:]]:02d}"
        groups.setdefault(day, {})[ticker] = (maturity, vol, expected)
    check(not reported, "Extra moments")
    return groups


def calendar_inputs(days):
    original, levels = [], {}
    for year in range(2022, 2027):
        v = json.loads(private(ROOT / "private-ads" / f"treasury-{year}.json"))
        original.append(sha(v["xml"].encode()))
        for record in ET.fromstring(v["xml"]).findall(".//{*}properties"):
            day = record.findtext("{*}NEW_DATE").split("T")[0]
            if day <= "2026-11-02":
                check(day not in levels, "Duplicate curve")
                levels[day] = Decimal(record.findtext("{*}BC_2YEAR")) * 100
    check(js_hash(original) == risk["SOURCE"] and len(levels) == 1208, "Different yield history")
    quotes, windows, keys = releases(), [], []
    for i in range(21, len(days)):
        a, b, target = map(str, (days[i-3], days[i-2], days[i]))
        if a not in levels or b not in levels:
            continue
        later = [(m[0], k) for k, m in quotes.get(a, {}).items() if m[0] > target[:7]]
        if not later:
            continue
        first, name = min(later)
        if sum(v[0] == first for v in later) != 1 or name not in quotes.get(b, {}):
            continue
        u, v = quotes[a][name], quotes[b][name]
        if min(u[1], v[1]) <= 0:
            continue
        windows.append((i, int(levels[b]-levels[a]), float(100*(u[2]-v[2]))))
        keys.append([target, name])
    check(len(keys) == 1085 and js_hash(keys) == matched, "Different contract selection")
    return windows


def replay(x, y, saved):
    result = {"frequency": [], "control": [], "extended": []}
    for first in range(425, 1085, 20):
        end = first-1
        result["frequency"].extend([y[:end].mean()]*20)
        for key, width in (("control", 4), ("extended", 5)):
            result[key].extend(fit(x[:end, :width], y[:end], x[first:first+20, :width]))
    result["actual"] = y[425:]
    for key in result:
        close(result[key], saved[key])
    return result


def verify_scores(rows):
    def starts():
        s = 20261215
        for _ in range(100000 * 66):
            s = (s * 1664525 + 1013904223) % (2**32)
            yield s * 660 // (2**32)
    starts = np.fromiter(starts(), dtype=np.int16).reshape(100000, 66)
    def compare(group, summary, scope):
        labels = np.asarray([row["actual"] for row in group])
        check(summary["scope"] == scope and labels.size == summary["targets"] and
              labels.sum() == summary["positive"], "Population changed")
        def losses(key, recorded):
            p = np.asarray([row[key] for row in group])
            check(((p > .5) == labels).sum() == recorded["correct"], "Different classifications")
            daily = np.mean((p-labels)**2, axis=0)
            close(np.mean(daily), recorded["brier"])
            return daily
        actual = losses("extended", summary)
        passed = True
        for name, item in zip(("control", "frequency"), summary["comparisons"], strict=True):
            check(item["name"] == name, "Wrong comparator")
            delta = losses(name, item) - actual
            blocks = sum(np.roll(delta, -offset) for offset in range(10))
            lower = np.sort(blocks[starts].sum(axis=1)/660)[415]
            close([delta.mean(), lower], [item["gain"], item["lower"]])
            passed &= lower > 0 and delta.mean() > 0
        check(summary["passed"] == bool(passed), "Changed screening result")
    for group, summary, scope in rows:
        compare(group, summary, scope)


def main():
    days = lib["support"]["trading_days"]("2022-01-03", "2026-11-02")
    windows = calendar_inputs(days)
    score = json.loads(private(DIR / "score.json"))
    dates = [str(days[i]) for i, _, _ in windows][425:]
    check(score["method"] == "prelaunch-fed-expectations-v1" and score["design"] == policy and
          score["source"] == risk["SOURCE"] and score["selectionHash"] == matched and
          score["originals"] == pins and score["controlHash"] == risk["PRICES"] and
          score["eligible"] == len(windows) and score["training"] == 424 and score["dates"] == 660 and
          score["days"] == dates and score["first"] == dates[0] and score["last"] == dates[-1] and
          len(score["results"]) == 6, "Study changed")
    folder = ROOT / "private-technical-momentum"
    raw = private(folder / "prelaunch-technical-momentum-volatility-v1.json", lib["CONTROL"])
    check(sha(re.sub(rb'("(?:[^"\\]|\\.)*")|\s+', rb'\1', raw)) == risk["PRICES"], "Different price control")
    index = json.loads(raw)
    check(index["before"] == "2026-11-03T06:28:30.460Z", "Unexpected history")
    groups = []
    for f, meta, g in zip(funds, index["cohorts"], score["groups"], strict=True):
        prices = lib["domestic"](folder, meta, f, days)
        check(js_hash(prices) == g["hash"] and f == g["fund"], "Different ETF history")
        x, y = risk["variables"](prices, windows)
        groups.append(replay(x, y["direction"], g["predictions"]))
    comparisons = [([g], score["results"][i], funds[i]) for i, g in enumerate(groups)]
    verify_scores(comparisons+[(groups, score["results"][-1], "all")])
    print(json.dumps(dict(dates=len(dates), targets=5*len(dates), probabilities=15*len(dates),
                          distributions=7238, bounds=12, passed=sum(s["passed"] for s in score["results"]))))


if __name__ == "__main__":
    main()
