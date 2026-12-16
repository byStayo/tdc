"""Independent target/close arithmetic using the same verified SEC roster.

Do not print original targets, market prices or source links. The command
refuses partial delivery and never starts a new collection.
"""
from collections import Counter, defaultdict
import csv
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
import hashlib
from io import StringIO
import json
from pathlib import Path
import subprocess
from zoneinfo import ZoneInfo

from analyst_distance import universe, sec, members

ROOT = Path(__file__).resolve().parents[1]
NY = ZoneInfo("America/New_York")


def require(valid):
    if not valid:
        raise ValueError("Analyst comparison failed independent review")


def read(path):
    return json.loads(sec.protected(path, 4_000_000))


def main():
    command = ["node", "--experimental-strip-types", "scripts/analyst-distance.ts"]
    audit = json.loads(subprocess.run(command, cwd=ROOT, check=True, capture_output=True).stdout)
    first, last = audit["from"], audit["through"]
    data = ROOT / ".consensus/private-analyst-distance/v1" / last
    csv_file = read(data / "targets.json")
    require(hashlib.sha256(csv_file["csv"].encode()).hexdigest() == csv_file["sha256"])
    _, holdings = universe(sec.timestamp(csv_file["asOf"]))
    records = defaultdict(lambda: defaultdict(list))
    for r in csv.DictReader(StringIO(csv_file["csv"])):
        if r["status"] != "retracted" and first <= r["said_date"] <= last and r["horizon_note"] == "12-month default horizon":
            records[(r["ticker"], r["firm"])][r["said_date"]].append(r)
    controls = {}
    actual = {}
    distinct = set()
    sessions = set()
    # Derive valid dates directly from the regular-session originals. All
    # 84 ordered dates must agree across every stock and the publication.
    for file in sorted(data.glob("*.json")):
        ticker = file.stem
        if not ticker.isupper() or not ticker.isalpha():
            continue
        packet = read(file)
        require(packet["fund"] == ticker and packet["headers"]["x-hours"] == "regular" and
                packet["headers"]["x-feed"] == "consolidated" and
                hashlib.sha256(packet["text"].encode()).hexdigest() == packet["sha256"])
        series = {}
        for raw in packet["text"].splitlines():
            bar = json.loads(raw, parse_float=Decimal)
            stamp = datetime.fromisoformat(bar["timestamp"].replace("Z", "+00:00")).astimezone(NY)
            d = stamp.date().isoformat()
            if first <= d <= last:
                require(stamp.weekday() < 5 and stamp.hour == stamp.minute == stamp.second == 0 and
                        bar["symbol"] == ticker and not bar["is_gap"] and bar["trade_count"] > 0 and
                        bar["low"] <= bar["close"] <= bar["high"] and d not in series)
                series[d] = Decimal(bar["close"])
        require(len(series) == 84 and min(series) == first and max(series) == last and list(series) == sorted(series))
        sessions.add(tuple(series))
        controls[ticker] = series
    require(len(sessions) == 1)
    dates = next(iter(sessions))
    covered = set()
    for fund, (period, companies) in holdings.items():
        latest, firms, totals = [], set(), Counter()
        for (ticker, bank), by_date in records.items():
            if ticker not in companies or len(by_date) < 2:
                continue
            a, b = sorted(by_date, reverse=True)[:2]
            if not (a in dates and b in dates):
                continue
            if any(members.name_key(row["company"]) != companies[ticker] for row in by_date[a]+by_date[b]):
                continue
            if {row["source_url"] for row in by_date[a]} & {row["source_url"] for row in by_date[b]}:
                continue
            values = [{Decimal(row["target"]) for row in by_date[d]} for d in (a,b)]
            if any(len(nums) != 1 for nums in values):
                continue
            require(ticker in controls)
            gaps = []
            for d, nums in zip((a, b), values):
                close = controls[ticker][d]
                bp = ((nums.pop() - close) * Decimal(10_000)) / close
                gaps.append(bp.to_integral_value(rounding=ROUND_HALF_UP))
            totals[ticker] += (gaps[0] > gaps[1]) - (gaps[0] < gaps[1])
            firms.add(bank)
            latest.append(a)
            distinct.add((ticker,bank,a,b))
            covered.add(ticker)
        actual[fund] = dict(fund=fund, holdings=period, companies=len(totals), latest=max(latest), firms=len(firms),
                            pairs=len(latest), wider=sum(n>0 for n in totals.values()),
                            narrower=sum(n<0 for n in totals.values()), tied=sum(n==0 for n in totals.values()))
    require(len(actual)==4 and actual=={r["fund"]:r for r in audit["result"]})
    print(json.dumps(dict(through=last, checked=len(actual), uniqueCompanies=len(covered), distinctPairs=len(distinct),
                          stockSessions=len(covered)*len(dates), comparisons=sum(r["pairs"] for r in actual.values()))))


if __name__ == "__main__":
    main()
