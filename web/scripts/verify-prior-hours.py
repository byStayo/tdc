"""Independent Decimal check of archived interval counts. Never prints prices."""
import base64
from datetime import datetime, time, timezone
from decimal import Decimal
from importlib import import_module
import json
import re
import sys

m = import_module("verify-morning-hour")
PREFIX = "prior-hour-"


def check(ok):
    if not ok:
        raise ValueError("Prior-hour evidence does not agree")


def measure(doc, fund, day, cutoff):
    received = m.stamp(doc["retrievedAt"])
    check(received <= cutoff and doc["path"] == f"stocks/chart?ticker={fund}&timeframe=5D")
    raw = base64.b64decode(doc["base64"], validate=True)
    check(m.digest(raw) == doc["sha256"])
    dated = {}
    for row in json.loads(raw, parse_float=Decimal):
        tick = row["timestamp"]
        check(type(tick) is int and tick % 900_000 == 0)
        at = datetime.fromtimestamp(tick // 1000, m.NY)
        check(at <= received and row["adjusted"] is True)
        if at.date() >= day or row["session"] not in ("pre", "regular"):
            continue
        index = at.hour * 4 + at.minute // 15
        slots = dated.setdefault(at.date(), {})
        check(index not in slots and row["date"] == at.strftime("%a %H:%M"))
        check(row["session"] == ("pre" if 16 <= index < 38 else "regular") and 16 <= index < 64)
        check(0 < row["low"] <= min(row["open"], row["close"]) <= max(row["open"], row["close"]) <= row["high"])
        check(type(row["volume"]) is int and row["volume"] > 0)
        slots[index] = row["close"] > row["open"]
    session = max(dated)
    check(received >= datetime.combine(session, time(16, 20), m.NY))
    slots = dated[session]
    check(set(range(38, 64)) <= slots.keys())
    counts = [sum(slots[k] for k in range(i, i + 4)) if set(range(i, i + 4)) <= slots.keys() else None
              for i in (34, 38, 60)]
    return session.isoformat(), counts


def verify(snapshot):
    cutoff = m.stamp(snapshot["cutoff"])
    issued = m.stamp(snapshot["issuedAt"])
    check(cutoff <= issued and cutoff.date() == issued.date() and issued.time() < time(9, 30))
    rows = [r for r in snapshot["signals"] if r["id"].startswith(PREFIX)]
    signals = {r["id"]: r for r in rows}
    check(len(signals) == len(rows))
    verified, expected, sources = {}, set(), {}
    dates = set()

    def compare(kind, fund, values, source, received):
        key = PREFIX + kind + "-" + fund
        entry = signals[key]
        expected.add(key)
        check(entry["instruments"] == [fund] and entry["status"] == "available")
        check(entry["family"] == ("premarket" if kind == "before" else "technicals"))
        check(entry["source"]["sha256"] == source and entry["source"]["retrievedAt"] == received)
        check(entry["scores"] == dict.fromkeys(("daily", "weekly", "monthly")))
        check(entry["directionalInstruments"] == [])
        check([v["value"] for v in entry["metrics"]] == values)
        check({v["date"] for v in entry["metrics"]} == dates and len(dates) == 1)

    for fund in m.FUNDS:
        row = signals.get(PREFIX + "regular-" + fund)
        if not row:
            continue
        received = row["source"]["retrievedAt"]
        date = m.stamp(received).astimezone(timezone.utc).date()
        doc = m.read(m.CHARTS / "intraday-review" / f"{fund}-5D-{date}.json")
        check(doc["retrievedAt"] == received)
        session, counts = measure(doc, fund, issued.date(), cutoff)
        dates.add(session)
        sources[fund] = (doc["sha256"], received)
        verified[fund] = counts
        if counts[0] is not None:
            compare("before", fund, counts[:1], *sources[fund])
        compare("regular", fund, counts[1:], *sources[fund])
    stocks = [f for f in m.FUNDS if f != "TLT"]
    if set(stocks) <= verified.keys():
        source = m.digest([[f, sources[f][0]] for f in stocks])
        received = max(sources[f][1] for f in stocks)
        for kind, positions in [("before", [0]), ("regular", [1, 2])]:
            if all(verified[f][i] is not None for f in stocks for i in positions):
                compare(kind, "MARKET", [sum(verified[f][i] for f in stocks) for i in positions], source, received)
    check(expected == signals.keys())
    return {"session": next(iter(dates), None), "counts": verified, "verifiedSignals": len(expected),
            "verifiedHours": sum(v is not None for counts in verified.values() for v in counts)}


def witnessed(edition):
    check(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z", edition))
    raw = (m.BASE / f"public/consensus/{edition}.json").read_bytes()
    snap = json.loads(raw)
    check(snap["id"] == edition and snap["origin"] == "prospective")
    day = m.stamp(snap["issuedAt"]).date()
    pin = m.read(m.PRIVATE / f"private-preopen/{day}/{edition}.json")
    check(pin["archiveSha256"] == m.digest(raw))
    check(m.stamp(snap["issuedAt"]) <= m.stamp(pin["observedAt"]) < datetime.combine(day, time(9, 30), m.NY))
    return verify(snap)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Supply the pre-open edition ID")
    result = witnessed(sys.argv[1])
    print(json.dumps(result))
    if result["verifiedHours"] != 15:
        sys.exit(2)
