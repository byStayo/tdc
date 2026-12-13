"""Rebuild the retrospective comparison from private originals without invoking the TS model."""
import base64
import datetime as dt
import gzip
import json
import math
import re
import runpy
import subprocess
import xml.etree.ElementTree as ET
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path
from statistics import fmean

SCRIPTS = Path(__file__).resolve().parent
WEB = SCRIPTS.parent
DATA = WEB / ".consensus"
WORK = DATA / "private-research" / "confluence-v1"
SOURCE = runpy.run_path(str(SCRIPTS / "verify-international-funds.py"))
MODEL = runpy.run_path(str(SCRIPTS / "verify-g17-manufacturing.py"))
check, private, sha, clock, ny, funds, support = (SOURCE[k] for k in
    ("check", "private", "sha", "clock", "ny", "FUNDS", "support"))
full = lambda day: support["market_close"](day) == 16
DAY = dt.timedelta(days=1)
INPUTS = "8b71e5eaede716fa2de4574944b9a0d493c2396e6ebd65239192de4c75282865"
KEYS = ("rates", "liquidity", "fx", "technicals", "international", "institutions", "options",
        "events", "news", "capital", "retail", "earnings")
CONTROL = ("macro", "technicals", "prevalence", "coin")
PENALTIES = (.01, .1, 1., 10.)
CODES = ("13874A", "209742", "239742", "124603", "020601")
DATES = "b6910cd54c0d70a19dfaf691741592889fd047cf1437f5fc45d57f6d80a3ac96"


def close(a, b, what):
    check(math.isclose(a, b, rel_tol=1e-11, abs_tol=1e-11), what)


def get(path, pin=None):
    return json.loads(private(DATA / path, pin))


def currencies(pins):
    packet = get(WORK / "ecb.json")
    xml = gzip.decompress(base64.b64decode(packet["gzip"], validate=True))
    check(sha(xml) == pins["ecb"], "Changed ECB rates")

    def rates(blob):
        return {dt.date.fromisoformat(s.attrib["time"]):
                {q.attrib["currency"]: float(q.attrib["rate"]) for q in s}
                for s in ET.fromstring(blob).iter() if "time" in s.attrib}

    recent = get("private-ecb-fixes/v1/"+pins["ecbControl"]+".json")["text"]
    check(sha(recent.encode()) == pins["ecbControl"], "Missing separate short ECB delivery")
    data = rates(xml)
    short = rates(recent)
    check(len(data) == 7156 and len(short) == 65 and
          all(data[day] == r for day, r in short.items()), "Foreign exchange control mismatch")
    keys = sorted(day for day in data if day < dt.date(2026, 11, 3))
    return {d: math.log(data[d]["USD"]/data[p]["USD"]) for p, d in zip(keys, keys[1:])}


def bonds(pins):
    files = get("private-japan-long-bonds/v1/history-2026-11-30.json")
    both = [base64.b64decode(f["raw"], validate=True) for f in files]
    check(list(map(sha, both)) == pins["japan"], "Japan originals differ")
    rows = {}
    for a, b in zip(*(s.decode("shift_jis").strip().splitlines()[2:] for s in both), strict=True):
        us, jp = a.split(","), b.split(",")
        check(us[1:] == jp[1:], "Translated yield disagreement")
        d = dt.date(*map(int, us[0].split("/")))
        if dt.date(2022, 1, 1) <= d <= dt.date(2026, 11, 2):
            check(jp[0] == f"R{d.year-2018}.{d.month}.{d.day}", "Japan era differs")
            rows[d] = Decimal(us[12])+Decimal(us[14])
    dates = sorted(rows)
    return {dated: (latest, float(50*(rows[prior]-rows[latest])))
            for prior, latest, dated in zip(dates, dates[1:], dates[2:])}


def positions(pins, days):
    text = get("private-cftc-options/cftc-tff-options-history-v1.json")["source"]
    check(sha(text.encode()) == pins["cftc"], "Changed TFF history")
    by_code = defaultdict(lambda: defaultdict(dict))
    for r in json.loads(text):
        day = dt.date.fromisoformat(r["report_date_as_yyyy_mm_dd"][:10])
        key = r["futonly_or_combined"]
        subset = by_code[r["cftc_contract_market_code"]][day]
        check(key not in subset, "Duplicate CFTC record")
        subset[key] = (int(r["asset_mgr_positions_long"])-int(r["asset_mgr_positions_short"]),
                       int(r["open_interest_all"]), r["contract_units"])
    output = []
    late = lambda d: dt.date(2025, 9, 30) <= d <= dt.date(2025, 12, 23)
    for code in CODES:
        table, result = by_code[code], {}
        for day, row in sorted(table.items()):
            old = day - 7*DAY
            if old not in table or late(day) or late(old):
                continue
            start = bisect_right(days, day+10*DAY)
            if start == len(days) or not full(days[start]):
                continue
            net, interest, units = row["FutOnly"]
            if units != table[old]["FutOnly"][2]:
                continue
            futures = net - table[old]["FutOnly"][0]
            combined = row["Combined"][0] - table[old]["Combined"][0]
            for d in days[start:bisect_right(days, day+17*DAY)]:
                check(d not in result, "Repeated TFF application date")
                result[d] = (day, futures/interest, (combined-futures)/interest)
        output.append(result)
    return output


def earnings(pins):
    census = get("private-sec-earnings-breadth/source.json", pins["sec"])["receipt"]
    ids = {x["issuer"] for x in census["checks"]}
    events = census["events"]
    check(len(ids) == 93 and len(census["missing"]) == 7, "Different issuer coverage")
    counts = Counter((x["issuer"], x["target"]) for x in events)
    sums = Counter()
    for x in events:
        owner, day = x["issuer"], x["target"]
        check(owner in ids and all(x[k]["filed"] < day and
              support["stamp"](x[k]["accepted"]).astimezone(ny).date().isoformat() < day
              for k in ("report", "release")), "SEC filing clock")
        if counts[owner, day] == 1:
            sums[day] += int(x["level"] > x["comparison"])-int(x["level"] < x["comparison"])
    return sums


def calendar(pins):
    ends = []
    for offset, yr in enumerate((2024, 2025)):
        f = f"private-spy-fomc-eve/sources/schedule-{yr}.html"
        html = private(DATA / f, pins["fed"][offset]).decode()
        if yr == 2024:
            for m, m2, n, wd in re.findall(
                    r"<p>([A-Za-z]+) \d+-(?:([A-Za-z]+) )?(\d+) \([A-Za-z]+-([A-Za-z]+)\)</p>", html):
                day = dt.datetime.strptime(f"{yr} {m2 or m} {n}", "%Y %B %d").date()
                check(day.strftime("%A") == wd, "Wrong 2024 weekday")
                ends.append(day)
            check(len(ends) == 8, "Wrong 2024 decision count")
            continue
        lines = [re.sub("<[^>]*>", "", r).strip() for r in re.findall(r"<li\b[^>]*>.*?</li>", html, re.S)]
        decisions = [d for r in lines if (d := re.search(
            r"^[A-Za-z]+, [A-Za-z]+ \d+, and ([A-Za-z]+), ([A-Za-z]+ \d+)$", r))]
        check(len(decisions) == 16, "Wrong advance decision count")
        for i, d in enumerate(decisions):
            day = dt.datetime.strptime(f"{yr+i//8} {d[2]}", "%Y %B %d").date()
            check(day.strftime("%A") == d[1], "Wrong meeting weekday")
            ends.append(day)
    return set(ends)


def monthly(pins):
    tic = get("private-tic-treasury-demand/source-cohort.json", pins["tic"])
    bls = get("private-bls-payroll-news/source-targets.json", pins["payroll"])
    bad = get("private-bls-payroll-news/source-qualified.json", pins["exclusions"])
    survey = json.loads(subprocess.check_output(["python3", "-B", "scripts/collect-nyfed-outlook-releases.py",
                                                 "--cached-only"], cwd=WEB))["rows"]
    check(support["js_hash"](survey) == pins["sce"], "Wrong household survey panel")
    day = dt.date.fromisoformat
    retail = {day(x["publicationDate"]): x["meanHigherStockPricesPercent"] for x in survey}
    payroll = {day(x["releaseDay"]): x["revisionJobs"]/1000 for x in bls["targets"]}
    for row in bad["excluded"]:
        payroll[dt.datetime.strptime(row["date"], "%m%d%Y").date()] = None
    flows = {day(r["releasedAt"][:10]): r["netTreasuryPrivate"]+r["netTreasuryOfficial"]
             for r in (x["reading"] for x in tic["targets"])}
    for x in tic["excluded"]:
        flows[day(x["day"])] = None
    return {"news": payroll, "retail": retail, "capital": flows}


def prepared_rows(days, panel, pins, international):
    funding = get("private-research/funding-dispersion-v1/effr.json")["raw"]
    check(sha(funding.encode()) == pins["effr"], "Funding history differs")
    fed = {dt.date.fromisoformat(x["effectiveDate"]):
           round(100*x["percentPercentile25"])-round(100*x["percentPercentile75"])
           for x in json.loads(funding)["refRates"]}
    fx, japan = currencies(pins), bonds(pins)
    cftc, sec, events = positions(pins, days), earnings(pins), calendar(pins)
    month = monthly(pins)
    series, source_days = [], []
    for i, d in enumerate(days):
        if d.year < 2024 or not full(d) or not full(days[i-1]):
            continue
        prev = days[i-1]
        if prev not in fed or any(d not in series_ for series_ in cftc):
            continue
        effective = sorted(fed)[bisect_left(sorted(fed), prev)-1]
        fix = max(k for k in fx if k < d)
        release = max(k for k in japan if k <= d)
        if d-fix > 4*DAY or d-release >= 4*DAY:
            continue
        asof = {k:max(q for q in m if q < d) for k, m in month.items()}
        if any(d-q > 45*DAY or month[k][q] is None for k, q in asof.items()):
            continue
        issued = clock(d, 8, 0, ny)
        expected = panel[len(series)]
        check((expected["i"], expected["day"], expected["previous"], expected["at"]) ==
              (i, str(d), str(prev), issued), "Different hypothetical issue time")
        dates = {**asof, "effective":effective, "fx":fix, "bond":japan[release][0]}
        check({k:str(q) for k, q in dates.items()} == expected["dates"], "Different source clock")
        feature = {"rates":japan[release][1], "liquidity":fed[effective], "fx":fx[fix], "international":international[i-1],
                   "events":int(i+1 < len(days) and days[i+1] in events),
                   "earnings":sum(sec[str(q)] for q in days[i-4:i+1])/93,
                   **{k:month[k][q] for k, q in asof.items()}}
        for k, v in feature.items():
            close(v, expected["common"][k], "Different "+k+" feature")
        for j, data in enumerate(cftc):
            report, futures, options = data[d]
            entry = expected["positions"][j]
            check(entry["reportDate"] == str(report), "Different TFF vintage")
            close(futures,entry["futuresChange"],"TFF position")
            close(options,entry["optionsChange"],"TFF options")
        source_days.append(str(d))
        series.append((i, feature, [s[d][1:] for s in cftc]))
    check(len(series) == len(panel) == 520 and support["js_hash"](source_days) == DATES, "Different study window")
    return series


COMPARISON = "51440fafddc9c493bf2f86e652466e67105522e0e6be24d0d90f4d3038ad905c"
PREDICTIONS = "37b33c8a9895d9024fc0e7888aa9aada5fb106444b48731d0708b8908243ebb1"


def lower(series):
    seed = 20261213
    check(len(series) == 104, "Wrong number of test sessions")
    twice = series+series
    draws = []
    for _ in range(10000):
        block = []
        for _ in range(11):
            seed = (1664525*seed+1013904223) % 2**32
            start = (104*seed)//2**32
            block.extend(twice[start:start+10])
        draws.append(sum(block[:104])/104)
    return sorted(draws)[20]


def test_scores(summary, named):
    passed = True
    check(tuple(x["control"] for x in summary["controls"]) == CONTROL, "Different baselines")
    for baseline in summary["controls"]:
        differences = named[baseline["control"]]
        bound, gain = lower(differences), fmean(differences)
        close(bound, baseline["lower"], "Lower bound mismatch")
        close(gain, baseline["gain"], "Paired loss mismatch")
        close(summary["brier"]+gain, baseline["brier"], "Baseline score mismatch")
        passed &= (bound > 0 and gain > 0.01)
    check(passed == summary["pass"], "Incorrect comparison decision")


def compare_fund(fund, data, details, summary):
    truth = [up for _, up in data[416:]]
    spread = {}
    check(fund == details["fund"] == summary["fund"] and summary["testUp"] == sum(truth), "Fund labels differ")
    fits = details["fits"]
    check(len(fits) == 16, "Model count differs")

    def measure(name, keys):
        indices = [KEYS.index(k) for k in keys]
        rows = [([x[j] for j in indices], y) for x, y in data]
        selection = []
        for ridge in PENALTIES:
            model = MODEL["fit"](rows[:312], ridge)
            selection.append((fmean(MODEL["losses"](model, rows[312:416])), ridge, model))
        _, selected, model = min(selection)
        p = [MODEL["probability"](model, x) for x, _ in rows[416:]]
        error = fmean((v-y)**2 for v, y in zip(p,truth))
        check(fits[name]["penalty"] == selected, "Wrong validation penalty for "+name)
        close(fits[name]["brier"], error, "Score differs for "+name)
        return p, error

    full, error = measure("combined", KEYS)
    for a, b in zip(full, details["probabilities"], strict=True):
        close(a, b, "Full prediction differs")
    close(error,summary["brier"],"Overall Brier")
    hits = lambda ps: sum((p > .5) == y for p, y in zip(ps, truth))
    check(hits(full) == summary["hits"], "Combined hits differ")
    for i, group in enumerate(summary["calibration"]):
        ix = [j for j, p in enumerate(full) if min(4, int(p*5)) == i]
        check(group["count"] == len(ix), "Inconsistent calibration count")
        if ix:
            close(fmean(full[j] for j in ix), group["predicted"], "Calibration predictions differ")
            close(fmean(truth[j] for j in ix), group["actual"], "Calibration outcomes differ")
        else:
            check(group["predicted"] is None and group["actual"] is None, "Non-empty empty bin")
    base = fmean(y for _, y in data[:312])
    controls = [measure("macro", KEYS[:3])[0], measure("technicals", ["technicals"])[0],
                [base]*104, [.5]*104]
    for name, ps, expected in zip(CONTROL, controls, summary["controls"], strict=True):
        check(hits(ps) == expected["hits"], "Control hits differ")
        for a, b in zip(ps, details["predictions"][name], strict=True):
            close(a, b, "Benchmark predictions differ")
        spread[name] = [(p-y)**2-(q-y)**2 for p, q, y in zip(ps, full, truth, strict=True)]
    test_scores(summary, spread)
    for name, saved in zip((*KEYS, "bothCftc"), summary["omissions"], strict=True):
        omit = {"institutions", "options"} if name == "bothCftc" else {name}
        _, partial = measure("without-"+name, [k for k in KEYS if k not in omit])
        check(saved["name"] == name, "Omission order")
        close(partial-error, saved["gain"], "Omission effect differs for "+name)
    return spread


def verify():
    original = get(WORK / "inputs.json", INPUTS)
    comparison = get(WORK / "comparison.json", COMPARISON)
    evidence = get(WORK / "predictions.json", PREDICTIONS)
    manifest = original["manifest"]
    pins = manifest["sources"]
    check(manifest == comparison["manifest"] and manifest["calendarHash"] == DATES and
          sha((WEB / "docs/CONFLUENCE_STUDY.md").read_bytes()) == manifest["policyHash"], "Wrong study seal")
    days = support["trading_days"]("2022-01-03", "2026-11-02")
    directory = DATA / "private-market-history" / SOURCE["METHOD"]
    history = get(directory / "comparison.json", pins["international"])
    international = SOURCE["international"](directory, history["originals"], days)["VXUS"]
    rows = prepared_rows(days, original["rows"], pins, international)
    prices = DATA / "private-technical-momentum"
    reference = get(prices / "prelaunch-technical-momentum-volatility-v1.json", SOURCE["CONTROL"])
    check(reference["before"] == manifest["boundary"] == support["CUTOFF"], "Launch cutoff differs")
    result = comparison["results"]
    deltas = []
    for i, (ticker, held, tested) in enumerate(zip(funds, evidence, result, strict=True)):
        series = SOURCE["domestic"](prices, reference["cohorts"][i], ticker, days)
        check(comparison["prices"][i] == {"fund":ticker, "hash":support["js_hash"](series)}, "Price drift")
        pairs, ties = [], 0
        for j, common, positions_ in rows:
            prior, today = series[j-1:j+1]
            values = {**common, "institutions":positions_[i][0], "options":positions_[i][1],
                      "technicals":math.log(prior["close"]/prior["open"])}
            ties += today["close"] == today["open"]
            pairs.append(([values[k] for k in KEYS], int(today["close"] > today["open"])))
        check(tested["ties"] == ties and tested["split"] == {
            "train":312, "validation":104, "test":104, "trainEnds":series[rows[311][0]]["closeAt"],
            "testStarts":clock(days[rows[416][0]], 8, 0, ny), "testEnds":series[rows[-1][0]]["closeAt"]},
            "Different ties or session splits")
        deltas.append(compare_fund(ticker, pairs, held, tested))
        print(ticker, "verified all 520 labels, 16 models, paired scores and omissions", flush=True)
    overall = comparison["average"]
    close(overall["brier"],fmean(r["brier"] for r in result),"Pooled Brier")
    for i, row in enumerate(overall["omissions"]):
        close(row["gain"], fmean(x["omissions"][i]["gain"] for x in result), "Pooled omission")
    test_scores(overall,{n:list(map(fmean,zip(*(d[n] for d in deltas),strict=True))) for n in CONTROL})
    print("Verified 2,600 labels, 520 test predictions and all 24 simultaneous bounds.", flush=True)


if __name__ == "__main__":
    verify()
