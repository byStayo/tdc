"""Check both SentiSense deliveries and reconstruct every prelaunch ETF result offline."""
import json
import runpy
from hashlib import sha256
from pathlib import Path
from statistics import fmean

SCRIPTS = Path(__file__).resolve().parent
DATA = SCRIPTS.parent / ".consensus"
PRICE = DATA / "private-technical-momentum"
DELTA = DATA / "private-fund-option-delta/v1"
OPTIONS = DATA / "private-sentisense"
REPLAY = runpy.run_path(str(SCRIPTS / "verify-international-funds.py"))
FIT = runpy.run_path(str(SCRIPTS / "verify-g17-manufacturing.py"))
check, private, clock, ny = (REPLAY[k] for k in ("check", "private", "clock", "ny"))
ROSTER = "e85ceb2e39dbe952d20678a39dd1396ac46f63bb66ae6157eaaa97d3c2e3c219"
RESULT = "c19ff3d1a41899fc169979b95e9cab81139297883f62e9682b9b2047a7dcf122"
POLICY = "c0507a575e99b742e2ebc3764c0146557f4a8524caf196490132016f7c58331e"


def sealed_rows(symbol, receipt, original):
    old, = OPTIONS.glob(symbol + "-20261118T??????Z.json")
    source = json.loads(private(old, receipt["november"][symbol]))
    second = json.loads(original["text"])
    check(sha256(original["text"].encode()).hexdigest() == original["sha256"] and
          source["capturedAt"][:10] == "2026-11-18" and original["symbol"] == symbol and
          source["data"]["ticker"] == symbol == second["data"]["ticker"], "Delivery mismatch")

    def values(records):
        labels = ("callOi", "putOi", "netDelta", "contracts")
        dates = [row["date"] for row in records]
        check(len(dates) == 252 and dates == sorted(set(dates)), "Duplicated option date")
        return {row["date"]: tuple(row[k] for k in labels)
                for row in records if row["date"] <= "2026-11-02"}

    older, newer = map(values, (source["data"]["series"], second["data"]["series"]))
    check(len(newer) == 224 and all(older.get(day) == v for day, v in newer.items()), "Revised exposure history")
    return newer


def features(days, options, group):
    output = []
    for i, day in enumerate(days):
        if str(day) < "2025-12-11" or REPLAY["market_close"](day) != 16:
            continue
        window = [str(days[i-5-n]) for n in range(21)]
        if not set(window).issubset(options):
            continue
        def rank(index):
            def ratio(d):
                c, p, net, count = options[d]
                check(min(c, p, count) > 0, "Missing contract or interest field")
                return (c, p, net)[index] / (c + p)
            now = ratio(window[0])
            history = [ratio(d) for d in window[1:]]
            return (sum(x < now for x in history) + .5 * history.count(now)) / 10 - 1
        pair = [rank(0), rank(2)]
        row = group["rows"][len(output)]
        check(row["day"] == str(day) and row["source"] == window[0] and
              row["issuedAt"] == clock(day, 8, 0, ny) and row["closeAt"] == clock(day, 16, 0, ny)
              and all(abs(x-y) < 1e-14 for x, y in zip(pair, row["features"], strict=True)), "Wrong input or time")
        output.append((i, pair))
    check(len(output) == len(group["rows"]), "Unmatched exposure roster")
    return output


def verify_limits(losses, saved):
    n = len(losses)
    samples = [[], [], []]
    state = 20261213
    # Recreate overlapping blocks by selecting whole sequences of indices.
    for _ in range(161999):
        indices = []
        while len(indices) < n:
            state = (state * 1664525 + 1013904223) % (2**32)
            start = state * (n-2) // (2**32)
            indices.extend((start, start+1, start+2))
        for j, column in enumerate(samples):
            column.append(sum(losses[t][j] for t in indices[:n]) / n)
    passed = True
    for j, column in enumerate(samples):
        mean = fmean(x[j] for x in losses)
        lower = sorted(column)[3]
        check(abs(lower - saved[j]["correctedLower"]) < 1e-11 and
              abs(mean - saved[j]["mean"]) < 1e-11, "Loss interval mismatch")
        passed = passed and lower > 0 and mean > .01
    return passed


def compare(rows, expected, group):
    n = len(rows)
    i, j = int(n*.6), int(n*.8)
    for receipt in (group, expected):
        check([receipt[k] for k in ("train", "validation", "test")] == [i, j-i, n-j], "Different test dates")
    control = [([x[0]], y) for x, y in rows]
    model = FIT["best"](rows[:i], rows[i:j])
    baseline = FIT["best"](control[:i], control[i:j])
    losses = FIT["losses"](model, rows[j:])
    single = FIT["losses"](baseline, control[j:])
    rate = fmean(y for _, y in rows[:i])
    prior = [(y - rate)**2 for _, y in rows[j:]]
    scores = dict(combined=fmean(losses), control=fmean(single), coin=.25,
                  trainingBase=fmean(prior), coefficient=model[0][1])
    check(all(abs(v - expected[k]) < 1e-11 for k, v in scores.items()), "Independent score mismatch")
    good = verify_limits([(a-z, b-z, .25-z) for a, b, z in zip(single, prior, losses, strict=True)],
                         expected["uncertainty"])
    check((good and model[0][1] > 0) == expected["passed"], "Research decision mismatch")
    return n-j


def verify():
    record = json.loads(private(DELTA / "roster.json", ROSTER))["record"]
    report = json.loads(private(DELTA / "comparison.json", RESULT))
    check(sha256((SCRIPTS.parent / "docs/FUND_OPTION_DELTA_STUDY.md").read_bytes()).hexdigest() ==
          POLICY == report["policy"] == record["policy"], "Study policy mismatch")
    window = json.loads(private(OPTIONS / "option-windows-v1/2026-12-11.json"))
    check(window["sha256"] == record["native"], "Wrong comparison delivery")
    dates = REPLAY["support"]["trading_days"]("2022-01-03", "2026-11-02")
    index = json.loads(private(PRICE / "prelaunch-technical-momentum-volatility-v1.json", REPLAY["CONTROL"]))
    check(len(dates) == 1213 and index["before"] == record["boundary"] == REPLAY["support"]["CUTOFF"],
          "Unexpected historical price period")
    for i, fund in enumerate(REPLAY["FUNDS"]):
        group = record["cohorts"][i]
        result = report["comparisons"][i]
        check(fund == group["fund"] == result["fund"], "Changed fund")
        options = sealed_rows(fund, record, window["packet"]["originals"][i])
        selected = features(dates, options, group)
        prices = REPLAY["domestic"](PRICE, index["cohorts"][i], fund, dates)
        check(REPLAY["js_hash"](prices) == result["priceHash"], "Changed price control")
        rows = [(x, int(prices[k]["close"] > prices[k]["open"])) for k, x in selected]
        size = compare(rows, result, group)
        print(f"{fund} verified {len(rows)} pairs, {size} test dates, three scores and bounds", flush=True)


if __name__ == "__main__":
    verify()
