"""Independent reconstruction of the venue-only feature, predictions, errors and date blocks."""
import heapq
import json
import math
import runpy
from datetime import datetime, timezone, timedelta
from pathlib import Path
from statistics import fmean
from zoneinfo import ZoneInfo

if not __debug__:
    raise RuntimeError("Use Python with assertions enabled")

A = runpy.run_path(str(Path(__file__).with_name("verify-family-additions.py")))
get, data, sha, js_hash, close = [A[k] for k in ("get", "DATA", "sha", "js_hash", "close")]
ny = ZoneInfo("America/New_York")
ids = dict(SPY=8022, QQQ=6999, IWM=4639, DIA=2281, TLT=8421)


def read_hours(fund, folder, dates):
    doc = get(data / f"private-market-history/iex-session-v1/{folder}/{fund}.json")
    h = doc["headers"]
    assert doc["status"] == 200 and h["x-hours"] == "regular" and h["x-feed"] == "iex"
    assert h["x-bars-paid-remaining"] == "0" and h["x-session"] == "exchange America/New_York 00:00"
    assert doc["sha256"] == sha(doc["text"].encode()) and "x-next-cursor" not in h
    bars = [json.loads(line) for line in doc["text"].splitlines()]
    assert len(bars) == int(h["x-row-count"]) and len(bars) == len(set(b["timestamp"] for b in bars))
    assert int(h["x-bars-charged"]) == 100 * math.ceil(len(bars)/100)
    by_time = {}
    for bar in bars:
        t = datetime.fromisoformat(bar["timestamp"].replace("Z", "+00:00")).astimezone(ny)
        assert bar["symbol"] == fund and bar["symbol_id"] == ids[fund]
        assert t.minute == t.second == t.microsecond == 0 and 9 <= t.hour < 16
        assert bar["is_gap"] is False and bar["gap_fill_method"] == 0
        assert bar["volume"] >= bar["trade_count"] > 0
        assert all(0 < bar["low"] <= bar[k] <= bar["high"] for k in ("open", "close", "vwap"))
        by_time[t] = bar
    result, missing = [], []
    for day in dates:
        end = 13 if day in ("2024-07-03", "2024-11-29") else 16
        when = datetime.fromisoformat(day).replace(hour=end, tzinfo=ny)-timedelta(hours=1)
        if when not in by_time:
            missing.append(day)
            continue
        row = by_time[when]
        result.append(math.log(row["close"]/row["vwap"]))
    return doc, missing, result


def schedules():
    state = 20261215
    samples = []
    for _ in range(100000):
        offsets = []
        for _ in range(10):
            state = (state * 1664525 + 1013904223) & 0xffffffff
            offsets.append(100*state // 2**32)
        samples.append(bytes(offsets))
    return samples


def verify():
    plan = A["validate"](A["STORE"])
    samples = A["data"](plan)
    prior = get(A["STUDY"]["ROOT"] / "inputs.json", A["STUDY"]["INPUTS"])["rows"][:165]
    assert plan["days"] == [r["day"] for r in prior]
    previous = [r["previous"] for r in prior]
    assert all(r["previous"] < r["day"] for r in prior)
    official = get(A["STORE"] / "predictions.json")
    assert js_hash(official) == "ab2186e886c05ffa2538dfe0482dca11585c7f9b781473fc80f07af7e7c5b14a"
    report = get(data / "private-research/iex-hours-v1/comparison.json")
    series = get(data / "private-research/iex-hours-v1/predictions.json")
    assert report["calendar"] == js_hash(plan["days"]) and report["predictions"] == js_hash(series)
    assert report["policy"] == sha((A["WEB"] / "docs/IEX_LAST_HOUR.md").read_bytes())
    matched = []
    for i, fund in enumerate(ids):
        receipt, missing, values = read_hours(fund, "history", previous)
        proof = report["coverage"][i]
        assert proof["fund"] == fund and proof["packet"] == js_hash(receipt)
        assert proof["missing"] == missing and len(values) == proof["eligible"]
        assert proof["skippedBuckets"] == 236*7-6-len(receipt["text"].splitlines())
        if missing:
            assert not any(p["fund"] == fund for p in series)
            continue
        control = official["predictions"][i]
        rows = [(xs[:4]+[v], y) for (xs, y), v in zip(samples[fund], values, strict=True)]
        venue = A["fit"](rows, (3, 4))[0]
        three = A["fit"](rows, ())[0]
        technical = A["fit"](rows, (3,))[0]
        actual = [y for _,y in rows[65:]]
        assert control["actual"] == actual
        matches = dict(fund=fund, actual=actual, three=three, technical=technical,
                       frequency=control["reference"][1], coin=[.5]*100, venue=venue)
        observed = series[len(matched)]
        assert observed["fund"] == fund and observed["actual"] == actual
        for key in ("three", "technical", "frequency", "coin", "venue"):
            for x, y in zip(matches[key], observed[key], strict=True):
                close(x, y, "Forecast mismatch")
        matched.append(matches)
    assert report["pooled"] == (len(matched) == 5)
    groups = [[x] for x in matched] + ([matched] if len(matched) == 5 else [])
    draws = schedules()
    for group, view in zip(groups, report["views"], strict=True):
        assert view["scope"] == (group[0]["fund"] if len(group)==1 else "five")
        def err(key):
            return [fmean((row[key][i]-row["actual"][i])**2 for row in group) for i in range(100)]
        def right(key):
            return sum((p>.5) == y for row in group for p,y in zip(row[key],row["actual"],strict=True))
        own = err("venue")
        assert view["n"] == len(group)*100 and view["right"] == right("venue")
        close(fmean(own),view["loss"],"IEX loss")
        passed = True
        for key, c in zip(("three","technical","frequency","coin"),view["controls"],strict=True):
            assert c["name"] == key and c["right"] == right(key)
            values = err(key)
            close(fmean(values), c["loss"],"Reference loss")
            diffs = [a-b for a,b in zip(values,own)]
            close(fmean(diffs), c["gain"], "IEX gain")
            ring = diffs+diffs[:9]
            sums = [sum(ring[i:i+10]) for i in range(100)]
            bound = heapq.nsmallest(209,(sum(map(sums.__getitem__,s)) for s in draws))[-1] / 100
            close(bound,c["lower"],"Lower bound")
            passed &= fmean(diffs)>.01 and bound>0
        assert passed == view["passed"]
    return dict(observations=sum(v["eligible"] for v in report["coverage"]), comparisons=len(groups),
                forecasts=100*len(matched), verified=js_hash(report))


if __name__ == "__main__":
    print(json.dumps(verify()))
