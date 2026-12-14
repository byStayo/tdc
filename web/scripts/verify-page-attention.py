"""Independent offline check of the Wikimedia comparison. No production files are written."""
import datetime as dt
import json
import math
from pathlib import Path
import runpy

WEB = Path(__file__).resolve().parents[1]
REF = runpy.run_path(str(WEB / "scripts/verify-international-funds.py"))
OPS = REF["support"]
check, private, sha, fit = (OPS[k] for k in ("check", "private", "sha", "fit"))
ROOT = WEB / ".consensus/private-research/page-attention-v1"
FUNDS = ["SPY", "QQQ", "IWM", "DIA", "TLT"]
POLICY = "a5d0e487e2313ae61c433ebddf425fd891d321b31420fd7be6e312c2673b1d63"
DAILY = "268eb12a968f411fff5df7e452aefe89edc1d1f53a909c41405cb383a6676863"
MONTHLY = "2d3ffd59b21d49efe1eec23d23ce605d1ad6ffa8e38d9c57a2fe0497891a83c8"


def near(a, b):
    check(math.isclose(a, b, rel_tol=0, abs_tol=1e-12), "Different attention or loss")


def rebuild(days):
    originals = json.loads(private(ROOT / "originals.json"))
    panel = json.loads(private(ROOT / "panel.json"))
    check(panel["policy"] == POLICY == sha((WEB / "docs/PAGE_ATTENTION_STUDY.md").read_bytes()), "Policy differs")
    check(panel["full"] == list(map(str, days)) and panel["inputs"] == [DAILY, MONTHLY], "Period differs")
    series = {}
    for kind, pinned in (("daily", DAILY), ("monthly", MONTHLY)):
        raw = originals[kind]["raw"]
        check(sha(raw.encode()) == pinned == originals[kind]["sha256"], "Original response differs")
        entries = json.loads(raw)["items"]
        series[kind] = {dt.datetime.strptime(item["timestamp"], "%Y%m%d00").date(): item["views"] for item in entries}
        check(len(series[kind]) == len(entries) == (1796 if kind == "daily" else 59), "Missing days or months")
    history = series["daily"]
    for date, count in series["monthly"].items():
        check(sum(n for d, n in history.items() if d.replace(day=1) == date) == count, "Month differs")
    values = []
    for entry, item in zip(days[5:], panel["rows"], strict=True):
        through = entry - dt.timedelta(days=2)
        check(str(entry) == item["session"] and str(through) == item["through"], "Wrong lag")
        trailing = [history[through - dt.timedelta(days=i)] for i in range(35)]
        ratio = math.log(sum(trailing[:7])/7) - math.log(sum(trailing[7:])/28)
        near(ratio, item["logChange"])
        values.append(ratio)
    return values


def compare(fund, prices, values, expected):
    n = len(values)
    returns = [math.log(bar["close"]/bar["open"]) for bar in prices]
    rows = []
    for i, ratio in enumerate(values, start=5):
        past = returns[i-5:i]
        attention = ratio if fund == "TLT" else -ratio
        rows.append({"features": [past[-1], sum(past)/5, sum(map(abs, past))/5, attention],
                     "up": int(returns[i] > 0)})
    a, b = 3*n//5, 4*n//5
    train, validation, test = rows[:a], rows[a:b], rows[b:]
    check([expected[k] for k in ("train", "validation", "test")] == [a, b-a, n-b], "Changed split")
    check(expected["firstTest"][:10] == prices[b+5]["session"] and
          expected["lastTest"][:10] == prices[-1]["session"], "Changed test dates")
    check(returns[5:].count(0) == expected["ties"], "Different ties")
    model, candidate = fit(4, train, validation, test)
    _, reference = fit(3, train, validation, test)
    check((model["weights"][-1] > 0) == expected["positive"], "Different signed contribution")
    truth = [row["up"] for row in test]
    base = sum(r["up"] for r in train)/a
    predictions = [candidate, reference, [base]*len(test), [0.5]*len(test)]
    losses = [sum((x-y)**2 for x, y in zip(p, truth, strict=True))/len(test) for p in predictions]
    hits = [sum((x > 0.5) == y for x, y in zip(p, truth, strict=True)) for p in predictions[:3]]
    check(hits == [expected[k] for k in ("correct", "priceCorrect", "prevalenceCorrect")], "Different calls")
    near(losses[0], expected["brier"])
    for control, loss in zip(expected["controls"], losses[1:], strict=True):
        near(loss, control["brier"])
        near(loss-losses[0], control["meanImprovement"])
    # A negative signed coefficient and worse error already rule out each lead.
    # The TypeScript replay verifies the full block resampling independently of this check.
    check(model["weights"][-1] < 0 and losses[1] < losses[0] and not expected["replicationLead"], "Revisit decision")
    return hits


def verify():
    base = WEB / ".consensus/private-technical-momentum"
    record = json.loads(private(base / "prelaunch-technical-momentum-volatility-v1.json", REF["CONTROL"]))
    sessions = OPS["trading_days"]("2022-01-03", "2026-11-02")
    days = [d for d in sessions if OPS["market_close"](d) == 16]
    check(len(sessions) == 1213 and len(days) == 1204 and record["before"] == OPS["CUTOFF"], "Wrong clock")
    values = rebuild(days)
    result = json.loads(private(ROOT / "result.json"))
    check(result["policy"] == POLICY and result["asIssued"] == 0 and result["promoted"] is False, "Study flags")
    scores = []
    for fund, expected in zip(FUNDS, result["results"], strict=True):
        control, = [c for c in record["cohorts"] if c["instrument"] == fund]
        check(expected["fund"] == fund, "Fund mismatch")
        prices = REF["domestic"](base, control, fund, sessions)
        full = [bar for bar, d in zip(prices, sessions, strict=True) if OPS["market_close"](d) == 16]
        scores.append(compare(fund, full, values, expected))
    return {"verifiedDays": 1796, "months": 59, "rawSplitPairs": len(sessions)*len(FUNDS),
            "commonDates": len(values), "fits": 10, "testPredictions": len(FUNDS)*240,
            "correct": list(map(sum, zip(*scores))), "production": False}


if __name__ == "__main__":
    print(json.dumps(verify()))
