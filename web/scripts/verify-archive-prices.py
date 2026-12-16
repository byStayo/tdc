"""Second implementation of the first 28 sessions. No private outcomes or forecasts."""
import csv
from datetime import date, datetime, timedelta
from decimal import Decimal as D
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import sys
from zoneinfo import ZoneInfo

from issuer_corporate_actions import SYMBOLS, issuer_cash

if not __debug__:
    raise RuntimeError("Archive checks require enabled assertions")
BASE = Path(__file__).resolve().parents[1]
PRIVATE = BASE / ".consensus"
MARKET = PRIVATE / "private-market-history"
RESULT = PRIVATE / "private-research/archive-prices-v1"
NY = ZoneInfo("America/New_York")
START, END = date(2026, 11, 3), date(2026, 12, 11)
LENGTHS = {"daily": 1, "weekly": 5, "monthly": 21}
DATES = [day.isoformat() for n in range(39) if (day := START + timedelta(days=n)).weekday() < 5 and day != date(2026, 11, 26)]
SHORT = "2026-11-27"
SOURCE = runpy.run_path(str(Path(__file__).with_name("verify-december-prices.py")))
packet = SOURCE["packet"]
digest = SOURCE["digest"]
owner_bytes = SOURCE["owner_bytes"]


def old_kibot(fund, split):
    kind = "split-only" if split else "as-traded"
    if fund == "TLT":
        paths = []
        for day in DATES[:7]:
            suffix = "TLT-splits.json" if split else "TLT-kibot.json"
            first = PRIVATE / "private-kibot/sources" / day / suffix
            second = MARKET / "tlt-settlement/controls" / day / suffix
            paths.append(first if not split and first.exists() else second)
    else:
        paths = [MARKET / f"five-etf-qualification/{fund}-2026-10-30-2026-11-20-{kind}.json"]
    values = {}
    for path in paths:
        doc = packet(path)
        assert doc["symbol"] == fund and doc["source"] == "https://www.kibot.com/api/history-request.html"
        assert sha256(doc["csv"].encode()).hexdigest() == doc["sha256"]
        if fund == "TLT":
            assert doc["unadjusted"] == (not split) and bool(doc.get("splitAdjusted")) == split
            assert doc["first"] == doc["through"] == path.parent.name
        else:
            assert doc["basis"] == kind
        for day, o, high, low, c, vol in csv.reader(doc["csv"].splitlines()):
            day = datetime.strptime(day, "%m/%d/%Y").date().isoformat()
            if day in DATES[:7]:
                assert day not in values and int(vol) > 0
                assert 0 < D(low) <= min(D(o), D(c)) <= max(D(o), D(c)) <= D(high)
                values[day] = D(o), D(c)
    assert list(values) == DATES[:7]
    return values


def old_daily(fund, doc, split):
    if split:
        doc = packet(MARKET / f"listing-basis-v1/{fund}-2026-11-03-2026-11-11.json")
        assert doc["headers"]["x-bars-paid-remaining"] == "0" and doc["status"] == 200
        assert doc["source"].endswith(f"/{fund}/1d?start=2026-11-03&end=2026-11-11&feed=consolidated"
                                      "&hours=regular&adjust=splits&tz=exchange&limit=100&format=jsonl")
        raw = doc["raw"]
    else:
        raw = doc["text"]
    assert sha256(raw.encode()).hexdigest() == doc["sha256"]
    assert doc["headers"]["x-feed"] == "consolidated" and doc["headers"]["x-hours"] == "regular"
    result = {}
    for line in raw.splitlines():
        r = json.loads(line, parse_float=D)
        dt = datetime.fromisoformat(r["timestamp"].replace("Z", "+00:00")).astimezone(NY)
        day = dt.date().isoformat()
        if split or day in DATES[:7]:
            assert dt.time().isoformat() == "00:00:00" and day not in result
            assert r["symbol"] == fund and not r["is_gap"] and r["volume"] > 0
            assert 0 < r["low"] <= min(r["open"], r["close"]) <= max(r["open"], r["close"]) <= r["high"]
            result[day] = D(r["open"]), D(r["close"])
    assert list(result) == DATES[:7]
    return result


def direction(rows, window, cash):
    # Forward reinvestment equivalent of the model's backward price adjustment.
    exit_value = rows[window[-1]][1]
    for previous, current in zip(window, window[1:]):
        if current in cash:
            before = rows[previous][1]
            assert before > cash[current] > 0
            exit_value *= before / (before - cash[current])
    opening = rows[window[0]][0]
    return (exit_value > opening) - (exit_value < opening)


def source_tapes(fund, proof, preview, chosen):
    cash = SOURCE["actions"](fund, proof, chosen)
    original = owner_bytes(PRIVATE / f"private-firstrate/captures/{END}/issuer-{fund}.bin")
    assert {e["session"]: D(str(e["amount"])) for e in issuer_cash(fund, original, "2026-01-01")["cash"]
            if e["session"] in DATES} == cash
    doc = packet(MARKET / f"firstrate-actions/{fund}-2026-11-03-{'2026-11-11' if fund=='TLT' else '2026-11-20'}.json")
    c = doc["capture"]
    assert doc["sha256"] == digest(c) and c["sha256"] == sha256(c["raw"].encode()).hexdigest()
    assert not any(json.loads(line)["ex_date"] in DATES[:7] for line in c["raw"].splitlines())
    a, b = [], []
    for split, basis, pin in ((False, "raw", "original"), (True, "splits", "split")):
        a.append({**old_kibot(fund, split), **SOURCE["kibot"](fund, basis, proof[pin], chosen)})
        b.append({**old_daily(fund, preview, split), **SOURCE["daily"](fund, preview, proof, chosen, split)})
    assert all(list(tape) == DATES for tape in a+b)
    return a, b, cash


def checks(fund, proof, preview, chosen):
    a, b, cash = source_tapes(fund, proof, preview, chosen)
    invalid = set()
    verified = 0
    for i, day in enumerate(DATES):
        o, c = a[0][day]
        x, y = b[0][day]
        if (a[1][day] != (o, c) or b[1][day] != (x, y) or 10000*abs(o-x) > 3*x or 10000*abs(c-y) > 15*y
                or direction(a[0], [day], cash) != direction(b[0], [day], cash)):
            invalid.add(day)
        if day in cash:
            p = DATES[i-1]
            if i and p != SHORT and p not in invalid and 2*abs(a[0][p][1]-b[0][p][1]) < cash[day]:
                verified += 1
            else:
                invalid.add(day)
    def compare(window):
        same = direction(a[0], window, cash) == direction(b[0], window, cash)
        return same, same and invalid.isdisjoint(window)
    return invalid, verified, compare


def tally(results):
    return dict(elapsed=len(results), approved=sum(r[0] for r in results),
                sameDirection=sum(r[1] for r in results), within=sum(r[2] for r in results),
                unresolved=sum(not r[0] for r in results),
                unresolvedWithin=sum(not r[0] and r[2] for r in results),
                unresolvedAuction=sum(not r[0] and r[3] for r in results))


def verify(h=None):
    assert len(DATES) == 28 and DATES[7:] == SOURCE["DAYS"] and DATES[-1] == END.isoformat()
    if h is None:
        h = packet(RESULT / "verified.json")["sha256"]
    assert re.fullmatch("[0-9a-f]{64}", h)
    report = packet(RESULT / (h + ".json"))
    assert digest(report) == h and report["method"] == "archive-regular-price-review-v1"
    original = packet(SOURCE["FOLDER"] / "report.json")
    chosen = SOURCE["stamp"]("2026-12-13T03:30:48.000Z")
    deliveries = packet(MARKET / f"free-regular-daily-v1/{END}.json")["packet"]["deliveries"]
    public = BASE / "public/consensus"
    issues = json.loads((public / "index.json").read_bytes())[:62]
    eligible = packet(RESULT / "reviewed-identities.json")
    assert digest(issues) == "65c10c72030607d84658faeaeb72d33710273240f761271c275d417c92322f3a"
    assert digest(eligible) == "8872ba99c9718823521a65e9f67495c0ba8e44674d0164febc13782d532846ef"
    live = json.loads((public / "outcomes.json").read_bytes())
    assert all(r in live for r in eligible)
    assert all(set(r) == {"instrument","snapshotId","engineVersion","horizon"} for r in eligible)
    accepted = {(r["instrument"], r["snapshotId"], r["engineVersion"], r["horizon"]) for r in eligible}
    assert len(accepted) == len(eligible)
    clock = [datetime.fromisoformat(d + "T09:30").replace(tzinfo=NY) for d in DATES]
    rows = []
    for i, fund in enumerate(SYMBOLS):
        invalid, verified, compare = checks(fund, original["checked"][i]["proof"], deliveries[i], chosen)
        observed = report["sources"][i]
        assert observed["fund"] == fund and observed["checked"] == 28
        assert {e["session"] for e in observed["exceptions"]} == invalid
        assert observed["cashVerified"] == verified and observed["withinLimits"] == 28-len(invalid)
        for horizon, length in LENGTHS.items():
            targets, unique = [], {}
            for issue in issues:
                when = SOURCE["stamp"](issue["issuedAt"])
                entry = sum(t <= when for t in clock)
                window = DATES[entry:entry+length]
                if len(window) == length:
                    confirmed = (fund, issue["id"], issue["engineVersion"], horizon) in accepted
                    row = (confirmed, *compare(window), SHORT in window)
                    targets.append(row)
                    unique[entry] = row
            rows.append(dict(fund=fund, horizon=horizon, open=len(issues)-len(targets),
                             targets=tally(targets), distinct=tally(list(unique.values()))))
    t = report["coverage"]
    assert rows == t["rows"] and t["editions"] == len(issues) and t["latest"] == issues[-1]["id"]
    assert t["settlementsAdded"] == 0 and t["training"] is False
    total = t["totals"]
    assert sum(r["targets"]["approved"] for r in rows) == len(accepted) == total["settled"]
    assert sum(r["open"] for r in rows) == total["open"]
    assert total["open"] + total["elapsed"] == len(issues)*15
    for key, column in [("elapsed","elapsed"), ("agree","sameDirection"), ("within","within"),
                        ("unresolvedWithin","unresolvedWithin"), ("unresolvedAuction","unresolvedAuction")]:
        assert total[key] == sum(r["targets"][column] for r in rows)
    assert total["distinct"] == sum(r["distinct"]["elapsed"] for r in rows)
    assert total["distinctWithin"] == sum(r["distinct"]["within"] for r in rows)
    return {"sha256":h, "fundSessions":140, "cohorts":len(rows), "totals":total}


if __name__ == "__main__":
    if len(sys.argv) > 2:
        raise SystemExit("Use [REPORT_SHA256] for an exact candidate")
    print(json.dumps(verify(*sys.argv[1:])))
