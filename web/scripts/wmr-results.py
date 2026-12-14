"""World Money Roadmap CC BY 4.0 data. Index new releases for review, never auto-approve.

Only the downloadable tables and their data dictionary are requested. No prices,
page scraping for analysts or downstream requests to links in the tables.
"""
import argparse
import csv
import hashlib
import importlib
import io
import json
import os
import re
import tempfile
import urllib.request
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

reports = importlib.import_module("verify-fund-reports")
sec, require = reports.sec, reports.require
WEB = Path(__file__).resolve().parents[1]
DIR = Path(".consensus/private-wmr")
BASE = "https://www.worldmoneyroadmap.com/en/data/"
FILES = {"listing": "", "earnings": "earnings-results.csv", "macro": "econ-results.csv"}
REVIEW = {
    "listing": "f21a6c4411b3ecf050f4eb01c1482a6518761ffb753c3b2f6a8f988d930269ad",
    "earnings": "e5888682b11a4ad594557d1dc1e16b145b099e9c7596eb77d04c3bb2e6f41421",
    "macro": "f2528bde7a7d1c87bc8a0b46a0636e9c4f9564aadc2cc0c8753eeada343428bb",
}
COLUMNS = {
    "earnings": "date ticker company quarter timing eps eps_basis eps_estimate revenue_bn revenue_currency move_pct_first_close note filing_url",
    "macro": "date_kst time_kst country indicator item actual forecast prior actual_minus_forecast source_name source_url",
}
LIMIT = 1_000_000


def private(path):
    info = path.lstat()
    require(path.is_dir() and not path.is_symlink() and info.st_uid == os.getuid() and
            not info.st_mode & 0o077, "Expected a private results directory")


def table(key, data):
    rows = csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
    require(rows.fieldnames == COLUMNS[key].split(), "Unreviewed WMR columns")
    result = list(rows)
    require(0 < len(result) <= 10000 and all(None not in r and None not in r.values() for r in result),
            "Incomplete WMR table")
    for r in result:
        sec.iso_day(r["date" if key == "earnings" else "date_kst"])
    return result


def licence(data):
    text = reports.plain(data)
    require(all(f in text for f in FILES.values() if f) and
            text.count("Compiled by WMR. Free to reuse with credit") == 2 and
            data.count(b"https://creativecommons.org/licenses/by/4.0/") >= 2 and
            re.search(r"License Compiled by WMR\..{0,93}CC BY 4\.0 .{0,89}Columns date_kst", text) and
            re.search(r"License Compiled by WMR\..{0,93}CC BY 4\.0 .{0,89}Columns date, ticker", text),
            "Check the World Money Roadmap attribution licence before using this revision")


def read(root, key, digest, cutoff):
    base = root / DIR
    directory = base / (key + "-" + digest[:12])
    private(base)
    private(directory)
    meta = json.loads(sec.protected(directory / "source.json", 1500))
    raw = sec.protected(directory / "original", LIMIT)
    require(set(meta) == {"source", "sha256", "retrievedAt", "sent", "lastModified"} and
            meta["source"] == BASE + FILES[key] and
            hashlib.sha256(raw).hexdigest() == meta["sha256"] == digest, "WMR origin or digest mismatch")
    stamp = sec.timestamp(meta["retrievedAt"])
    require(stamp <= cutoff and abs(stamp - parsedate_to_datetime(meta["sent"])) <= timedelta(minutes=5),
            "WMR capture outside the permitted window")
    if key == "listing":
        licence(raw)
        return meta, None
    return meta, table(key, raw)


class DirectOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Unexpected WMR redirect")


def collect(root, key):
    url = BASE + FILES[key]
    request = urllib.request.Request(url, headers={
        "User-Agent": "DailyConsensusResearch/1.0 (+https://thedailyconsensus.com)"})
    with urllib.request.build_opener(DirectOnly).open(request, timeout=10) as response:
        raw = response.read(LIMIT + 1)
        require(response.status == 200 and response.url == url and 0 < len(raw) <= LIMIT,
                "Unexpected WMR response")
        digest = hashlib.sha256(raw).hexdigest()
        meta = {"source": url, "sha256": digest, "sent": response.headers.get("Date"),
                "lastModified": response.headers.get("Last-Modified"),
                "retrievedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")}
    base = root / DIR
    directory = base / (key + "-" + digest[:12])
    if not directory.exists():
        # Unchanged bytes must keep their first verified observation time.
        with tempfile.TemporaryDirectory(dir=base) as tmp:
            work = Path(tmp) / "bundle"
            work.mkdir(mode=0o700)
            (work / "original").write_bytes(raw)
            (work / "source.json").write_text(json.dumps(meta))
            os.rename(work, directory)
    return read(root, key, digest, datetime.now(timezone.utc))


def candidates(tables):
    return {
        "earnings": [r for r in tables["earnings"] if r["eps_basis"] == "adjusted" and r["eps_estimate"]],
        "macro": [r for r in tables["macro"] if r["country"] == "US" and r["forecast"] and
                  re.search(r"\badjusted EPS\b", r["item"], re.I)],
    }


def inventory(root, refresh=False):
    receipts, tables = {}, {}
    for key in FILES:
        receipts[key], tables[key] = (collect(root, key) if refresh else
            read(root, key, REVIEW[key], datetime.now(timezone.utc)))
    counts = candidates(tables)
    changed = [key for key, meta in receipts.items() if meta["sha256"] != REVIEW[key]]
    return {"status": "review_required" if changed else "matches_review", "changed": changed,
            "checkedAt": sec.utc(datetime.now(timezone.utc)),
            "versions": {k: m["sha256"] for k, m in receipts.items()},
            "earningsRows": len(tables["earnings"]), "calendarRows": len(tables["macro"]),
            "adjustedPairs": sum(map(len, counts.values())),
            "lastResultDay": max([r["date"] for r in counts["earnings"]] +
                                 [r["date_kst"] for r in counts["macro"]], default=None)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collect", action="store_true")
    args = parser.parse_args()
    if args.collect:
        os.umask(0o077)
        sec.private_dir(WEB / DIR)
        lock = sec.collector_lock(WEB / DIR)
        try:
            print(json.dumps(inventory(WEB, True)))
        finally:
            os.close(lock)
    else:
        print(json.dumps(inventory(WEB)))
