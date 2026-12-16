"""Compare an already saved single-provider series to ETFIQ. No live calls or outcome files."""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal as D
from fractions import Fraction as F
from importlib import import_module
import json
from math import prod
from pathlib import Path
import sys

close = import_module("verify-closing-inputs")
earlier = import_module("verify-december-prices")
review = import_module("verify-etfiq-returns")
check = close.check
HISTORY = "196f5372af76f20cb2fc0443c87f1118ba568423f89e5caa52c59a804944e6e4"
METHOD = "private-split-cash-month-v1"


def dates(end):
    check(close.FIRST <= end <= close.LAST and close.full(end) < datetime.now(timezone.utc))
    boundary = end - timedelta(days=30)
    days = [end]
    while days[-1] > boundary:
        last = days[-1]
        if last <= earlier.END:
            previous = earlier.DAYS[earlier.DAYS.index(last.isoformat()) - 1]
            days.append(date.fromisoformat(previous))
        else:
            days.append(close.prior(last))
        check(len(days) <= 25 and days[-1] < last)
    return [d.isoformat() for d in reversed(days)]


def exact(values, payments):
    """Apply corporate actions backwards using rational prices, then compound."""
    check(2 <= len(values) == len(payments))
    prices = list(map(F, values))
    check(all(p > 0 for p in prices))
    for i in range(len(prices)-1, 0, -1):
        amount = F(payments[i])
        previous = F(values[i-1])
        check(0 <= amount < previous)
        if amount:
            factor = (previous - amount) / previous
            for j in range(i):
                prices[j] *= factor
    moves = [b/a - 1 for a, b in zip(prices, prices[1:])]
    check(all(abs(m) < F(1, 2) for m in moves))
    return [(prod(1 + multiple*r for r in moves)-1)*100 for multiple in (1, 2, -2)]


def compare(row, days, tape, cash):
    check(list(tape) == days and set(cash) <= set(days))
    series = [(tape[d], cash.get(d, D(0))) for d in days]
    outcome = review.compare(row, days, series)
    values = [v[3] for v, _ in series]
    for raw in [False, True]:
        ratios = exact(values, [0 if raw else amount for _, amount in series])
        for k, (v, r) in enumerate(zip(review.calculate(series, raw), ratios)):
            check(abs(F(v)-r) < F(1, 10**39))
            ref = F(str(row[("benchmark", "long", "inverse")[k]]))
            gap = abs(ref-r)*100
            hundredths = int(gap*100+F(1, 2))
            check(hundredths/100 == outcome["withoutCashBp" if raw else "errorBp"][k])
            if not raw:
                check((gap < F(1, 200)) == outcome["matched"][k])
    return dict(fund=row["fund"], **outcome)


def basis_conflicts(raw, split, days):
    return [dict(day=d, field=k) for d in days for i, k in enumerate(("open", "close"))
            if raw[d][i] != split[d][i]]


def prior_records(wanted):
    old = [day for day in wanted if day <= str(earlier.END)]
    if not old:
        return {}, {}, {}
    check(old == earlier.DAYS[-len(old):] and earlier.verify()["sha256"] == HISTORY)
    doc = earlier.packet(earlier.FOLDER / "report.json")
    plan = json.loads(Path(__file__).with_name("december-etf-source-review.json").read_bytes())
    check(earlier.digest(doc) == HISTORY)
    cutoff = earlier.stamp(plan["chosenAt"])
    prices, actions, conflicts = {}, {}, {}
    for fund, part in zip(review.SYMBOLS, doc["checked"], strict=True):
        proof = part["proof"]
        native = earlier.kibot(fund, "raw", proof["original"], cutoff)
        split = earlier.kibot(fund, "splits", proof["split"], cutoff)
        check(part["result"]["fund"] == fund)
        if gaps := basis_conflicts(native, split, old):
            conflicts[fund] = gaps
        prices[fund] = {d: (*native[d], None, native[d][1]) for d in old}
        events = earlier.actions(fund, proof, cutoff)
        actions[fund] = {d: events[d] for d in old if d in events}
    return prices, actions, conflicts


def replay(text, as_of, ref, calendar):
    at = close.issuer.instant(as_of)
    check(at <= datetime.now(timezone.utc))
    days = dates(date.fromisoformat(text))
    check(days == calendar and text == days[-1])
    saved = review.sealed(review.PRIVATE / "private-research/etfiq-reset-check-v1" / (text+".json"), "data")
    comparisons = saved["data"]["series"]
    check(ref == saved["sha256"] and comparisons["from"] == days[0] and comparisons["through"] == text and
          tuple(r["fund"] for r in comparisons["rows"]) == review.SYMBOLS)
    current = [d for d in days if d > str(earlier.END)]
    tasks = close.STUDY / "pending-controls"
    missing = []
    for d in current:
        path = tasks / (d+".json")
        if not path.exists() or close.issuer.instant(close.packet(path)["body"]["checkedAt"]) > at:
            missing.append(d)
    result = dict(method=METHOD, reference=ref, through=text, missing=missing, checks=[])
    if missing:
        return result
    prices, actions, conflicts = prior_records(days)
    source = close.STUDY / "sources"
    for day in current:
        when = date.fromisoformat(day)
        verified = close.verify(day)
        study = close.packet(tasks / (day+".json"))
        cutoff = close.issuer.instant(study["body"]["checkedAt"])
        check(close.seal(study["body"]) == verified["sha256"] and cutoff <= at)
        for fund in review.SYMBOLS:
            pair = close.pair(source, when, fund, cutoff)
            original = close.packet(source / day / (fund+"-kibot.json"))
            check(original["sha256"] == pair["raw"]["sha256"] ==
                  close.sha256(original["csv"].encode()).hexdigest())
            op, end = close.prices(original["csv"], when)
            prices.setdefault(fund, {})[day] = (op, None, None, end)
            history, ex, _ = close.distributions(source, when, fund, cutoff)
            if ex:
                actions.setdefault(fund, {})[day] = ex[1]
            events = {r["session"]: D(str(r["amount"])) for r in history["cashHistory"]
                      if days[0] <= r["session"] <= day}
            check(events == actions.setdefault(fund, {}))
    for row in comparisons["rows"]:
        fund = row["fund"]
        if fund in conflicts:
            result["checks"].append(dict(fund=fund, conflicts=conflicts[fund]))
        else:
            result["checks"].append(compare(row, days, prices[fund], actions[fund]))
    return result


if __name__ == "__main__":
    try:
        last, at, hash_id, *calendar = sys.argv[1:]
        print(json.dumps(replay(last, at, hash_id, calendar), separators=(",", ":"), allow_nan=False))
    except (ValueError, TypeError, KeyError, IndexError, ArithmeticError, OSError, AssertionError):
        sys.exit("The owner-only price comparison needs a check of the original files.")
