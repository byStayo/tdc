"""Offline, independent reconstruction of the registered EDGAR reporting-volume experiment."""
import datetime as dt
import gzip
import hashlib
import json
import math
import re
import runpy
from collections import defaultdict
from pathlib import Path
from statistics import median

WEB = Path(__file__).resolve().parents[1]
reference = runpy.run_path(str(WEB / "scripts/verify-international-funds.py"))
support, domestic = reference["support"], reference["domestic"]
check, private, sha, stamp, clock, ny = (reference[k] for k in ("check", "private", "sha", "stamp", "clock", "ny"))
market_close, fit, js_hash = (support[k] for k in ("market_close", "fit", "js_hash"))
method = "prelaunch-sec-current-reports-v1"
policy = "899f42f5adc083cc9f5346418ccd65b9a6f6fd4999e9e18f655950f0e76f3c6d"
calendar = "abcd3e2f28926cb7549d71047ff07fcd909bb1bced2c2d0534b07bd281d6e31f"
sources = "814db1e5d1ee1a848f8922e8e3c9b0c63b44c09527ab681ad10e5373e274314d"
period = ["2023-01-03", "2025-12-31"]
funds = ("SPY", "QQQ", "IWM", "DIA")


def filings(original, date):
    lines = original.decode("latin1").splitlines()
    issued = [line.partition(":")[2].strip() for line in lines if line.startswith("Last Data Received:")]
    check(len(issued) == 1 and dt.datetime.strptime(issued[0], "%b %d, %Y").date() == date, "EDGAR date changed")
    start = lines.index("CIK|Company Name|Form Type|Date Filed|File Name") + 2
    reports, periodic, ids, dropped = set(), set(), set(), 0
    for line in lines[start:]:
        if not line.strip():
            continue
        issuer, kind, filed, path = line.split("|")[0], *line.rsplit("|", 3)[1:]
        check(issuer.isdecimal() and re.fullmatch(r"edgar/data/\d+/\d{10}-\d\d-\d{6}\.txt", path), "Malformed EDGAR row")
        if filed != date.isoformat().replace("-", ""):
            dropped += 1
            continue
        ids.add(path.rsplit("/", 1)[1])
        if kind in {"10-Q", "10-K"}:
            periodic.add(int(issuer))
        elif kind == "8-K":
            reports.add(int(issuer))
    return len(reports - periodic), len(periodic), len(ids), dropped


def inputs(directory, expected):
    days = support["trading_days"](*period)
    pairs = [(a, b) for a, b in zip(days, days[1:]) if market_close(a) == market_close(b) == 16]
    saved = json.loads(private(directory / "calendar.json", calendar))
    pinned = hashlib.sha256()
    catalogues = {}
    for year in range(2023, 2026):
        for q in range(1, 5):
            quarter = f"{year}-QTR{q}"
            body = private(directory / "catalogs" / (quarter + ".json"))
            pinned.update(body)
            catalogues[quarter] = (sha(body), {x["name"] for x in json.loads(body)["directory"]["item"]})
    previous, features, counts = defaultdict(list), {}, []
    missing, late = [], []
    for (a, b), witness in zip(pairs, saved, strict=True):
        reference_time, cutoff = clock(a, 16, 0, ny), clock(b, 7, 48, ny)
        check(witness == {"source": str(a), "after": reference_time, "target": str(b), "cutoff": cutoff}, "Different session pair")
        meta = private(directory / "days" / f"{a}.json")
        pinned.update(meta)
        r = json.loads(meta)
        check(all(k in r and r[k] == v for k, v in witness.items()), "Different filing session")
        if r["status"] == "provider_missing":
            pin, names = catalogues[f"{a.year}-QTR{1 + (a.month - 1) // 3}"]
            check(r["catalogSha256"] == pin and f"master.{a:%Y%m%d}.idx" not in names, "Missing date in catalogue")
            missing.append(str(a))
            continue
        raw = gzip.decompress(private(directory / "days" / f"{a}.idx.gz"))
        check(sha(raw) == r["sha256"] and len(raw) == r["bytes"] and
              stamp(r["capturedAt"]) >= stamp(r["lastModifiedAt"]), "Invalid daily receipt")
        if not stamp(reference_time) <= stamp(r["lastModifiedAt"]) < stamp(cutoff):
            check(r["status"] == "outside_release_window", "Ineligible source in training set")
            late.append(str(a))
            continue
        current, scheduled, total, other = filings(raw, a)
        check(r["status"] == "qualified" and r["all"] == total and r["otherDateRows"] == other, "SEC accession counts differ")
        counts.append({"source": str(a), "standalone": current, "periodic": scheduled})
        prior = previous[a.weekday()]
        if len(prior) >= 8:
            features[b] = [math.log((x + 1) / (median(col) + 1)) for x, col in
                           zip([scheduled, current], zip(*prior[-8:]), strict=True)]
        prior.append((scheduled, current))
    check(pinned.hexdigest() == sources and len(pairs) == 735 and len(features) == 676 and len(counts) == 716,
          "Different original index or sample size")
    check(expected == {"qualified": len(counts), "missed": missing, "late": late, "countsHash": js_hash(counts),
                       "standalone": sum(c["standalone"] for c in counts), "periodic": sum(c["periodic"] for c in counts)},
          "Reporting totals differ")
    return features


def score(data, report):
    train, valid, test = data[:405], data[405:540], data[540:]
    check([len(data), len(train), len(valid), len(test)] == [report[k] for k in ("samples", "train", "validation", "test")] and
          clock(train[-1]["day"], 16, 0, ny) == report["trainEnds"] and clock(test[0]["day"], 7, 48, ny) == report["testStarts"] and
          clock(test[-1]["day"], 16, 0, ny) == report["testEnds"], "Different validation splits")

    def loss(probabilities):
        return sum((p - r["up"]) ** 2 for r, p in zip(test, probabilities, strict=True)) / len(test)

    base = sum(r["up"] for r in train) / len(train)
    scores = {"baseRate": loss([base] * len(test)), "coin": .25}
    for k, features in (("control", 1), ("currentReports", 2)):
        scores[k] = loss(fit(features, train, valid, test)[1])
    scores["improvement"] = scores["control"] - scores["currentReports"]
    check(all(abs(report[k] - v) < 1e-10 for k, v in scores.items()), "Brier losses do not match")
    passed = scores["currentReports"] < min(scores["coin"], scores["baseRate"], scores["control"]) - .01
    check(passed == report["researchPass"], "Threshold result differs")
    return len(test), int(passed)


def run():
    storage = WEB / ".consensus"
    report = json.loads(private(storage / "private-research" / method / "comparison.json"))
    check(report["method"] == method and report["period"] == period and report["calendarHash"] == calendar and
          report["sourcesHash"] == sources and sha((WEB / "docs/SEC_CURRENT_REPORTS_STUDY.md").read_bytes()) ==
          policy == report["policyHash"], "Preregistration changed")
    features = inputs(storage / "private-sec-ownership-flow", report["inventory"])
    control = storage / "private-technical-momentum"
    baseline = json.loads(private(control / "prelaunch-technical-momentum-volatility-v1.json", reference["CONTROL"]))
    check(report["boundary"] == baseline["before"] == support["CUTOFF"] and
          [entry["fund"] for entry in report["comparisons"]] == list(funds), "Invalid universe")
    calendar_days = support["trading_days"]("2022-01-03", "2026-11-02")
    labels, passes = 0, 0
    for i, fund in enumerate(funds):
        prices = domestic(control, baseline["cohorts"][i], fund, calendar_days)
        check(report["prices"][i] == {"fund": fund, "hash": js_hash(prices)}, "Price series differs")
        pairs = [{"day": d, "features": features[d], "up": int(p["close"] > p["open"])}
                 for d, p in zip(calendar_days, prices, strict=True) if d in features]
        tested, passed = score(pairs, report["comparisons"][i])
        labels += tested
        passes += passed
        print(f"{fund} reproduced {tested} test observations", flush=True)
    print(f"Verified {labels} ETF outcomes on 136 distinct test dates. {passes} research passes.")


if __name__ == "__main__":
    run()
