"""Independent Decimal check of archived interval counts. Never prints prices."""
import base64
from datetime import datetime, time, timezone
from decimal import Decimal, ROUND_HALF_UP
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
        slots[index] = row
    session = max(dated)
    check(received >= datetime.combine(session, time(16, 20), m.NY))
    slots = dated[session]
    check(set(range(38, 64)) <= slots.keys())
    counts = [sum(slots[k]["close"] > slots[k]["open"] for k in range(i, i + 4)) if set(range(i, i + 4)) <= slots.keys() else None
              for i in (34, 38, 60)]
    def sign(x):
        return int(x > 0) - int(x < 0)
    before = None
    if (counts[0] is not None and 16 in slots and
            all(any(k in slots for k in range(h * 4, h * 4 + 4)) for h in (5, 6, 7))):
        opening = Decimal(slots[16]["open"])
        end = Decimal(slots[37]["close"])
        if all(x == x.quantize(Decimal("1e-8")) and x * 10**8 < 2**53 for x in (opening, end)):
            move = ((end - opening) * 100 / opening).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
            before = [sign(move), len(set(range(16, 38)).intersection(slots))]
    return session.isoformat(), counts, before, [sign(slots[63]["close"] - slots[38]["open"])]


def matched(snapshot):
    cutoff, issued = m.stamp(snapshot["cutoff"]), m.stamp(snapshot["issuedAt"])
    day = issued.date()
    check(cutoff.date() == day and time(7, 20) <= cutoff.time() <= issued.time() < time(9, 30))
    candidates = {s["id"]: s for s in snapshot["signals"]}

    def nearest(value):
        return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))

    def hour(data, start=360):
        required = range(start, start+60, 15)
        if any(k not in data for k in required):
            return None
        opening, finish = data[start][0], data[start+45][3]
        return nearest((finish-opening)*10000/opening), sum(data[k][4] for k in required)

    reads, hours = [], []
    for fund in m.FUNDS:
        pair = candidates.get("morning-tape-" + fund)
        anchor = pair or candidates.get(PREFIX + "regular-" + fund)
        if not anchor:
            continue
        source = anchor["source"]
        received = m.stamp(source["retrievedAt"])
        if received < datetime.combine(day, time(7, 20), m.NY):
            continue
        check(received <= cutoff and anchor["status"] == "available" and anchor["instruments"] == [fund])
        if pair:
            saved = m.read(m.CHARTS / "morning-tape-v1" / f"{day}-{fund}.json", "packet")
            check(m.digest(saved) == source["sha256"] and saved["fund"] == fund and saved["session"] == day.isoformat())
            doc = saved["fifteen"]
        else:
            doc = m.read(m.CHARTS / "intraday-review" / f"{fund}-5D-{day}.json")
            check(doc["sha256"] == source["sha256"])
        check(doc["retrievedAt"] == source["retrievedAt"])
        raw = json.loads(base64.b64decode(doc["base64"], validate=True))
        previous = max(datetime.fromtimestamp(b["timestamp"] // 1000, m.NY).date() for b in raw if b["session"] == "regular")
        check(previous < day)
        current, regular = m.series(doc, fund, 15, day, previous)
        check(set(regular) == set(range(570, 960, 15)))
        blocks = [hour(current, start) for start in (240, 300, 360)]
        if any(blocks):
            hours.append({"fund": fund, "session": day.isoformat(),
                          "movesBp": [group[0] if group else None for group in blocks],
                          "retrievedAt": source["retrievedAt"], "sha256": source["sha256"]})
        now = blocks[-1]
        if not now:
            continue
        earlier = hour(m.series(doc, fund, 15, previous, None)[0])
        reads.append({"fund": fund, "session": day.isoformat(), "previous": previous.isoformat(),
                      "moveBp": now[0], "previousMoveBp": earlier[0] if earlier else None,
                      "volumeHundredths": nearest(now[1]*100/earlier[1]) if earlier else None,
                      "retrievedAt": source["retrievedAt"], "sha256": source["sha256"]})
    return reads, hours


def usd_cross_directions(snapshot, doc):
    """Recompute both session endpoints and the seven conversions in Decimal."""
    from xml.etree import ElementTree as etree
    issue = import_module("verify-issuer-distributions")
    item = snapshot["tltChartCurrency"]
    check(item["method"] == "tlt-two-session-currency-directions-v1")
    first, last = item["from"], item["through"]
    cutoff = m.stamp(snapshot["cutoff"])
    check("tltCurrencyEffect" not in snapshot and
          not any(r["id"] == "tlt-nasdaq-closing-auctions" for r in snapshot["signals"]))
    check(item["chartHash"] == doc["sha256"] and m.stamp(doc["retrievedAt"]) <= cutoff)
    raw = base64.b64decode(doc["base64"], validate=True)
    check(m.digest(raw) == item["chartHash"])
    closes = {}
    for b in json.loads(raw, parse_float=Decimal):
        at = datetime.fromtimestamp(b["timestamp"] // 1000, m.NY)
        if b["session"] == "regular":
            day = at.date().isoformat()
            check(b["adjusted"] is True and b["timestamp"] % 900000 == 0)
            slot = at.hour * 60 + at.minute
            check(slot not in closes.setdefault(day, {}))
            closes[day][slot] = Decimal(b["close"])
    check(sorted(closes)[-2:] == [first, last])
    check(all(set(closes[d]) == set(range(570, 960, 15)) for d in [first, last]))
    u, v = closes[first][945], closes[last][945]
    check(min(u, v) > 0)
    issuer = m.PRIVATE / "private-issuer-dates" / last / "TLT"
    separate = issuer.exists()
    if not separate:
        issuer = m.PRIVATE / "private-firstrate" / "captures" / last
    bell = datetime.fromisoformat(last + "T16:00:00").replace(tzinfo=m.NY)
    _, events, meta = issue.read_checked_copy(issuer, "TLT", last, bell, cutoff, separate)
    check(meta["sha256"] == item["issuerHash"] and m.stamp(meta["capturedAt"]) == m.stamp(item["issuerAt"]))
    check(bool(events) and max(events) <= first)
    digest = item["archiveHash"]
    check(re.fullmatch(r"[a-f0-9]{64}", digest))
    data = m.read(m.PRIVATE / "private-ecb-fixes/v1" / (digest + ".json"))
    check(data["url"] == "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml")
    check(data["sha256"] == digest == m.digest(data["text"].encode()) and
          m.stamp(data["retrievedAt"]) == m.stamp(item["verifiedAt"]) <= cutoff)
    check("<!DOCTYPE" not in data["text"].upper())
    fixes = {}
    for date in etree.fromstring(data["text"]).iter():
        day = date.get("time")
        if day:
            check(day not in fixes)
            fx = {"EUR": Decimal(1)}
            for rate in date:
                code = rate.get("currency")
                check(code not in fx)
                fx[code] = Decimal(rate.get("rate"))
                check(fx[code] > 0)
            fixes[day] = fx
    check(sorted(fixes)[-2:] == [first, last])

    def direction(start, end):
        bp = ((end - start) * 10000 / start).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        return int(bp > 0) - int(bp < 0)

    changes, effects = [], []
    for ccy in ("EUR", "JPY", "GBP", "CHF", "CAD", "AUD", "CNY"):
        a, b = (fixes[d][ccy] / fixes[d]["USD"] for d in (first, last))
        changes.append(direction(u*a, v*b))
        effects.append(int(b > a) - int(b < a))
    check((item["advances"], item["declines"], item["dollarDirection"]) ==
          (changes.count(1), changes.count(-1), direction(u, v)))
    check((item["helped"], item["hurt"]) == (effects.count(1), effects.count(-1)))
    return len(changes)


def verify(snapshot):
    cutoff = m.stamp(snapshot["cutoff"])
    issued = m.stamp(snapshot["issuedAt"])
    check(cutoff <= issued and cutoff.date() == issued.date() and issued.time() < time(9, 30))
    rows = [r for r in snapshot["signals"] if r["id"].startswith(PREFIX)]
    signals = {r["id"]: r for r in rows}
    check(len(signals) == len(rows))
    verified, expected, sources, moves = {}, set(), {}, {}
    dates = set()
    currencies = 0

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
        session, counts, pre, regular = measure(doc, fund, issued.date(), cutoff)
        if fund == "TLT" and "tltChartCurrency" in snapshot:
            currencies = usd_cross_directions(snapshot, doc)
        moves[fund] = {"before": pre, "regular": regular}
        dates.add(session)
        sources[fund] = (doc["sha256"], received)
        verified[fund] = counts
        if counts[0] is not None:
            compare("before", fund, counts[:1] + (pre or []), *sources[fund])
        compare("regular", fund, counts[1:] + regular, *sources[fund])
    stocks = [f for f in m.FUNDS if f != "TLT"]
    if set(stocks) <= verified.keys():
        source = m.digest([[f, sources[f][0]] for f in stocks])
        received = max(sources[f][1] for f in stocks)
        for kind, positions in [("before", [0]), ("regular", [1, 2])]:
            if all(verified[f][i] is not None for f in stocks for i in positions):
                aggregate = [sum(verified[f][i] for f in stocks) for i in positions]
                windows = [moves[f][kind] for f in stocks]
                if all(windows):
                    aggregate.extend(sum(w[0] == side for w in windows) for side in (-1, 0, 1))
                    if kind == "before":
                        aggregate.append(sum(w[1] for w in windows))
                compare(kind, "MARKET", aggregate, source, received)
    check(expected == signals.keys() and ("tltChartCurrency" not in snapshot or currencies == 7))
    comparisons = snapshot.get("matchedHours", [])
    hours = snapshot.get("preopenHours", [])
    if "matchedHours" in snapshot or "preopenHours" in snapshot:
        last, expected_hours = matched(snapshot)
        check(comparisons == last and ("matchedHours" not in snapshot or bool(last)))
        if "preopenHours" in snapshot:
            check(bool(hours) and hours == expected_hours)
    return {"session": next(iter(dates), None), "counts": verified, "verifiedSignals": len(expected),
            "verifiedWindows": sum(w is not None for pair in moves.values() for w in pair.values()),
            "chartConversions": currencies,
            "matchedHourFunds": [r["fund"] for r in comparisons],
            "currentHours": {r["fund"]: sum(x is not None for x in r["movesBp"]) for r in hours},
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
