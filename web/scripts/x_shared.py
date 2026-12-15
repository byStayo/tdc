"""Price-free audit of split X mentions. Persist eligible aggregates only."""
import calendar
import csv
import fcntl
from hashlib import sha256
import json
import os
import sys
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from trading_commodity_source import private, read_file, seal
from x_overlap import WEB, QUERIES, MINIMUM, count_partition, history

METHOD = "x-shared-attention-five-funds-v1"
ROOT = WEB / ".consensus/private-research" / METHOD
PLAN = "5204d48e81b92eb4f59d494d82ae24ad878bae7043bf3aa6341f6f601ef26ef8"
MANIFEST = "45cca16bdbf688d36f1e421b6e8dafc86c626a42269d0ec73169f9ad9cdfd212"
FUNDS = history.FUNDS


class AuditError(ValueError):
    pass


def require(ok, message):
    if not ok:
        raise AuditError(message)


def compact(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True).encode()


def inventory():
    manifest = (WEB/"scripts/x-shared-inventory.json").read_bytes()
    plan = (WEB/"docs/X_SHARED_ATTENTION.md").read_bytes()
    require(sha256(plan).hexdigest() == PLAN and sha256(manifest).hexdigest() == MANIFEST,
            "Review the historical study terms")
    source = json.loads(manifest)
    require(source["funds"] == list(FUNDS) and source["revision"] == history.REVISION and
            len(source["months"]) == 28, "Different partitions")
    return source["months"]


def control():
    days = history.extract(history.ROOT, False)["days"]
    queries = {}
    with history.original(history.ROOT, "daily_collection_counts.csv", False).open(newline="") as f:
        for row in csv.DictReader(f):
            d, key = row["date"], row["collection"]
            require(key in QUERIES and (d, key) not in queries, "Unknown or repeated query")
            queries[d, key] = int(row["tweets"])
    return days, queries


def month_days(month):
    n = calendar.monthrange(*map(int, month.split("-")))[1]
    return [month + "-" + str(i).zfill(2) for i in range(1, n+1)]


def collect(month, size, digest):
    url = history.BASE + "tweet_ids/tweets_" + month + ".parquet"
    request = Request(url, headers={"User-Agent": "TheDailyConsensus/1.0 (https://thedailyconsensus.com)"})
    with urlopen(request, timeout=90) as response:
        require(response.status == 200 and urlsplit(response.geturl()).scheme == "https",
                "Expected complete HTTPS delivery")
        raw = response.read(size + 1)
    return count_partition(raw, size, digest, None, FUNDS, month_days(month), QUERIES, split=True)


def day_inputs(day, controls):
    stats, counts = controls
    n, a = zip(*(stats.get(day, {}).get(f, (0, 0)) for f in FUNDS))
    groups = {q: counts.get((day, q), 0) for q in QUERIES}
    return list(n), list(a), groups


def eligible(day, row, controls):
    n, a, groups = day_inputs(day, controls)
    require(groups == row["queries"] and max(groups.values()) <= row["observed"] <= sum(groups.values()),
            "Query inventory changed")
    require(dict(zip(FUNDS,n)) == row["mentions"] and max(n) <= row["records"] <= row["observed"] and
            0 <= row["originals"] <= row["records"], "Mention inventory changed")
    units = [row["units"][f] for f in FUNDS]
    validate_counts(n, units, row["records"], row["multiple"])
    if min(a) < MINIMUM:
        return None
    return [day, n, a, units, row["records"], row["multiple"],
            sum(v > 0 for v in groups.values()), groups["cashtag_search"] > 0]


def validate_counts(n, units, posts, multiple):
    require(len(units) == len(n) == 5 and all(type(k) is int and k >= 0 for k in [posts, multiple, *units]) and
            max(n) <= posts and multiple <= posts and multiple <= sum(n)-posts <= 4*multiple and
            sum(units) == 60*posts and all(12*v <= w <= 60*v for v,w in zip(n,units)),
            "Split observations do not conserve post totals")


def validate_month(month, data, controls):
    expected = [day for day in month_days(month) if min(day_inputs(day, controls)[1]) >= MINIMUM]
    require([row[0] for row in data] == expected, "Wrong privacy screen")
    for day, n, a, units, posts, multiple, count, search in data:
        mentions, authors, groups = day_inputs(day, controls)
        require(n == mentions and a == authors and count == sum(v > 0 for v in groups.values())
                and search is (groups["cashtag_search"] > 0), "Source controls disagree")
        validate_counts(n, units, posts, multiple)


def protect(path, payload):
    record = compact({"payload":payload, "sha256":sha256(compact(payload)).hexdigest()})
    if not path.exists():
        seal(path, record)
    require(record == read_file(path), "Different prior capture")
    return sha256(record).hexdigest()


def capture(allow):
    catalog = inventory()
    print("Checking original ticker and query inventories", flush=True)
    controls = control()
    kept, hashes = [], []
    for month, (size, digest) in catalog.items():
        path = ROOT/(month + ".json")
        if path.exists():
            data = json.loads(read_file(path))["payload"]["days"]
        else:
            require(allow, "Missing historical month")
            print("Reading", month, flush=True)
            rows = collect(month, size, digest)
            require(list(rows) == month_days(month), "Different calendar")
            data = [rec for day,row in rows.items() if (rec := eligible(day, row, controls)) is not None]
        validate_month(month, data, controls)
        hashes.append(protect(path, dict(month=month, sha256=digest, plan=PLAN, days=data)))
        kept.extend(data)
    result = {"method":METHOD, "plan":PLAN, "manifest":MANIFEST, "receipts":hashes, "days":kept}
    if not allow:
        require((ROOT/"source.json").is_file(), "Run the complete capture first")
    check = protect(ROOT/"source.json", result)
    print(json.dumps(dict(months=len(catalog), eligibleDays=len(kept), sha256=check,
                          posts=sum(r[4] for r in kept), multiple=sum(r[5] for r in kept),
                          mentions=sum(sum(r[1]) for r in kept), outcomesRead=0)))


if __name__ == "__main__":
    os.umask(0o077)
    if sys.argv[1:] not in ([], ["--collect"]):
        sys.exit("Expected [--collect]")
    allow = len(sys.argv) == 2
    try:
        private(ROOT.parent, allow)
        private(ROOT, allow)
        with (ROOT/"capture.lock").open("a+b") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            capture(allow)
    except HTTPError as exc:
        sys.exit("Monthly file unavailable, HTTP " + str(exc.code))
    except (KeyboardInterrupt, SystemExit):
        raise
    except Exception as exc:
        # Never forward Arrow exceptions, keys or signed delivery URLs to a log.
        safe = ("Unexpected key format", "Source dates disagree with UTC", "Changed X inventory",
                "Unexpected X partition", "Unexpected source population", "Missing or repeated post key")
        message = str(exc) if isinstance(exc, AuditError) or str(exc) in safe else type(exc).__name__
        sys.exit("Review the last monthly file and source checks. " + message)
