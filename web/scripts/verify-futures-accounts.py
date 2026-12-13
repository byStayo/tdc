"""Reconstruct the weekly futures test independently of the production TypeScript."""
import datetime as dt
import json
import math
import runpy
from bisect import bisect_right
from collections import defaultdict
from pathlib import Path
from statistics import fmean

SCRIPTS = Path(__file__).resolve().parent
WEB = SCRIPTS.parent
DATA = WEB / ".consensus"
WORK = DATA / "private-tff-accounts"
SRC = runpy.run_path(str(SCRIPTS / "verify-international-funds.py"))
MODEL = runpy.run_path(str(SCRIPTS / "verify-g17-manufacturing.py"))
check, private, sha, clock, ny, funds, support = (SRC[k] for k in
    ("check", "private", "sha", "clock", "ny", "FUNDS", "support"))
stamp = support["stamp"]
CODES = ("13874A", "209742", "239742", "124603", "020601")
REPORT = "2c1def4a731764e73fdfc2564d42956ac4e238d069a2cddc0cad08f1db250ca9"
INPUTS = "469a8bbfcbea866e4793b123880d06efa636fba2278155d12a045e865cdd27ec"
POLICY = "ab8f2fb2cd34239f11f25a35a2bf2aef7b9d6ae0ac82e662dfe93985af757786"
PREDICTIONS = "b94d19232a53ec2b7c07a82409ce4709ad0ff3b32caff92b3d7072b478a448c4"
COMPARISON = "76218dc26d705c09913e955cc0be58f09b4a87f3963bd30228b422c2ed2dcc28"


def close(a, b, what):
    check(math.isclose(a, b, abs_tol=1e-11, rel_tol=1e-11), what)


def positions(row):
    def group(name, suffix=""):
        return tuple(int(row[name+"_positions_"+field+suffix]) for field in ("long", "short", "spread"))

    oi = int(row["open_interest_all"])
    all_groups = [group("dealer", "_all"), group("asset_mgr"), group("lev_money"), group("other_rept")]
    residual = []
    for side, field, reported in zip((0, 1), ("long", "short"), ("long_all", "short"), strict=True):
        count = sum(g[side] + g[2] for g in all_groups)
        check(count == int(row["tot_rept_positions_"+reported]), "Incorrect reportable count")
        check(oi-count == int(row["nonrept_positions_"+field+"_all"]) >= 0, "Incorrect residual")
        residual.append(oi-count)
    # Compute the residual net a second way, without reading the last two columns.
    nets = [(long-short)/oi for long, short, _ in all_groups]
    close(-sum(nets), (residual[0]-residual[1])/oi, "Market does not balance")
    return (nets[1], nets[2], -sum(nets))


def calendar(days, prepared):
    source = json.loads(private(WORK / "prelaunch.json"))
    check(sha(source["text"].encode()) == REPORT == source["sha256"], "CFTC table changed")
    weeks = defaultdict(dict)
    for row in json.loads(source["text"]):
        date = dt.date.fromisoformat(row["report_date_as_yyyy_mm_dd"][:10])
        code = row["cftc_contract_market_code"]
        check(code in CODES and code not in weeks[date] and row["futonly_or_combined"] == "FutOnly" and
              row["id"] == date.strftime("%y%m%d")+code+"F", "Contract identity differs")
        first, last = stamp(row[":created_at"]), stamp(row[":updated_at"])
        check(date <= first.astimezone(ny).date() and first <= last <= stamp(source["retrievedAt"]),
              "Unusable CFTC timestamps")
        weeks[date][code] = first, last, positions(row)
    dates = sorted(weeks)
    check(len(dates) == 256 and all(set(w) == set(CODES) for w in weeks.values()), "Missing report")
    morning = [stamp(clock(d, 8, 0, ny)) for d in days]
    arrivals = {d: max(v[0] for v in weeks[d].values()) for d in dates}
    used = []
    for prev, d in zip(dates, dates[1:]):
        if d < dt.date(2021, 12, 28) or arrivals[d] <= arrivals[prev]:
            continue
        if any((arrivals[t].astimezone(ny).date()-t).days > 8 for t in (prev, d)):
            continue
        idx = bisect_right(morning, arrivals[d])
        if idx == len(days) or (days[idx]-d).days > 11 or support["market_close"](days[idx]) != 16:
            continue
        if max(v[1] for t in (prev, d) for v in weeks[t].values()) >= morning[idx]:
            continue
        saved = prepared[len(used)]
        check(str(prev) == saved["prior"] and str(d) == saved["report"] and
              str(days[idx]) == saved["day"] and morning[idx] == stamp(saved["at"]) and
              arrivals[d] == stamp(saved["published"]) and
              max(v[1] for v in weeks[d].values()) == stamp(saved["vintage"]), "Morning or version mismatch")
        values = []
        for k, code in enumerate(CODES):
            vals = [a-b for a, b in zip(weeks[d][code][2], weeks[prev][code][2], strict=True)]
            for a, b in zip(vals, saved["values"][k], strict=True):
                close(a, b, "Futures input mismatch")
            values.append(vals)
        used.append((idx, values))
    check(len(used) == len(prepared) == len({i for i, _ in used}) == 195, "Unexpected dates")
    return used


def lower(differences):
    seed, draws = 20261213, []
    for _ in range(10_000):
        block = []
        for _ in range(8):
            seed = (1664525*seed+1013904223) % 2**32
            start = (39*seed)//2**32
            block.extend((differences*2)[start:start+5])
        draws.append(sum(block[:39])/39)
    return sorted(draws)[33]


def score(dataset, detail, result):
    truth = [y for x, y in dataset[156:]]
    check(sum(truth) == result["testUp"], "Wrong positive count")

    def estimate(n, key):
        rows = [(xs[:n], y) for xs, y in dataset]
        fits = []
        for penalty in (.01, .1, 1., 10.):
            fit = MODEL["fit"](rows[:117], penalty)
            fits.append((fmean(MODEL["losses"](fit, rows[117:156])), penalty, fit))
        _, chosen, model = min(fits)
        check(chosen == detail[key]["penalty"], "Changed model penalty")
        return [MODEL["probability"](model, x) for x, _ in rows[156:]], model[0][-1]

    values, weight = estimate(3, "full")
    close(weight, result["weight"], "Wrong incremental coefficient")
    for a, b in zip(values, detail["probabilities"], strict=True):
        close(a, b, "Prediction differs")
    controls = {"reported": estimate(2, "base")[0],
                "prevalence": [fmean(y for x, y in dataset[:117])]*39, "coin": [.5]*39}
    hits = lambda v: sum((p > .5) == y for p, y in zip(v, truth, strict=True))
    losses = lambda v: [(p-y)**2 for p, y in zip(v, truth, strict=True)]
    loss = losses(values)
    close(fmean(loss), result["brier"], "Wrong Brier")
    check(hits(values) == result["hits"], "Wrong hit count")
    passed = weight > 0
    for (name, alternative), r in zip(controls.items(), result["controls"], strict=True):
        check(r["control"] == name and r["hits"] == hits(alternative), "Unpaired scores")
        for a, b in zip(alternative, detail["alternatives"][name], strict=True):
            close(a, b, "Wrong control prediction")
        errors = losses(alternative)
        close(fmean(errors), r["brier"], "Wrong control score")
        gains = [a-b for a, b in zip(errors, loss, strict=True)]
        bound = lower(gains)
        close(bound, r["lower"], "Different simultaneous bound")
        close(fmean(gains), r["gain"], "Different paired improvement")
        passed &= fmean(gains) > .01 and bound > 0
    check(passed == result["pass"], "Comparison classification differs")


def verify():
    check(sha((WEB / "docs/FUTURES_ACCOUNTS.md").read_bytes()) == POLICY, "Changed study")
    original = json.loads(private(WORK / "inputs.json", INPUTS))
    comparison = json.loads(private(WORK / "comparison.json", COMPARISON))
    details = json.loads(private(WORK / "predictions.json", PREDICTIONS))
    check(original["manifest"] == comparison["manifest"], "Different feature manifest")
    days = support["trading_days"]("2022-01-03", "2026-11-02")
    used = calendar(days, original["rows"])
    prices = DATA / "private-technical-momentum"
    reference = json.loads(private(prices / "prelaunch-technical-momentum-volatility-v1.json", SRC["CONTROL"]))
    check(reference["before"] == support["CUTOFF"], "Different first live issue")
    for i, (fund, detail, result) in enumerate(zip(funds, details, comparison["results"], strict=True)):
        series = SRC["domestic"](prices, reference["cohorts"][i], fund, days)
        check(fund == result["fund"] == detail["fund"] and
              comparison["prices"][i] == {"fund": fund, "hash": support["js_hash"](series)}, "Price mismatch")
        check(result["split"] == {"train": 117, "validation": 39, "test": 39,
              "trainEnds": series[used[116][0]]["closeAt"], "testStarts": clock(days[used[156][0]], 8, 0, ny),
              "testEnds": series[used[-1][0]]["closeAt"]}, "Wrong split")
        check(result["ties"] == sum(series[k]["open"] == series[k]["close"] for k, _ in used), "Wrong ties")
        score([(v[i], int(series[k]["close"] > series[k]["open"])) for k, v in used], detail, result)
        print(fund, "verified 195 labels, 39 final predictions and all three controls", flush=True)
    print("Verified 975 labels, 195 final predictions and all 15 simultaneous bounds.")


if __name__ == "__main__":
    verify()
