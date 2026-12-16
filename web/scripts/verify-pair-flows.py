"""Offline replay from SEC filings, ETFIQ's computed observations and prelaunch ETF controls."""
from collections import Counter
import hashlib
from html import unescape
import json
from pathlib import Path
import re
import runpy
from statistics import fmean

C = runpy.run_path(str(Path(__file__).with_name("verify-confluence.py")))
WEB, DATA, MODEL, SOURCE, FUNDS, check, sha, support, private, close, get = (
    C[k] for k in ("WEB", "DATA", "MODEL", "SOURCE", "funds", "check", "sha", "support", "private", "close", "get"))
WORK = DATA / "private-research/pair-flows-v1"
PLAN = "54c3f7cad3ad8f8f451da815546a6895e8e18fb91e253793056de8ea914d99c2"
MASK = 2**32-1
METHOD = "etfiq-pairs-prior-session-body-v1"


def original(name):
    doc = get(WORK / "issuer" / (name + ".json"))
    check(sha(doc["record"].encode()) == doc["sha256"], "Original changed")
    return doc["record"]


def load():
    plan = (WEB / "scripts/pair-flow-plan.json").read_bytes()
    check(sha(plan) == "560ef721e93edfbd7402cfddaa82e580b1dd61efa17f31bc057345bcd0bf9ac6" and
          sha((WEB / "docs/OPPOSING_FUND_FLOWS.md").read_bytes()) == PLAN, "Different policies")
    policy = json.loads(plan)
    sec = json.loads(original("mapping"))["data"]
    docs = json.loads(original("issuer-reports"))["filings"]["recent"]
    packet = get(WORK / "captures/prelaunch.json", "69321496b0c382b06993d616deeae01cd542dc2b7094f5d7037987573a1a1027")
    check(packet["sha256"] == support["js_hash"](packet["data"]), "Projection changed")
    pairs = packet["data"]["series"]
    check(len(pairs) == 15, "Incomplete set")
    result = {}
    for i, pair in enumerate(policy["pairs"]):
        for j, label in enumerate(("fund", "long", "inverse")):
            ticker = pair["fund"] if not j else pair[label]["ticker"]
            item = pairs[i*3 + j]
            check(item["ticker"] == ticker and item["url"] == policy["source"]+ticker.lower()+".json",
                  "Unexpected symbol")
            if j:
                leg = pair[label]
                check([1174610, item["series"], leg["shareClass"], ticker] in sec and item["series"] == leg["series"],
                      "Unmatched SEC series")
                k = docs["accessionNumber"].index(leg["accession"])
                check(docs["filingDate"][k] == policy["issuerFilingDay"] and docs["form"][k] == "497K" and
                      docs["primaryDocument"][k] == leg["doc"], "Wrong prospectus")
                text = " ".join(unescape(re.sub("<[^>]+>", " ", original(ticker))).split())
                mult = "(2x)" if j == 1 else "the inverse (-2x) of"
                check(ticker in text and "two times "+mult+" the daily performance of the "+pair["benchmark"] in text,
                      "Unmatched daily target")
            rows = item["daily"]
            result[ticker] = {}
            navs = Counter(r["navDate"] for r in rows)
            for row in rows:
                amount = row["flow"]
                check(row["src"] in ("history", "capture") and row["house"] == item["issuer"] and
                      (row.get("countDate") == row["navDate"] if j else "countDate" not in row), "Count date changed")
                if (type(amount) is not int or row.get("status", "ok") != "ok" or row.get("why") or
                        row.get("spanDays", 1) != 1 or "heartbeat" in row or "split" in row or
                        any(row.get(x, False) is not False for x in ("held", "spans", "spansSessions")) or
                        navs[row["navDate"]] != 1):
                    continue
                key = (row["navDate"], row["d"])
                check(key not in result[ticker], "Repeated flow day")
                result[ticker][key] = amount
    return result


def sample_difference(xs, seed):
    # Match the existing 5-day circular bootstrap from independent Python arithmetic.
    state = int.from_bytes(hashlib.sha256(seed.encode()).digest()[:4], "little")
    samples = []
    avg = sum(xs)/100
    exceeded = 0
    for _ in range(19999):
        total = 0.
        for _ in range(20):
            state = (state + 0x6d2b79f5) & MASK
            v = (state ^ state >> 15) * (1 | state) & MASK
            v = (v ^ (v + (v ^ v >> 7) * (61 | v))) & MASK
            start = ((v ^ v >> 14)*100) >> 32
            for j in range(5):
                total += xs[(start+j) % 100]
        value = total / 100
        samples.append(value)
        exceeded += value-avg >= avg
    samples.sort()
    return avg, 2*avg-samples[19498], 2*avg-samples[499], (1+exceeded)/20000


def check_addition(ticker, data, expected, predictions, method, plan, *, train, start, width, control, penalty):
    """Independent probability and block checks on a fixed 100-date screen."""
    truth = [v for _, v in data[start:]]
    def match(columns, label):
        rows = [(xs[:columns], y) for xs, y in data]
        fits = []
        for ridge in C["PENALTIES"]:
            model = MODEL["fit"](rows[:train], ridge)
            fits.append((fmean(MODEL["losses"](model, rows[train:start])), ridge, model))
        _, ridge, fit = min(fits)
        check(expected[label] == ridge, "Wrong validation selection")
        if columns == width:
            close(fit[0][-1], expected["weight"], "Wrong added coefficient")
        return [MODEL["probability"](fit, x) for x, _ in rows[start:]]
    estimated = {"combined": match(width, "penalty"), control: match(width-1, penalty),
                 "prevalence": [fmean(y for _, y in data[:train])]*100, "coin": [.5]*100}
    check(ticker == expected["fund"] and len(data) == start+100 and set(estimated) == set(predictions), "Wrong trial")
    passed = expected["weight"] > 0
    for i, (key, values) in enumerate(estimated.items()):
        for a, b in zip(values, predictions[key], strict=True):
            close(a, b, "Prediction differs")
        errors = [(p-y)**2 for p, y in zip(values, truth, strict=True)]
        shown = expected["comparisons"][i-1] if i else expected
        close(shown["brier"], fmean(errors), "Brier score differs")
        check(shown["hits"] == sum((p>.5) == y for p, y in zip(values, truth)), "Direction count differs")
        if not i:
            combined = errors
            continue
        check(shown["control"] == key and shown["resamples"] == 19999 and shown["blockLength"] == 5, "Wrong control")
        gain, lo, hi, p = sample_difference([x-y for x, y in zip(errors, combined)], ":".join((method, plan, ticker, key)))
        for a, b in zip([gain, lo, hi, p], [shown["meanImprovement"], *shown["interval95"], shown["pValue"]], strict=True):
            close(a, b, "Paired model check differs")
        passed &= gain > .01 and lo > 0 and p <= .01 / 15
    check(passed == expected["pass"], "Incorrect screen")
    return int(passed)


def evaluate(ticker, data, expected, predictions):
    return check_addition(ticker, data, expected, predictions, METHOD, PLAN, train=200,
                          start=260, width=2, control="prior", penalty="priorPenalty")


def verify():
    sources = load()
    record = get(WORK / "comparison.json", "e7fda9df36a8012114d6ef7c66cc7342b595d09be6c402a60f1423ae21bd905d")["report"]
    s = record["summary"]
    days = support["trading_days"]("2022-01-03", "2026-11-02")
    counts = dict(possible=0, ordinary=0, original=0, alternate=0)
    selected, dates = [], []
    gaps = dict.fromkeys(sources, 0)
    for i, day in enumerate(days):
        if str(day) < "2025-05-06":
            continue
        counts["possible"] += 1
        if any(support["market_close"](d) != 16 for d in days[i-3:i+1]):
            continue
        counts["ordinary"] += 1
        nav, eff, prev, target = map(str, days[i-3:i+1])
        values = []
        for ticker, table in sources.items():
            x = table.get((nav, eff))
            gaps[ticker] += x is None
            if ticker not in FUNDS:
                values.append(x)
        counts["original"] += all((nav, eff) in table for table in sources.values())
        if None not in values:
            dates.append([nav, eff, prev, target])
            selected.append((i, values))
            counts["alternate"] += 1
    check(dates == record["dates"] and counts == s["counts"] and counts["alternate"] == 360 and s["gaps"] == gaps and
          s["plan"] == PLAN and s["originalScore"] is None and s["method"] == METHOD and not s["promoted"],
          "Coverage changed")
    directory = DATA / "private-technical-momentum"
    reference = get(directory / "prelaunch-technical-momentum-volatility-v1.json", SOURCE["CONTROL"])
    passed = 0
    for k, ticker in enumerate(FUNDS):
        bars = SOURCE["domestic"](directory, reference["cohorts"][k], ticker, days)
        check(record["priceControls"][k] == support["js_hash"](bars), "Changed price controls")
        pairs = []
        for i, vector in selected:
            a, b = vector[2*k:2*k+2]
            yesterday, today = bars[i-1:i+1]
            delta = yesterday["close"]-yesterday["open"]
            pairs.append(([(delta > 0)-(delta < 0), (a-b)/(abs(a)+abs(b) or 1)], int(today["close"] > today["open"])))
        passed += evaluate(ticker, pairs, s["results"][k], record["predictions"][k])
    check(passed == s["passed"], "Qualification count differs")
    print(json.dumps(dict(funds=5, prospectuses=10, sharedDates=len(selected), modelPredictions=500,
                          comparisons=15, passed=passed, promoted=False)))


if __name__ == "__main__":
    verify()
