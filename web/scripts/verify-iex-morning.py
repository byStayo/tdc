"""Recheck the fixed IEX venue coverage study without calling providers or reading outcomes."""
import hashlib
import json
import math
import stat
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

if not __debug__:
    raise RuntimeError("Enable Python assertions for this audit")

NY = ZoneInfo("America/New_York")
ROOT = Path(__file__).resolve().parents[1] / ".consensus/private-market-history/iex-morning-v1/qualification"
SYMBOLS = dict(SPY=8022, QQQ=6999, IWM=4639, DIA=2281, TLT=8421)
DIGEST = "28560508a30f324eed707effcb2ff45f2c7832bb60abee6f7cc811ea455423c3"
START, END = "2026-11-19T12:30:00.000Z", "2026-12-11T14:29:59.999Z"


def instant(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(NY)


def check(fund, doc, days):
    query = urlencode(dict(start=START, end=END, feed="iex", adjust="raw", tz="Asia/Kolkata",
                           limit=600, format="jsonl", hours="extended"))
    assert doc["source"] == f"https://getmarkethistory.com/query/v1/bars/stocks/us/{fund}/1h?{query}"
    assert hashlib.sha256(doc["text"].encode()).hexdigest() == doc["sha256"]
    h = doc["headers"]
    assert doc["status"] == 200 and h["x-feed"] == "iex" and h["x-hours"] == "extended"
    assert h["x-session"] == "Asia/Kolkata 00:00" and h["content-type"] == "application/x-ndjson"
    assert h["x-bars-paid-remaining"] == "0" and int(h["x-bars-remaining"]) >= 0
    assert not set(h).intersection({"x-next-cursor", "link", "x-limit-clamped"})
    assert (datetime(2026, 12, 11, 16, tzinfo=NY) <= instant(h["x-data-through"])
            <= parsedate_to_datetime(h["date"]) <= instant(doc["receivedAt"]) <= datetime.now(timezone.utc))
    valid = {}
    for line in doc["text"].splitlines():
        row = json.loads(line)
        when = instant(row["timestamp"])
        assert instant(START) <= when <= instant(END) and when.minute == 30 and not when.second
        assert not when.microsecond and (not valid or when > next(reversed(valid)))
        assert row["symbol"] == fund and row["symbol_id"] == SYMBOLS[fund]
        assert row["is_gap"] is False and row["gap_fill_method"] == 0
        assert type(row["volume"]) in (int, float) and float(row["volume"]).is_integer()
        assert type(row["trade_count"]) is int
        assert row["volume"] >= row["trade_count"] > 0
        assert all(0 < row["low"] <= row[key] <= row["high"] < math.inf for key in ("open", "close", "vwap"))
        valid[when] = row["trade_count"] >= 10 and row["volume"] >= 100
    assert 0 < len(valid) == int(h["x-row-count"]) <= 600
    assert int(h["x-bars-charged"]) == 100 * math.ceil(len(valid)/100)
    periods = [[valid.get(datetime(d.year, d.month, d.day, hour, 30, tzinfo=NY))
                for hour in (7, 8)] for d in days]
    passed = sum(map(all, periods))
    return dict(both=sum(None not in p for p in periods), sufficient=passed, eligible=passed >= 10)


def audit():
    dates = [date(2026, 11, 19) + timedelta(days=i) for i in range(23)]
    days = [d for d in dates if d.weekday() < 5 and d.isoformat() not in ("2026-11-26", "2026-11-27")]
    assert len(days) == 15
    packets = {}
    for fund in SYMBOLS:
        path = ROOT / (fund + ".json")
        mode = path.lstat().st_mode
        assert stat.S_ISREG(mode) and mode & 0o077 == 0
        packets[fund] = path.read_bytes()
    fingerprint = "".join(hashlib.sha256(p).hexdigest() for p in packets.values())
    assert hashlib.sha256(fingerprint.encode()).hexdigest() == DIGEST
    print(json.dumps({f: check(f, json.loads(p), days) for f, p in packets.items()}))


if __name__ == "__main__":
    audit()
