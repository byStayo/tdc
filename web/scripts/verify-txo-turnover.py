"""Recompute all Taiwan options comparisons offline with exact rational shares."""
import csv
import datetime as dt
from decimal import Decimal as D, ROUND_HALF_UP
from fractions import Fraction
import json
import math
from pathlib import Path
import runpy
from statistics import fmean

WEB = Path(__file__).resolve().parents[1]
REF = runpy.run_path(str(WEB / "scripts/verify-international-funds.py"))
OPS = REF["support"]
check, private, sha, digest, stamp, clock = (OPS[k] for k in ("check", "private", "sha", "js_hash", "stamp", "local_clock"))
ROOT = WEB / ".consensus/private-research/txo-turnover-v1"
PANEL = "3f6e123ab0550590b2a6145a4bdacc29782d4b7bf8c4882ecc433d7ed6122501"
POLICY = "f673f9b7f9ae8d0be749ace572154724c06c65c6c44f5723c4d63fccdbb3ba5d"
SCHEDULE = "56e0651c9a7f05266a1dccc6cfe6454e2ae36275ee9ce0e048a77736b6ba338c"
METHOD = "txo-turnover-v1"
NAMES = ["candidate", "base", "coin", "prior"]


def near(a, b):
    check(math.isclose(a, b, abs_tol=1e-12, rel_tol=0), "Brier loss differs")


def decode(report, seen):
    labels, *rows = csv.reader(report.lstrip("\ufeff").splitlines())
    check(labels == "日期,賣權成交量,買權成交量,買賣權成交量比率%,賣權未平倉量,買權未平倉量,買賣權未平倉量比率%".split(",")
          and 6 <= len(rows) <= 24, "Column definitions or length")
    gaps = {}
    for day, pv, cv, volume, po, co, interest in rows:
        date = str(dt.datetime.strptime(day, "%Y%m%d").date())
        for put, call, p in [(pv, cv, volume), (po, co, interest)]:
            check(min(int(put), int(call)) > 0 and
                  (100*D(put)/D(call)).quantize(D(".01"), rounding=ROUND_HALF_UP) == D(p), "Ratio mismatch")
        values = (pv, cv, po, co)
        check(seen.setdefault(date, values) == values, "Revision after original")
        gaps[date] = Fraction(int(pv), int(pv)+int(cv)) - Fraction(int(po), int(po)+int(co))
    check(len(gaps) == len(rows) and list(gaps) == sorted(gaps, reverse=True), "Invalid local calendar")
    return gaps


def rebuild():
    schedule = (WEB / "scripts/txo-releases.json").read_bytes()
    check(sha((WEB / "docs/TXO_TURNOVER_STUDY.md").read_bytes()) == POLICY and sha(schedule) == SCHEDULE, "Changed test")
    sessions = OPS["trading_days"]("2026-07-07", "2026-10-30")
    seen, rows, missed, inputs = {}, [], [], []
    for revision, day, target in zip(json.loads(schedule), sessions[:-1], sessions[1:], strict=True):
        check(str(day) == revision["date"], "Source date")
        start = dt.datetime.combine(day, dt.time(6), tzinfo=dt.timezone.utc)
        decision = clock(target, 8, 0, OPS["NY"])
        check(start <= stamp(revision["at"]) < start + dt.timedelta(days=1) < stamp(decision), "Revision clock")
        receipt = json.loads(private(ROOT / "source" / (str(day)+".json")))
        url = "https://raw.githubusercontent.com/Conan-try/Taiwan-number-one/" + revision["sha"] + "/data/raw/PutCallRatio.csv"
        check(receipt["url"] == url and stamp(revision["at"]) <= stamp(receipt["received"]) <= dt.datetime.now(dt.timezone.utc)
              and sha(receipt["csv"].encode()) == receipt["hash"], "Source receipt")
        values = decode(receipt["csv"], seen)
        last = max(values)
        check(last <= str(day), "Future release")
        inputs.append(dict(date=str(day), hash=receipt["hash"], last=last))
        if last != str(day):
            missed.append(dict(date=str(day), last=last))
            continue
        loc = sorted(values, reverse=True)[:6]
        relative = sum(values[k] for k in loc[1:])/5 - values[last]
        rows.append(dict(date=str(day), target=str(target), decision=decision, evidence=revision["at"],
                         window=loc, sign=(relative > 0) - (relative < 0)))
    for r in rows:
        check(sorted((s for s in seen if s <= r["date"]), reverse=True)[:6] == r["window"], "Missing local day")
    rebuilt = dict(method=METHOD, policy=POLICY, releases=SCHEDULE, inputs=inputs, missed=missed, rows=rows)
    check(len(rows) + len(missed) == 82 and digest(rebuilt) == PANEL and
          json.loads(private(ROOT / "panel.json")) == rebuilt, "Input pin differs")
    return rows


def compare(rows, full, fund, expected):
    dates = [p["session"] for p in full]
    side = [(p["close"] > p["open"]) - (p["close"] < p["open"]) for p in full]
    predictions = []
    for row in rows:
        i = dates.index(row["target"])
        check(i >= 60 and dates[i-1] == row["date"] and
              full[i-1]["closeAt"] < row["decision"] < full[i]["openAt"], "Calendar mismatch")
        vote = -row["sign"] if fund == "TLT" else row["sign"]
        p = (1+side[i-60:i].count(1))/62
        candidate = min(0.99, max(0.01, p + vote / 20))
        predictions.append(dict(target=dates[i], direction=vote, candidate=candidate, base=p, coin=0.5,
                                prior=0.5+side[i-1]/20, up=int(side[i] > 0), tie=side[i] == 0))
    check(digest(predictions) == expected["predictionHash"] and expected["fund"] == fund and
          len(rows) == expected["targets"], "Forecast changed")
    called = [p for p in predictions if p["direction"]]
    check(sum(p["tie"] for p in predictions) == expected["ties"] and len(called) == expected["calls"] and
          sum((p["direction"] > 0) == p["up"] for p in called) == expected["direct"], "Comparison counts")
    losses = []
    for key, result in zip(NAMES, [expected]+expected["against"], strict=True):
        vals = [(p[key]-p["up"])**2 for p in predictions]
        check(sum((p[key] > 0.5) == p["up"] for p in predictions) == result["correct"], "Correct calls")
        near(fmean(vals), result["brier"])
        if losses:
            check(key == result["key"], "Control ordering")
            near(fmean(vals)-fmean(losses[0]), result["difference"])
        losses.append(vals)
    check(all(fmean(c) - fmean(losses[0]) > 0.01 for c in losses[1:]) == expected["descriptive"], "Comparison flag")
    return losses


def verify():
    rows = rebuild()
    report = json.loads(private(ROOT / "result.json"))
    check(report["asIssued"] == 0 and report["promoted"] is False and report["method"] == METHOD and
          report["policy"] == POLICY and report["panelHash"] == PANEL and report["dates"] == len(rows), "Study flags")
    base = WEB / ".consensus/private-technical-momentum"
    original = json.loads(private(base / "prelaunch-technical-momentum-volatility-v1.json", REF["CONTROL"]))
    dates = OPS["trading_days"]("2022-01-03", "2026-11-02")
    check(len(dates) == 1213 and original["before"] == OPS["CUTOFF"], "Prelaunch archive")
    by_fund = []
    for fund, pin, result in zip(REF["FUNDS"], report["prices"], report["results"], strict=True):
        control, = [c for c in original["cohorts"] if c["instrument"] == fund]
        prices = REF["domestic"](base, control, fund, dates)
        check(digest(prices) == pin, "Price control hash")
        full = [p for p, d in zip(prices, dates, strict=True) if OPS["market_close"](d) == 16]
        by_fund.append(compare(rows, full, fund, result))
    for key, expected, values in zip(NAMES, report["losses"], zip(*by_fund, strict=True), strict=True):
        check(key == expected["key"], "Comparison order")
        near(fmean(fmean(v) for v in zip(*values, strict=True)), expected["brier"])
    return dict(reports=82, dates=len(rows), predictions=5*len(rows), digest=digest(report),
                correct=sum(p["correct"] for p in report["results"]),
                base=sum(p["against"][0]["correct"] for p in report["results"]), production=False)


if __name__ == "__main__":
    print(json.dumps(verify()))
