"""Replay a private closing request using decimal bars and the issuer components.

Offline. Emits only matched fund names, date counts and the existing seal.
A match is an input check. It cannot replace an independent trade source.
"""
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
from importlib import import_module
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

issuer = import_module("verify-issuer-distributions")
NY = ZoneInfo("America/New_York")
ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / ".consensus"
STUDY = PRIVATE / "private-kibot"
FIRST, LAST = date(2026, 12, 14), date(2028, 12, 31)
HOLIDAYS = set("""
2026-12-25 2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18
2027-07-05 2027-09-06 2027-11-25 2027-12-24 2028-01-17 2028-02-21 2028-04-14
2028-05-29 2028-06-19 2028-07-04 2028-09-04 2028-11-23 2028-12-25
""".split())
SHORT = {"2026-12-24", "2027-11-26"}


def check(ok):
    if not ok:
        raise ValueError("Private closing evidence changed")


def packet(path, limit=100_000):
    return json.loads(issuer.local(path, limit), object_pairs_hook=issuer.checked_object)


def seal(value):
    return sha256(json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()).hexdigest()


def prior(day):
    day -= timedelta(days=1)
    while day.weekday() >= 5 or day.isoformat() in HOLIDAYS:
        day -= timedelta(days=1)
    return day


def full(day):
    check(FIRST - timedelta(days=3) <= day <= LAST and day.weekday() < 5 and
          day.isoformat() not in HOLIDAYS | SHORT)
    return datetime.combine(day, time(16), NY)


def prices(text, day):
    check(0 < len(text.encode()) <= 65_536)
    cells = text.strip().split(",")
    check(len(cells) == 6 and cells[0] == day.strftime("%m/%d/%Y") and
          all(re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", s) for s in cells[1:]))
    op, hi, lo, end, volume = map(Decimal, cells[1:])
    check(0 < lo <= min(op, end) <= max(op, end) <= hi and volume == int(volume) and 0 < volume < 2**53)
    return op, end


def pair(base, day, symbol, at):
    close = full(day)
    folder = base / day.isoformat()
    raw = packet(folder / (symbol + "-kibot.json"))
    split = packet(folder / (symbol + "-kibot-split.json"))
    check(raw["unadjusted"] is True and raw["symbol"] == symbol and raw["first"] == raw["through"] == day.isoformat())
    check(raw["source"] == "https://www.kibot.com/api/history-request.html")
    us = day.strftime("%m/%d/%Y")
    query = urlencode(dict(action="history", interval="daily", symbol=symbol, splitadjusted="1", startdate=us, enddate=us))
    check(split["source"] == "https://api.kibot.com/?" + query)
    for row in (raw, split):
        check(close < issuer.instant(row["capturedAt"]) <= at and
              row["sha256"] == sha256(row["csv"].encode()).hexdigest())
    observed = prices(raw["csv"], day)
    check(observed == prices(split["csv"], day))

    def stamp(row):
        return {k: row[k] for k in ("source", "capturedAt", "sha256")}

    end = observed[1]
    raw_stamp = dict(stamp(raw), basis="as-traded regular-session first and last trade")
    return dict(day=day.isoformat(), raw=raw_stamp, split=stamp(split),
                close=int(end) if end == int(end) else float(end))


def distributions(base, day, symbol, at):
    folder = base / day.isoformat()
    nested = folder / "issuer-post-close"
    for path in (folder, nested / symbol, nested, issuer.ROOT / day.isoformat()):
        meta = path / ("issuer-" + symbol + ".json")
        if not meta.exists() or issuer.instant(packet(meta)["capturedAt"]) <= full(day):
            continue
        report, exact, label = issuer.read_checked_copy(path, symbol, day.isoformat(), full(day), at)
        capture = issuer.local(meta.with_suffix(".bin"), 4_000_000)
        events = issuer.issuer_cash(symbol, capture, issuer.MIN_DAY)["cash"]
        details = dict(source=label["url"], capturedAt=label["capturedAt"].replace("+00:00", "Z"), sha256=label["sha256"])
        if "responseUrl" in label:
            details.update(responseUrl=label["responseUrl"])
        details.update(targetExDates=[r for r in events if r["session"] == day.isoformat()], cashHistory=events)
        return details, exact.get(day.isoformat()), len(report["dates"])
    raise ValueError("Original issuer delivery unavailable")


def verify(text):
    day = date.fromisoformat(text)
    check(text == day.isoformat() and day >= FIRST)
    close = full(day)
    doc = packet(STUDY / "pending-controls" / (text + ".json"))
    body = doc["body"]
    check(seal(body) == doc["sha256"] and body["session"] == text and
          body["method"] == "five-fund-private-closing-inputs-v1")
    at, seen = map(issuer.instant, (body["checkedAt"], body["observedAt"]))
    edition = body["edition"]
    check(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{3}Z", edition))
    proof = packet(PRIVATE / "private-preopen" / text / (edition + ".json"), 3_000_000)
    data = (ROOT / "public/consensus" / (edition + ".json")).read_bytes()
    snapshot = json.loads(data, object_pairs_hook=issuer.checked_object)
    index = json.loads(proof["indexText"], object_pairs_hook=issuer.checked_object)[-1]
    check(proof["version"] == 1 and proof["origin"] == "https://thedailyconsensus.com" and proof["session"] == text and
          proof["observedAt"] == body["observedAt"] and edition == proof["edition"] == snapshot["id"] == index["id"] and
          index["issuedAt"] == snapshot["issuedAt"] and index["engineVersion"] == snapshot["engineVersion"] and
          proof["archiveSha256"] == body["archiveSha256"] == sha256(data).hexdigest())
    check(datetime.combine(prior(day), time(9, 30), NY) <= issuer.instant(snapshot["issuedAt"]) <= seen
          < datetime.combine(day, time(9, 30), NY) < close < at <= datetime.now(timezone.utc))
    base = STUDY / "sources"
    counts, cash = {}, []
    for symbol, saved in zip(issuer.SYMBOLS, body["funds"], strict=True):
        price = pair(base, day, symbol, at)
        events, payment, counts[symbol] = distributions(base, day, symbol, at)
        previous = None
        if payment:
            previous = pair(base, prior(day), symbol, at)
            check(0 < payment[1] < Decimal(str(previous["close"])))
            cash.append(symbol)
        check(saved["fund"] == symbol and saved["cash"] is bool(payment) and
              saved["inputs"] == seal(dict(pair=price, issuer=events, previous=previous)))
    return dict(session=text, edition=edition, matched=list(counts), exDates=cash,
                issuerDates=counts, sha256=doc["sha256"], independentTradeCheckRequired=True)


if __name__ == "__main__":
    try:
        arg, = sys.argv[1:]
        print(json.dumps(verify(arg), separators=(",", ":")))
    except (ValueError, OSError, KeyError, IndexError, TypeError, ArithmeticError):
        sys.exit("Check the original pre-open receipt, native and split controls, and issuer components.")
