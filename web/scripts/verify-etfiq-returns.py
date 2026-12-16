"""Independent offline Decimal replay. Reads charts and issuer sources, never outcome journals."""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal as D, ROUND_HALF_UP, getcontext
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from zoneinfo import ZoneInfo

from issuer_corporate_actions import ISSUERS, SYMBOLS, issuer_cash

BASE = Path(__file__).resolve().parents[1]
PRIVATE = BASE / ".consensus"
HISTORY = PRIVATE / "private-market-history"
ORIGIN = "https://getmarkethistory.com"
NY = ZoneInfo("America/New_York")
getcontext().prec = 50


def require(condition, reason):
    if not condition:
        raise ValueError("ETF return review failed. " + reason)


def digest(value):
    if not isinstance(value, bytes):
        value = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    return sha256(value).hexdigest()


def original(file):
    info = file.lstat()
    require(file.is_file() and not file.is_symlink() and not info.st_mode & 0o077 and
            0 < info.st_size <= 4_000_000, "Check original file permissions")
    return file.read_bytes()


def sealed(file, field):
    obj = json.loads(original(file))
    require(obj["sha256"] == digest(obj[field]), "Changed " + field)
    return obj


def stamp(value):
    when = datetime.fromisoformat(value.replace("Z", "+00:00"))
    require(when.tzinfo and when <= datetime.now(timezone.utc), "Unexpected timestamp")
    return when


def bars(fund, packet, field):
    body = packet[field]
    h = packet["headers"]
    require(digest(body.encode()) == packet["sha256"] and h["x-hours"] == "regular" and
            h["x-feed"] == "consolidated" and not h.get("x-next-cursor"), "Incomplete chart")
    result = {}
    for line in body.splitlines():
        r = json.loads(line, parse_float=D)
        local = stamp(r["timestamp"]).astimezone(NY)
        day = local.date().isoformat()
        require(local.time().isoformat() == "00:00:00" and r["symbol"] == fund and not r["is_gap"] and
                day not in result and min(r["trade_count"], r["volume"]) > 0 and
                0 < r["low"] <= min(r["open"], r["close"]) <= max(r["open"], r["close"]) <= r["high"],
                "Unexpected daily bar")
        result[day] = tuple(D(r[k]) for k in ("open", "high", "low", "close", "volume", "trade_count"))
    require(list(result) == sorted(result) and len(result) == int(h["x-row-count"]), "Daily rows out of sequence")
    return result


def chart(fund, day):
    review = sealed(HISTORY / "regular-chart-v1" / f"{fund}-{day}.json", "review")
    meta = review["review"]
    require((meta["day"], meta["fund"]) == (day, fund), "Mixed chart receipts")
    end = datetime.fromisoformat(day).replace(hour=16, tzinfo=NY)
    reviewed = stamp(meta["verifiedAt"])
    daily = sealed(HISTORY / "free-regular-daily-v1" / f"{day}.json", "packet")["packet"]
    doc, = (c for c in daily["deliveries"] if c["fund"] == fund)
    require(doc["source"] == ORIGIN + f"/api/v1/bars/stocks/us/{fund}/1d?hours=regular&adjust=raw" and
            daily["session"] == day and end < stamp(doc["retrievedAt"]) <= reviewed, "Wrong raw series")
    raw = bars(fund, doc, "text")
    days = list(raw)[-21:]
    require(len(days) == 21 and days[-1] == day, "Short window")
    split = json.loads(original(HISTORY / "listing-basis-v1" / f"{fund}-{days[0]}-{day}.json"))
    require(split["status"] == 200 and end < stamp(split["receivedAt"]) <= reviewed and
            split["source"] == ORIGIN + f"/query/v1/bars/stocks/us/{fund}/1d?start={days[0]}&end={day}"
            "&feed=consolidated&hours=regular&adjust=splits&tz=exchange&limit=100&format=jsonl", "Wrong split series")
    require(bars(fund, split, "raw") == {d:raw[d] for d in days}, "Split basis differs")

    prefix = PRIVATE / "private-firstrate" / "captures" / day / ("issuer-" + fund)
    body, info = original(prefix.with_suffix(".bin")), json.loads(original(prefix.with_suffix(".json")))
    require(info["url"] == ISSUERS[fund] and info["sha256"] == digest(body) and
            end < stamp(info["capturedAt"]) <= reviewed, "Check issuer history")
    cash = {}
    # Validate the issuer's original checkpoint before reducing to the window.
    for row in issuer_cash(fund, body, "2026-01-01")["cash"]:
        d = row["session"]
        if d < days[0] or d > day:
            continue
        require(d in days and d not in cash and row["amount"] > 0, "Unverified issuer event")
        cash[d] = D(str(row["amount"]))
    return review["sha256"], {d:(raw[d], cash.get(d, D(0))) for d in days}


def combine(first, later):
    for d in first.keys() & later.keys():
        require(first[d] == later[d], "Chart changed across successive captures")
    return {**first, **later}


def calculate(data, ignore_cash=False):
    # Derive every overnight ratio directly, independent of the JS backwards pass.
    returns = [D(1)] * 3
    for ((a, _), (b, cash)) in zip(data, data[1:]):
        denom = a[3] - (D(0) if ignore_cash else cash)
        require(denom > 0, "Distribution exceeded prior close")
        r = b[3]/denom - 1
        require(abs(r) < D("0.5"), "Daily reset undefined")
        for j, factor in enumerate((1, 2, -2)):
            returns[j] *= 1 + factor*r
    return [(r-1)*100 for r in returns]


def compare(row, dates, data):
    actual, plain = calculate(data), calculate(data, True)
    ref = [D(str(row[k])) for k in ("benchmark", "long", "inverse")]
    error = [abs(x-y)*100 for x, y in zip(actual, ref)]
    bare = [abs(x-y)*100 for x, y in zip(plain, ref)]
    rounded = lambda x: float(x.quantize(D("0.01"), rounding=ROUND_HALF_UP))
    matched = lambda x: x < D("0.005")
    sign = lambda x: int(x > 0) - int(x < 0)
    reader = lambda x: x.quantize(D("0.1"), rounding=ROUND_HALF_UP)
    events = [d for d, (_, amount) in zip(dates[1:], data[1:]) if amount]
    return dict(exDates=events, changes=len(dates)-1, errorBp=list(map(rounded, error)),
                withoutCashBp=list(map(rounded, bare)), matched=list(map(matched, error)),
                sameSign=[sign(a) == sign(b) for a, b in zip(actual, ref)], all=all(map(matched, error)),
                sameRounded=reader(actual[0]) == reader(ref[0]),
                cashChangesMatch=any(matched(a) != matched(b) for a, b in zip(error, bare)),
                cashNearer=(error[0] < bare[0]) if events else None)


def replay(day):
    require(date.fromisoformat(day).isoformat() == day, "Use a calendar date")
    frozen = sealed(PRIVATE / "private-research" / "etfiq-reset-check-v1" / f"{day}.json", "data")
    series = frozen["data"]["series"]
    result = subprocess.run(["node", "--experimental-strip-types", "scripts/check-etfiq-returns.ts", day],
                            cwd=BASE, capture_output=True, timeout=300)
    require(result.returncode in (0, 2), "First verify the saved inputs with the Node reader")
    report = json.loads(result.stdout)
    require(report["reference"] == frozen["sha256"] and day == series["through"] == report["through"] and
            series["from"] == report["from"] and tuple(r["fund"] for r in series["rows"]) == SYMBOLS and
            tuple(r["fund"] for r in report["checks"]) == SYMBOLS, "Review inputs differ")
    totals = {"date": day, "funds": 0, "exDates": 0, "comparisons": 0, "matched": 0, "missing": []}
    for row, check in zip(series["rows"], report["checks"]):
        fund = row["fund"]
        if "missing" in check:
            totals["missing"].append(fund)
            continue
        pin, history = chart(fund, day)
        pins = [pin]
        start = series["from"]
        if start < min(history):
            # The chart ending just before the latest 20-change range is the only earlier input.
            boundary = date.fromisoformat(day) - timedelta(days=30)
            require(date.fromisoformat(start) <= boundary, "Wrong return boundary")
            raw = sealed(HISTORY / "free-regular-daily-v1" / f"{day}.json", "packet")["packet"]
            doc, = (p for p in raw["deliveries"] if p["fund"] == fund)
            candidates = [d for d in bars(fund, doc, "text") if d >= start]
            # The node reader validates the exchange calendar and the precise earlier full day.
            # Resolve that chart by the exact recorded receipt, never by favorable prices.
            bound = candidates[20]
            matches = [f for f in (HISTORY/"regular-chart-v1").glob(f"{fund}-*.json")
                       if start <= f.stem[-10:] <= bound and sealed(f,"review")["sha256"] == check["charts"][1]]
            require(len(matches) == 1, "Missing earlier receipt")
            past_pin, past = chart(fund, matches[0].stem[-10:])
            pins.append(past_pin)
            history = combine(past, history)
            latest = bars(fund, doc, "text")
            require(all(history[d][0] == latest[d] for d in candidates), "Rolling chart revision")
        dates = sorted(d for d in history if d >= start)
        require(pins == check["charts"] and dates[0] == start and dates[-1] == day and
                date.fromisoformat(start) <= date.fromisoformat(day)-timedelta(days=30) < date.fromisoformat(dates[1]),
                "Changed chart or wrong start")
        expected = compare(row, dates, [history[d] for d in dates])
        require(all(check[k] == v for k, v in expected.items()), "Decimal mismatch for " + fund)
        totals["funds"] += 1
        totals["exDates"] += len(expected["exDates"])
        totals["comparisons"] += 3
        totals["matched"] += sum(expected["matched"])
    require(report["reviewed"] == totals["funds"] and
            report["matched"] == sum(c.get("all", False) for c in report["checks"]), "Inconsistent counts")
    return totals


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 -B scripts/verify-etfiq-returns.py YYYY-MM-DD")
    report = replay(sys.argv[1])
    print(json.dumps(report))
    sys.exit(2 if report["missing"] else 0)
