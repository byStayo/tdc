"""Offline independent replay of the registered ETFIQ RSI study. Reads no live outcomes."""
import json
import math
import re
import runpy
from pathlib import Path

WEB = Path(__file__).resolve().parents[1]
utils = runpy.run_path(str(WEB / "scripts/verify-international-funds.py"))
check, private, sha, js_hash = (utils[k] for k in ("check", "private", "sha", "js_hash"))
FUNDS = ("SPY", "QQQ", "IWM", "DIA", "TLT")
METHOD = "df03c5094f00ae55fbbd39535595331ecc724347f026e2c32d9583d0f2e4d899"
CONTROL = "23a67560fef0f4708a2a97c89591012278d380cebd41f62df7b99e92a15d044c"
SOURCE = "46bde57f1df321fd2830ec4b3bf866655352dd438f2a1d9953144bf24a61f55b"
CAPTURE = "ae10face4f4f790825ddc9d6b4353bab47e532e17c1242402adfa8f812c1ca4b"
SCORE = "c29d7cad7b558b630f65dd94420d48ac18c8d5d71926fd8b22d13eb0619271f7"


def samples():
    # Offsets in 0..121 select 12 full blocks and a final two-day block.
    state = 20261215
    for _ in range(50_000):
        starts = []
        for _ in range(13):
            state = (1664525 * state + 1013904223) % 2**32
            starts.append((state * 122) // 2**32)
        yield starts


def lower_limits(test, consensus, draws):
    # Compute the sums of the paired advantages for every possible circular start once.
    gains = [(1, int((x["decision"] > 0) == x["up"]) - int(consensus == x["up"]),
              int((x["decision"] > 0) == x["up"]) - int(x["up"]))
             if x["decision"] else (0, 0, 0) for x in test]
    circular = gains * 2

    def blocks(width):
        return [tuple(map(sum, zip(*circular[i:i+width]))) for i in range(len(test))]

    whole, part = blocks(10), blocks(2)
    fixed, rising = [], []
    for starts in draws:
        count, a, b = part[starts[-1]]
        for i in starts[:-1]:
            n, c, d = whole[i]
            count += n
            a += c
            b += d
        fixed.append(a / count if count else -1)
        rising.append(b / count if count else -1)
    return {"fixed": sorted(fixed)[250], "alwaysUp": sorted(rising)[250]}


def evaluate(fund, bars, values, draws):
    check(len(values) == 252 and all(type(x) in (int, float) and math.isfinite(x) and
          0 <= x <= 100 for x in values), "Unexpected indicator window")
    start = next(i for i, x in enumerate(bars) if x["session"] == "2025-12-12")
    path = bars[start:]
    check(len(path) == 223 and path[1]["session"] == "2025-12-15" and path[-1]["session"] == "2026-11-02",
          "Unexpected price window")
    cases = []
    for i, bar in enumerate(path[1:]):
        check(path[i]["closeAt"] < bar["openAt"], "Prior reading unavailable before target")
        action = 1 if values[i] >= 55 else -1 if values[i] <= 45 else 0
        cases.append(dict(target=bar["session"], decision=action, up=bar["close"] > bar["open"],
                          tie=bar["close"] == bar["open"]))
    train, test = cases[:100], cases[100:]
    rises = sum(x["up"] for x in train)
    pick = rises > len(train) // 2
    decisions = [x for x in test if x["decision"]]
    higher = [x["up"] for x in decisions if x["decision"] == 1]
    lower = [x["up"] for x in decisions if x["decision"] == -1]
    limits = lower_limits(test, pick, draws)
    return dict(fund=fund, priceHash=js_hash(bars), pairHash=js_hash(cases),
                trainingRises=rises, firstTest=test[0]["target"], lastTest=test[-1]["target"],
                testDates=len(test), decided=len(decisions), skipped=len(test)-len(decisions),
                ties=sum(x["tie"] for x in test), higher=len(higher), lower=len(lower),
                higherCorrect=sum(higher), lowerCorrect=lower.count(False),
                correct=sum(higher)+lower.count(False), fixedCorrect=sum(x["up"] == pick for x in decisions),
                upCorrect=sum(x["up"] for x in decisions), lowerBounds=limits,
                researchPass=len(decisions) >= 60 and min(len(higher), len(lower)) >= 20 and min(limits.values()) > 0)


def main():
    check(sha((WEB / "docs/ETFIQ_TECHNICALS.md").read_bytes()) == METHOD, "Protocol changed")
    research = WEB / ".consensus/private-research"
    prices = WEB / ".consensus/private-technical-momentum"
    original = private(prices / "prelaunch-technical-momentum-volatility-v1.json",
                       "a84932843678688d749936b1952c41f215ca19c1cb8af751e194e54cdcfb4b65")
    ref = json.loads(original)
    # Preserve the original decimal spellings in the JavaScript price index.
    compact = re.sub(rb'("(?:[^"\\]|\\.)*")|\s+', rb'\1', original)
    check(sha(compact) == CONTROL and ref["before"] == "2026-11-03T06:28:30.460Z", "Price references changed")
    receipt = json.loads(private(research / "etfiq-daily-technical-v1/2026-12-14.json", CAPTURE))
    check(js_hash(receipt["data"]) == receipt["sha256"] == SOURCE and
          receipt["data"]["session"] == "2026-12-14", "Technical source changed")
    score = json.loads(private(research / "etfiq-rsi-v1/score.json", SCORE))
    calendar = utils["support"]["trading_days"]("2022-01-03", "2026-11-02")
    draws = list(samples())
    results = []
    for fund, cohort, reading in zip(FUNDS, ref["cohorts"], receipt["data"]["readings"], strict=True):
        check(reading["row"]["fund"] == fund, "Mismatched fund")
        bars = utils["domestic"](prices, cohort, fund, calendar)
        results.append(evaluate(fund, bars, reading["rsi"], draws))
    check(score == dict(method="etfiq-rsi-v1", protocol=METHOD, source=SOURCE,
                        controlHash=CONTROL, results=results), "Independent replay differs")
    print("Verified all 1,110 pairs, ten lower bounds and all decisions against the original inputs.")
    print({key: sum(row[key] for row in results) for key in
           ("decided", "skipped", "correct", "upCorrect", "fixedCorrect", "researchPass")})


if __name__ == "__main__":
    main()
