"""Independent, offline audit of the IWM and SPY prelaunch calculations."""
from bisect import bisect_left
import csv
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
import io
import json
import re
from math import exp, log, sqrt
from pathlib import Path
from zoneinfo import ZoneInfo

if not __debug__:
    raise RuntimeError("The study cross-check requires enabled assertions")
WEB = Path(__file__).resolve().parent.parent
DATA = WEB / ".consensus"
IWM = DATA / "private-research/funding-dispersion-v1"
SPY = DATA / "private-market-history/prelaunch-spy-spx-skew-v1"
NY = ZoneInfo("America/New_York")
FRANKFURT = ZoneInfo("Europe/Berlin")
LAUNCH = datetime(2026, 11, 3, 6, 28, 30, 460000, timezone.utc)


def original(path):
    stat = path.lstat()
    assert not path.is_symlink() and path.is_file()
    assert not stat.st_mode & 0o077 and 0 < stat.st_size < 4_000_000
    return json.loads(path.read_bytes())


def digest(value):
    return sha256(json.dumps(value, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def instant(at):
    return datetime.fromisoformat(at.replace("Z", "+00:00"))


def cutoff(day):
    return datetime.combine(date.fromisoformat(day), time(7, 48), tzinfo=NY)


def quotes(symbol, report):
    assert symbol in ("SPY", "IWM")
    assert instant(report["boundary"]) == LAUNCH
    folder = DATA / "private-technical-momentum"
    path = folder / "prelaunch-technical-momentum-volatility-v1.json"
    control = original(path)
    # Preserve the original numeric spelling. Python and JS serialize very small floats differently.
    compact = re.sub(r'("(?:[^"\\]|\\.)*")|\s+', lambda m: m[1] or "", path.read_text())
    assert json.loads(compact) == control
    assert sha256(compact.encode()).hexdigest() == report["controlHash"] == (
        "23a67560fef0f4708a2a97c89591012278d380cebd41f62df7b99e92a15d044c"
    )
    plan, = [row for row in control["cohorts"] if row["instrument"] == symbol]
    collection = []
    paths = sorted(folder.glob(symbol + "-*-raw.json"))
    for i, path in enumerate(paths):
        raw, split = original(path), original(path.with_name(path.name.replace("-raw.json", "-splits.json")))
        assert raw["sha256"] == plan["raw"][i] and split["sha256"] == plan["splitOnly"][i]
        assert raw["sessions"] == split["sessions"]
        collection.extend(raw["sessions"])
    assert len(paths) == len(plan["raw"]) == len(plan["splitOnly"])
    assert len(collection) == 1213
    sessions = [p["session"] for p in collection]
    assert sessions == sorted(set(sessions))
    assert (sessions[0], sessions[-1]) == ("2022-01-03", "2026-11-02")
    full = {}
    for p in collection:
        d = p["session"]
        start, end = (instant(p[k]).astimezone(NY) for k in ("openAt", "closeAt"))
        assert start.date() == end.date() == date.fromisoformat(d)
        assert cutoff(d) < start < end < LAUNCH and start.time() == time(9, 30)
        assert end.time() in (time(13), time(16)) and p["open"] > 0 and p["close"] > 0
        full[d] = end.time() == time(16)
    return sessions, full, {p["session"]: int(p["close"] > p["open"]) for p in collection}


def funding(report):
    estr, effr = (original(IWM / (f + ".json")) for f in ("estr", "effr"))
    for receipt, expected in zip([estr, effr], report["originals"], strict=True):
        assert sha256(receipt["raw"].encode()).hexdigest() == receipt["sha256"] == expected
    euro = {}
    for row in csv.DictReader(io.StringIO(estr["raw"])):
        readings = euro.setdefault(row["TIME_PERIOD"], {})
        field = row["DATA_TYPE_EST"]
        assert field not in readings
        readings[field] = Decimal(row["OBS_VALUE"])
    us = {}
    for row in json.loads(effr["raw"])["refRates"]:
        day = row["effectiveDate"]
        assert row["type"] == "EFFR" and not row["revisionIndicator"] and day not in us
        us[day] = (Decimal(str(row["percentPercentile25"])) - Decimal(str(row["percentPercentile75"]))) * 100
    assert (len(euro), len(us)) == (1246, 1221)
    days, full, direction = quotes("IWM", report)
    dates = sorted([*euro, "2026-11-02"])
    fdays = sorted(us)
    features, result = [], []
    for prior, target in zip(days, days[1:]):
        if not (full[target] and full[prior] and target in dates and prior in us):
            continue
        if dates[bisect_left(dates, target) - 1] != prior:
            continue
        effective = fdays[bisect_left(fdays, prior) - 1]
        assert effective < prior < target
        final = datetime.combine(date.fromisoformat(target), time(9), tzinfo=FRANKFURT)
        assert final < cutoff(target)
        values = euro[prior]
        assert not values["CM"] and not values["RP"]
        feature = (values["R25"] - values["R75"]) * 100
        assert feature <= 0 and feature == int(feature) and us[effective] == int(us[effective])
        features.append([target, prior, effective, int(us[effective]), int(feature)])
        result.append((int(us[effective]), int(feature), direction[target]))
    assert len(features) == 1135 and digest(features) == report["inputs"]["hash"]
    return result


def skew(report):
    inputs = report["inputs"]
    assert inputs == original(SPY / "inputs.json")
    indices = {}
    for spec in inputs["originals"]:
        symbol = spec["symbol"]
        assert symbol in ("SKEW", "VIX")
        doc = original(SPY / (symbol + ".json"))
        assert sha256(doc["text"].encode()).hexdigest() == spec["sha256"] == doc["sha256"]
        levels = {}
        for row in map(json.loads, doc["text"].splitlines()):
            d = row["timestamp"][:10]
            assert row["symbol"] == symbol and row["close"] > 0 and d not in levels
            assert row["is_gap"] is False and row["gap_fill_method"] == 0
            levels[d] = row["close"]
        indices[symbol] = levels
    sessions, full, direction = quotes("SPY", inputs)
    times, result = [], []
    for day, middle, target in zip(sessions, sessions[1:], sessions[2:]):
        if not all(full[k] for k in (day, middle, target)):
            continue
        delivered = datetime.combine(date.fromisoformat(day), time(15), tzinfo=timezone.utc) + timedelta(days=1)
        assert delivered < cutoff(target)
        times.append([day, middle, target])
        result.append((log(indices["VIX"][day]), (100 - indices["SKEW"][day]) / 10, direction[target]))
    assert len(times) == 1184 and digest(times) == inputs["calendarHash"]
    return result


def verify(sample, report, key):
    expected = report["evaluation"]
    n = len(sample)
    train, valid = n * 3 // 5, n * 4 // 5
    assert [expected[k] for k in ("train", "validation", "test")] == [train, valid - train, n - valid]

    def normalize(index):
        raw = [item[index] for item in sample]
        mean = sum(raw[:train]) / train
        std = sqrt(sum((x - mean) ** 2 for x in raw[:train]) / train)
        return [(v - mean) / std for v in raw]

    x, y, labels = normalize(0), normalize(1), [r[2] for r in sample]

    def estimate(penalty, use):
        a = b = c = 0.
        for _ in range(600):
            da = db = dc = 0.
            for i in range(train):
                residual = 1. / (1. + exp(-a - b * x[i] - c * y[i])) - labels[i]
                da += residual
                db += residual * x[i]
                dc += residual * y[i]
            a -= 0.08 * da / train
            b -= 0.08 * (db + penalty * b) / train
            if use:
                c -= 0.08 * (dc + penalty * c) / train
        return a, b, c

    def loss(model, lo, hi):
        a, b, c = model
        return sum((1. / (1. + exp(-a - b * x[i] - c * y[i])) - labels[i]) ** 2 for i in range(lo, hi)) / (hi - lo)

    base = sum(labels[:train]) / train
    losses = {"coin": 0.25, "baseRate": sum((base - v) ** 2 for v in labels[valid:]) / (n - valid)}
    for name in ["control", key]:
        fit = min((estimate(p, name == key) for p in (0.01, 0.1, 1, 10)), key=lambda w: loss(w, train, valid))
        losses[name] = loss(fit, valid, n)
    positive = fit[2] > 0
    passed = positive and losses[key] < min(losses[b] for b in ["control", "coin", "baseRate"]) - 0.01
    assert passed == expected["researchPass"] and positive == expected["positive"]
    assert all(abs(loss - expected[name]) < 1e-12 for name, loss in losses.items())
    return {"samples": n, "test": n - valid, "reproduced": True, "passed": passed}


if __name__ == "__main__":
    iwm = original(IWM / "prelaunch-comparison.json")
    spy = original(SPY / "comparison.json")
    for name, meta in [("IWM_FUNDING", iwm), ("SPY_SKEW", spy["inputs"])]:
        assert sha256((WEB / "docs" / (name + "_STUDY.md")).read_bytes()).hexdigest() == meta["policyHash"]
    print(json.dumps({"IWM": verify(funding(iwm), iwm, "international"), "SPY": verify(skew(spy), spy, "candidate")}))
