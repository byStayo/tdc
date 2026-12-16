"""Check the aggregate against the immutable analyst response texts with Decimal."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / ".consensus"
ET = ZoneInfo("America/New_York")
NAMES = {"shared": ["AAPL", "AMD", "MSFT", "NVDA", "QCOM"],
         "IWM": ["TWST", "TXG", "UMBF", "BTSG", "GKOS"],
         "DIA": ["GS", "CAT", "MSFT", "UNH", "AMGN"]}


def check(ok):
    if not ok:
        raise ValueError("Weekly analyst evidence differs")


def stamp(raw):
    check(raw.endswith("Z"))
    return datetime.fromisoformat(raw[:-1] + "+00:00").astimezone(ET)


def original(day, edition, group, start, end):
    day_id = day.date().isoformat()
    check(edition.startswith(day_id + "T") and "/" not in edition and ".." not in edition)
    raw = (ROOT / "public/consensus" / (edition + ".json")).read_bytes()
    issue = json.loads(raw)
    witnessed = json.loads((STORE / "private-preopen" / day_id / (edition + ".json")).read_bytes())
    cutoff, issued, observed = map(stamp, (issue["cutoff"], issue["issuedAt"], witnessed["observedAt"]))
    check(cutoff.date() == day.date() and cutoff <= issued <= observed < day.replace(hour=9, minute=30))
    check(witnessed["archiveSha256"] == sha256(raw).hexdigest()
          and issue["id"] == witnessed["edition"] == edition and witnessed["session"] == day_id)
    source = "issuer-price-target-breadth" if group == "shared" else "issuer-target-changes-" + group.lower()
    row, = [r for r in issue["signals"] if r["id"] == source]
    if group == "shared":
        item = json.loads((STORE / "private-sentisense/issuer-estimates-v1" / (day_id + "-history.json")).read_bytes())
        packet = item["packet"]
        check(sha256(json.dumps(packet, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest() == item["sha256"])
    else:
        item = json.loads((STORE / "private-sentisense/issuer-universe-v1" / (day_id + "-" + group + ".json")).read_bytes())
        packet = item
        check(item["fund"] == group)
    check(len(packet["originals"]) == 5 and packet["day"] == day_id and item["sha256"] == row["source"]["sha256"])
    result = {}
    for name, doc in zip(NAMES[group], packet["originals"]):
        check(sha256(doc["text"].encode()).hexdigest() == doc["sha256"])
        data = json.loads(doc["text"], parse_float=Decimal)["data"]
        fetched = stamp(doc["retrievedAt"])
        check(data["ticker"] == name and fetched.date() == day.date() and fetched <= cutoff)
        check(doc["route"] == f"analyst/{name}/consensus/history?from={(day.date()-timedelta(days=30)).isoformat()}"
              f"&to={(day.date()-timedelta(days=1)).isoformat()}&limit=30")
        for date in (start, end):
            point, = [r for r in data["history"] if r["snapshotDate"] == date]
            count, mean = point["numberOfAnalysts"], point["targetMean"]
            at = stamp(point["observedAt"])
            check(at.date().isoformat() == date and at < fetched and at.timestamp() == point["observedAtEpoch"])
            check(type(count) is int and count >= 3 and 0 < point["targetLow"] <= mean <= point["targetHigh"])
            result[name, date] = (count, mean, point["targetLow"], point["targetHigh"], at)
    return result


def verify():
    run = subprocess.run(["node", "--experimental-strip-types", "scripts/check-weekly-targets.ts"],
                         cwd=ROOT, capture_output=True, timeout=70, check=True)
    data = json.loads(run.stdout)
    w = data["window"]
    begin, end = w["from"], w["through"]
    days = [datetime.fromisoformat(day).replace(tzinfo=ET) for day in w["days"]]
    as_of = stamp(data["asOf"])
    check(as_of <= datetime.now(timezone.utc) and as_of < stamp(w["expires"]))
    check(days[0] < days[1] < as_of and begin < end < w["days"][0])
    monday = days[0].date() - timedelta(days=days[0].weekday())
    for date, weeks in ((begin, 2), (end, 1)):
        delta = (datetime.fromisoformat(date).date() - monday).days + 7 * weeks
        check(0 <= delta <= 4)
    check([r["group"] for r in data["groups"]] == list(NAMES))
    for row in data["groups"]:
        group = row["group"]
        first, second = [original(d, edition, group, begin, end) for d, edition in zip(days, row["issues"])]
        check(first == second)
        counts = dict.fromkeys(["higher", "lower", "unchanged", "uncertain"], 0)
        for name in NAMES[group]:
            n, a = first[name, begin][:2]
            m, b = first[name, end][:2]
            bucket = "uncertain" if n != m else "higher" if b > a else "lower" if b < a else "unchanged"
            counts[bucket] += 1
        check(counts["uncertain"] <= 2 and all(counts[key] == row[key] for key in counts))
    print(f"Verified {begin} to {end} using 60 endpoint readings in 30 deliveries and two opening editions.")


if __name__ == "__main__":
    try:
        verify()
    except Exception:
        sys.exit("Weekly checks incomplete. Inspect the original opening and company records locally.")
