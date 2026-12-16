"""Offline independent Decimal replay of the 105 private source checks. Reads no forecast data."""
import csv
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal as D, getcontext
from hashlib import sha256
import json
import sys
from pathlib import Path
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from issuer_corporate_actions import ISSUERS, SYMBOLS, issuer_cash

if not __debug__:
    raise RuntimeError("Source checks require enabled assertions")
getcontext().prec = 48
ROOT = Path(__file__).resolve().parents[1] / ".consensus"
FOLDER = ROOT / "private-research/2026-12-etf-source-review"
HISTORY = ROOT / "private-market-history"
ORIGIN = "https://getmarkethistory.com"
PLAN_HASH = "6fd44e6d67dacc492a1238d9e3174340752a4098d7c5ad7ba1dea0f58f3d2624"
START, END = date(2026, 11, 12), date(2026, 12, 11)
DAYS = [d.isoformat() for i in range((END - START).days+1)
        if (d := START + timedelta(days=i)).weekday() < 5 and d != date(2026, 11, 26)]
SHORT = "2026-11-27"
NY = ZoneInfo("America/New_York")
FINAL_CLOSE = datetime(2026, 12, 11, 16, tzinfo=NY)
BPS = D(10000)


def owner_bytes(path):
    info = path.lstat()
    if path.is_symlink() or not path.is_file() or info.st_mode & 0o077 or not 0 < info.st_size <= 4_000_000:
        raise ValueError("Invalid private receipt " + path.name)
    return path.read_bytes()


def packet(path):
    return json.loads(owner_bytes(path))


def digest(value):
    return sha256(json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def stamp(text):
    value = datetime.fromisoformat(text.replace("Z", "+00:00"))
    assert value.tzinfo and value <= datetime.now(timezone.utc)
    return value


def sign(value):
    return (value > 0) - (value < 0)


def american(day):
    return date.fromisoformat(day).strftime("%m/%d/%Y")


def kibot(fund, basis, pins, chosen):
    rows, receipts = {}, []
    files = sorted(FOLDER.glob(f"{fund}-{basis}-*.json"))
    assert 2 <= len(files) <= 3
    for path in files:
        meta = packet(path)
        assert chosen < stamp(meta["receivedAt"])
        assert sha256(meta["csv"].encode()).hexdigest() == meta["sha256"]
        receipts.append(digest(meta))
        block = []
        for day, opening, high, low, closing, volume in csv.reader(meta["csv"].splitlines()):
            day = datetime.strptime(day, "%m/%d/%Y").date().isoformat()
            o, h, l, c = map(D, (opening, high, low, closing))
            assert day not in rows and 0 < l <= min(o, c) <= max(o, c) <= h and int(volume) > 0
            block.append(day)
            rows[day] = o, c
        assert block and not (block[0] < "2026-12-06" < block[-1])
        assert path.name == f"{fund}-{basis}-{block[0]}-{block[-1]}.json"
        query = {"action":"history", "interval":"daily", "symbol":fund,
                 "unadjusted" if basis == "raw" else "splitadjusted":"1",
                 "startdate":american(block[0]), "enddate":american(block[-1])}
        assert meta["source"] == "https://api.kibot.com/?" + urlencode(query)
    assert list(rows) == DAYS and pins == receipts
    return rows


def daily(fund, control, proof, chosen, split):
    path = f"bars/stocks/us/{fund}/1d"
    if split:
        doc = packet(HISTORY / f"listing-basis-v1/{fund}-{START}-{END}.json")
        assert doc["status"] == 200 and digest(doc) == proof["splitControl"]
        assert doc["source"] == ORIGIN + f"/query/v1/{path}?start={START}&end={END}" + \
            "&feed=consolidated&hours=regular&adjust=splits&tz=exchange&limit=100&format=jsonl"
        assert stamp(doc["receivedAt"]) > FINAL_CLOSE and doc["headers"]["x-bars-paid-remaining"] == "0"
        raw = doc["raw"]
    else:
        doc = control
        assert doc["source"] == ORIGIN + f"/api/v1/{path}?hours=regular&adjust=raw"
        assert FINAL_CLOSE < stamp(doc["retrievedAt"]) <= chosen and doc["headers"]["x-preview-limit"] == "100"
        raw = doc["text"]
    assert sha256(raw.encode()).hexdigest() == doc["sha256"]
    headers = doc["headers"]
    assert headers["x-hours"] == "regular" and headers["x-feed"] == "consolidated" and not headers.get("x-next-cursor")
    assert int(headers["x-row-count"]) == len(raw.splitlines())
    values, previous = {}, ""
    for line in raw.splitlines():
        r = json.loads(line, parse_float=D)
        when = stamp(r["timestamp"]).astimezone(NY)
        day = when.date().isoformat()
        assert when.time().isoformat() == "00:00:00" and previous < day
        assert r["symbol"] == fund and not r["is_gap"] and min(r["trade_count"],r["volume"]) > 0
        previous = day
        if not split and day < DAYS[0]:
            continue
        o, c = D(r["open"]), D(r["close"])
        assert 0 < r["low"] <= min(o,c) <= max(o,c) <= r["high"]
        values[day] = o, c
    assert list(values) == DAYS
    return values


def actions(fund, proof, chosen):
    base = ROOT / f"private-firstrate/captures/{END}/issuer-{fund}"
    meta, original = packet(base.with_suffix(".json")), owner_bytes(base.with_suffix(".bin"))
    assert meta["url"] == ISSUERS[fund] and meta["sha256"] == sha256(original).hexdigest() == proof["issuer"]
    assert stamp(meta["capturedAt"]) == stamp(proof["issued"]) and FINAL_CLOSE < stamp(proof["issued"]) <= chosen
    amounts = {r["session"]: r["amount"] for r in issuer_cash(fund,original,"2026-01-01")["cash"] if r["session"] in DAYS}
    cash = {k: D(str(v)) for k,v in amounts.items()}
    cut = DAYS.index("2026-11-19" if fund == "TLT" else SHORT)
    totals, pins = {}, []
    for part in [DAYS[:cut], DAYS[cut:]]:
        start = "2026-11-11" if part[0] == DAYS[0] and fund != "TLT" else part[0]
        end = part[-1]
        doc = packet(HISTORY / f"firstrate-actions/{fund}-{start}-{end}.json")
        c = doc["capture"]
        assert digest(c) == doc["sha256"] and sha256(c["raw"].encode()).hexdigest() == c["sha256"]
        assert c["source"] == ORIGIN + f"/query/v1/corporate-actions?dataset=stocks%2Fus&ticker={fund}&start={start}&end={end}&format=jsonl"
        assert c["headers"]["x-bars-paid-remaining"] == "0" and not c["headers"].get("x-next-cursor")
        pins.append(digest({"symbol":fund, "from":part[0], "through":end, "source":doc["sha256"],
                            "issuerCash":[[d,amounts[d]] for d in part if d in amounts]}))
        for line in c["raw"].strip().splitlines():
            a = json.loads(line, parse_float=D)
            day = a["ex_date"]
            assert start <= day <= end and a["symbol"] == fund and not a["source"]
            assert a["type"] in ("cash_dividends","capital_gains_distributions") and a["rate"] > 0
            assert a.get("old_rate") is None and a.get("new_rate") is None
            if day in part:
                totals[day] = totals.get(day,D(0)) + a["rate"]
    assert cash == totals and proof["events"] == pins
    return cash


def window_sign(tape, days, cash):
    opening = tape[days[0]][0]
    for prev, day in zip(days, days[1:]):
        if day in cash:
            prior = tape[prev][1]
            assert 0 < cash[day] < prior
            opening *= (prior - cash[day]) / prior
    return sign(tape[days[-1]][1] - opening)


def calculate(fund, a, a_split, b, b_split, cash):
    problems, opens, closes, boundaries = {}, [], [], []
    for i, day in enumerate(DAYS):
        o, c = a[day]
        x, y = b[day]
        opens.append(BPS * abs(o-x)/x)
        closes.append(BPS * abs(c-y)/y)
        issues = []
        if a[day] != a_split[day]:
            issues.append("sample_share_basis")
        if b[day] != b_split[day]:
            issues.append("reference_share_basis")
        if opens[-1] > 3:
            issues.append("open")
        if closes[-1] > 15:
            issues.append("close")
        if sign(c-o) != sign(y-x):
            issues.append("direction")
        if day in cash:
            assert i
            prev = DAYS[i-1]
            verified = (prev != SHORT and prev not in problems and 0 < cash[day] < a[prev][1]
                        and 2*abs(a[prev][1]-b[prev][1]) < cash[day])
            boundaries.append({"session":day,"verified":verified})
            if not verified:
                issues.append("ex_date_basis")
        if issues:
            problems[day] = issues
    result = {"fund":fund,"checked":len(DAYS),"dailyAgreement":sum("direction" not in problems.get(d,[]) for d in DAYS),
              "withinLimits":len(DAYS)-len(problems),"regularWithinLimits":sum(d != SHORT and d not in problems for d in DAYS),
              "earlyCloseNeedsExecutionProof":[SHORT],"maxOpenBp":float(round(max(opens),4)),
              "maxCloseBp":float(round(max(closes),4)),"exceptions":[{"session":d,"disagreement":v} for d,v in problems.items()],
              "cashChecks":boundaries}
    for key, horizon in [("weekly",5),("monthly",21)]:
        rows = []
        for offset in range(len(DAYS)-horizon+1):
            window = DAYS[offset:offset+horizon]
            agree = window_sign(a,window,cash) == window_sign(b,window,cash)
            valid = all(2*abs(a[p][1]-b[p][1]) < cash[d] for p,d in zip(window,window[1:]) if d in cash)
            rows.append({"from":window[0],"through":window[-1],"agrees":agree,"cashBasis":valid,
                         "includesEarlyClose":SHORT in window,
                         "withinLimits":valid and agree and not set(window).intersection(problems)})
        result[key] = {"checked":len(rows),"agreeing":sum(r["agrees"] for r in rows),
                       "withinLimits":sum(r["withinLimits"] for r in rows),
                       "withShortSession":sum(r["includesEarlyClose"] for r in rows),
                       "exceptions":[r for r in rows if not r["withinLimits"]]}
    return result


def verify(with_cash=False):
    assert len(DAYS) == 21 and SHORT in DAYS
    raw_plan = Path(__file__).with_name("december-etf-source-review.json").read_bytes()
    assert sha256(raw_plan).hexdigest() == PLAN_HASH
    plan = json.loads(raw_plan)
    chosen = stamp(plan["chosenAt"])
    report = packet(FOLDER / "report.json")
    assert report["planHash"] == PLAN_HASH and report["method"] == plan["method"]
    assert report["from"] == DAYS[0] and report["through"] == DAYS[-1]
    preview = packet(HISTORY / f"free-regular-daily-v1/{END}.json")
    assert digest(preview["packet"]) == preview["sha256"] and preview["packet"]["session"] == DAYS[-1]
    deliveries = preview["packet"]["deliveries"]
    assert [d["fund"] for d in deliveries] == list(SYMBOLS) == plan["funds"] and len(report["checked"]) == 5
    verified = {}
    for symbol, control, row in zip(SYMBOLS,deliveries,report["checked"]):
        proof = row["proof"]
        assert proof["canonical"] == preview["sha256"]
        cash = actions(symbol,proof,chosen)
        verified[symbol] = [{"session":day, "amount":float(amount)} for day, amount in sorted(cash.items())]
        calculated = calculate(symbol,kibot(symbol,"raw",proof["original"],chosen),kibot(symbol,"splits",proof["split"],chosen),
                               daily(symbol,control,proof,chosen,False),daily(symbol,control,proof,chosen,True),
                               cash)
        assert calculated == row["result"], "Source result differs for " + symbol
    result = {"sha256":digest(report),"funds":len(SYMBOLS),"sessions":len(DAYS),"windows":(21+17+1)*len(SYMBOLS)}
    if with_cash:
        result["verifiedCash"] = verified
    return result


if __name__ == "__main__":
    # An explicit private pipe can reuse the issuer checks without another network call.
    if sys.argv[1:] not in ([], ["--with-verified-cash"]):
        raise SystemExit("Expected [--with-verified-cash]")
    print(json.dumps(verify(with_cash=bool(sys.argv[1:]))))
