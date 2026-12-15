"""Read-only cross-check of 06:00–07:00 inputs. Opens no outcomes or forecasts."""
import base64
import hashlib
import json
import re
import sys
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal as D, ROUND_HALF_UP
from pathlib import Path
from zoneinfo import ZoneInfo

BASE = Path(__file__).resolve().parents[1]
PRIVATE = BASE / ".consensus"
CHARTS = PRIVATE / "private-sentisense"
TEST = PRIVATE / "private-morning-hour-study/v1"
NY = ZoneInfo("America/New_York")
FUNDS = ("SPY", "QQQ", "IWM", "DIA", "TLT")
POLICY = "39510e489d098c40a114188f342a0b19d78780be2a53a5e4ac685be99b2bf839"


def require(ok):
    if not ok:
        raise ValueError("Morning record check failed")


def digest(value):
    if not isinstance(value, bytes):
        value = json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
    return hashlib.sha256(value).hexdigest()


def read(file, nested=None):
    stat = file.lstat()
    require(file.is_file() and not file.is_symlink() and not stat.st_mode & 0o077 and 0 < stat.st_size < 4_000_000)
    value = json.loads(file.read_bytes())
    if nested:
        require(set(value) == {nested, "sha256"} and digest(value[nested]) == value["sha256"])
        value = value[nested]
    return value


def stamp(value):
    t = datetime.fromisoformat(value.replace("Z", "+00:00"))
    require(t.utcoffset() == timedelta(0) and t <= datetime.now(timezone.utc))
    return t.astimezone(NY)


def series(doc, fund, step, day, previous):
    period = "1D" if step == 5 else "5D"
    require(doc["path"] == f"stocks/chart?ticker={fund}&timeframe={period}")
    data = base64.b64decode(doc["base64"], validate=True)
    require(digest(data) == doc["sha256"])
    morning, prior, last = {}, {}, 0
    for b in json.loads(data, parse_float=D):
        tick = b["timestamp"]
        require(type(tick) is int and last < tick and tick % (step * 60000) == 0)
        last = tick
        at = datetime.fromtimestamp(tick // 1000, NY)
        require(at <= stamp(doc["retrievedAt"]) and b["adjusted"] is True)
        minute = at.hour * 60 + at.minute
        if at.date() == day and 240 <= minute < 420:
            require(b["session"] == "pre")
            series = morning
        elif at.date() == previous and b["session"] == "regular" and step == 15:
            series = prior
        else:
            continue
        require(b["date"] == at.strftime("%H:%M" if step == 5 else "%a %H:%M"))
        values = tuple(D(b[key]) for key in ("open", "high", "low", "close", "volume"))
        o, h, lo, c, v = values
        require(all(x.is_finite() and x > 0 for x in values) and lo <= min(o, c) <= max(o, c) <= h)
        require(v == int(v) and minute not in series)
        series[minute] = values
    return morning, prior


def compare(small, large, fund, day, previous, close):
    five, _ = series(small, fund, 5, day, previous)
    quarters, prior = series(large, fund, 15, day, previous)
    require(list(prior) in [list(range(570, stop, 15)) for stop in (780, 960)])
    require(prior[max(prior)][3] == close)
    groups = {m // 15 * 15 for m in five}
    require(groups == set(quarters) and len(groups) >= 8 and {240, 405} <= groups)
    require(any(300 <= m < 360 for m in groups))
    for m, (o, h, lo, c, v) in quarters.items():
        short = [val for t, val in five.items() if m <= t < m + 15]
        require(o == short[0][0] and c == short[-1][3])
        require(h == max(t[1] for t in short) and lo == min(t[2] for t in short))
        require(0 <= v - sum(t[4] for t in short) < len(short))
    small_vol, wide_vol = [sum(t[4] for t in group.values()) for group in (five, quarters)]
    require((wide_vol - small_vol) * 10000 <= wide_vol)
    def ratio(group, total):
        return (100 * sum(t[4] for key, t in group.items() if key >= 360) / total).quantize(D(1), rounding=ROUND_HALF_UP)
    require(ratio(five, small_vol) == ratio(quarters, wide_vol))
    gap = ((five[min(five)][0] - close) * 100 / close).quantize(D("0.1"), rounding=ROUND_HALF_UP)
    final = [t for key, t in five.items() if key >= 360]
    points = None
    if all(m in quarters for m in (360, 375, 390, 405)):
        first = final[0][0]
        points = ((final[-1][3] - first) * 10000 / first).quantize(D(1), rounding=ROUND_HALF_UP)
    return len(five), len(quarters), gap, points


def control(fund, session, previous, today=None):
    meta = read(PRIVATE / f"private-market-history/free-regular-daily-v1/{session}.json", "packet")
    require(meta["session"] == session and meta["method"] == "keyless-regular-us-equity-daily-v1")
    d, = [s for s in meta["deliveries"] if s["fund"] == fund]
    require(d["source"] == f"https://getmarkethistory.com/api/v1/bars/stocks/us/{fund}/1d?hours=regular&adjust=raw")
    require(digest(d["text"].encode()) == d["sha256"])
    headers = d["headers"]
    require(headers["x-feed"] == "consolidated" and headers["x-hours"] == "regular" and not headers.get("x-next-cursor"))
    rows = [json.loads(row, parse_float=D) for row in d["text"].splitlines()]
    require(len(rows) == int(headers["x-row-count"]))
    if today and stamp(rows[-1]["timestamp"]).date() == today:
        rows.pop()  # The preview can include one incomplete current row.
    require(stamp(rows[-1]["timestamp"]).date().isoformat() == session)
    r, = [row for row in rows if stamp(row["timestamp"]).date() == previous]
    require(r["symbol"] == fund and not r["is_gap"] and min(r["close"], r["volume"], r["trade_count"]) > 0)
    return D(r["close"]), digest(meta), stamp(d["retrievedAt"])


def check_ex_date(row, cutoff, trade, close, issuer):
    """Independent decimal replay of the cash-only comparison, separate from the study control."""
    require(set(row) == {"fund", "session", "pay", "retrievedAt", "sha256", "gapAfterCash"})
    require(row["session"] == stamp(cutoff).date().isoformat() == issuer["session"]
            and row["fund"] == issuer["fund"] and row["pay"] == issuer["pay"]
            and row["retrievedAt"] == issuer["retrievedAt"] and row["sha256"] == issuer["sha256"])
    cash = D(issuer["gross"])
    require(0 < cash < close and trade > 0)
    percent = ((trade / (close - cash) - 1) * 100).quantize(D("0.1"), rounding=ROUND_HALF_UP)
    require(type(row["gapAfterCash"]) in (float, int) and percent == D(str(row["gapAfterCash"])))


def verify_issue(edition):
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z", edition))
    original = (BASE / f"public/consensus/{edition}.json").read_bytes()
    snapshot = json.loads(original)
    require(snapshot["id"] == edition and snapshot["origin"] == "prospective")
    issued, cutoff = stamp(snapshot["issuedAt"]), stamp(snapshot["cutoff"])
    day = issued.date()
    require(day == cutoff.date() and time(7, 20) <= cutoff.time() <= issued.time() < time(9, 30))
    profile = read(TEST / "registration.json", "value")
    require(profile["policySha"] == POLICY == digest(profile["policy"]))
    require(stamp(profile["registeredAt"]) < datetime.combine(day, time(6), NY))
    proof = read(PRIVATE / f"private-preopen/{day}/{edition}.json")
    require(proof["archiveSha256"] == digest(original) and issued <= stamp(proof["observedAt"]))
    verified, skipped = [], []
    comparisons = snapshot.get("morningDistributions", [])
    require(isinstance(comparisons, list))
    cash = {row["fund"]: row for row in comparisons}
    require(len(cash) == len(comparisons) and set(cash) <= set(FUNDS))
    for fund in FUNDS:
        events = TEST / f"{fund}/events/{edition}.json"
        witness = TEST / f"{fund}/witnesses/{edition}.json"
        rows = [s for s in snapshot["signals"] if s["id"] == "morning-tape-" + fund]
        if not rows:
            require(not events.exists() and not witness.exists())
            skipped.append(fund)
            continue
        row, = rows
        packet = read(CHARTS / f"morning-tape-v1/{day}-{fund}.json", "packet")
        require(row["source"]["sha256"] == digest(packet) and packet["session"] == str(day) and packet["fund"] == fund)
        a, b = packet["five"], packet["fifteen"]
        t1, t2 = stamp(a["retrievedAt"]), stamp(b["retrievedAt"])
        require(datetime.combine(day, time(7, 20), NY) <= t1 <= t2 <= cutoff and t2 - t1 <= timedelta(seconds=60))
        # Infer the preceding active session independently from the chart and
        # require the last date of the signed daily reference to be identical.
        previous = max(datetime.fromtimestamp(i["timestamp"] // 1000, NY).date()
                       for i in json.loads(base64.b64decode(b["base64"], validate=True))
                       if i["session"] == "regular" and datetime.fromtimestamp(i["timestamp"] // 1000, NY).date() < day)
        close, reference, ref_at = control(fund, str(previous), previous, day)
        require(packet["reference"] == reference and ref_at <= t1)
        _, _, gap, points = compare(a, b, fund, day, previous, close)
        require(D(str(row["metrics"][0]["value"])) == gap)
        if fund in cash:
            from importlib import import_module
            reader = import_module("morning-distribution")
            event = cash.pop(fund)
            receipt = reader.read(reader.BASE, fund, str(day), event["pay"], "read", snapshot["cutoff"])
            require(receipt is not None)
            bars, _ = series(a, fund, 5, day, previous)
            check_ex_date(event, snapshot["cutoff"], bars[min(bars)][0], close, receipt)
        if points is None:
            require(not events.exists() and not witness.exists())
            skipped.append(fund)
            continue
        event = read(events, "value")
        seal = read(witness, "value")
        require(seal["eventSha"] == digest(event) and event["registration"] == digest(profile))
        require(event["fund"] == fund and event["id"] == f"six-to-seven:{fund}:{day}" and event["session"] == str(day))
        require(event["edition"] == edition and stamp(event["issuedAt"]) == issued and stamp(event["sourceReleasedAt"]) == t2)
        require(event["capturedAt"] == proof["observedAt"] and
                stamp(event["capturedAt"]) <= stamp(event["registeredAt"]) <= stamp(seal["confirmedAt"]) < datetime.combine(day, time(9, 30), NY))
        require(D(str(event["control"])) == gap and event["candidate"] == points)
        require(event["sourceSeal"] == digest({
            "version": 1, "session": str(day), "fund": fund, "cutoff": snapshot["cutoff"],
            "issuedAt": snapshot["issuedAt"], "tape": digest(packet), "reference": reference,
            "signal": row, "control": event["control"], "candidate": event["candidate"]
        }))
        verified.append(fund)
    require(not cash)
    result = {"edition": edition, "verified": verified, "unavailable": skipped}
    if comparisons:
        result["cashComparisons"] = [r["fund"] for r in comparisons]
    return result


def historical():
    base = CHARTS / "intraday-review"
    rows, eligible = [], []
    for fund in FUNDS:
        a, b = [read(base / f"{fund}-{k}D-2026-12-14.json") for k in (1, 5)]
        day = datetime(2026, 12, 11).date()
        prior = day - timedelta(days=1)
        close, _, _ = control(fund, str(day), prior)
        n, q, _, points = compare(a, b, fund, day, prior, close)
        rows.append((n, q))
        if points is not None:
            eligible.append(fund)
    return {"session": "2026-12-11", "intervals": sum(x[0] for x in rows),
            "quarters": sum(x[1] for x in rows), "eligibleHours": len(eligible), "eligibleFunds": eligible, "enrolled": 0}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Supply a witnessed edition ID or --historical-check")
    if sys.argv[1] == "--historical-check":
        print(json.dumps(historical()))
    else:
        result = verify_issue(sys.argv[1])
        print(json.dumps(result))
        if result["unavailable"]:
            sys.exit(2)
