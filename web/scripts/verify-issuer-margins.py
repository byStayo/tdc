"""Confirm quarterly operating margins from filed XBRL, reported expectations and fund holdings.

The three dated issuer consensus observations were reviewed separately on December 13.
No rights to reproduce the tables, real-time forecast, historical model label or trade.
"""
import argparse
import hashlib
import importlib
import json
import os
import re
import tempfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

reports = importlib.import_module("verify-fund-reports")
sec, require, plain, issuer = reports.sec, reports.require, reports.plain, reports.issuer
WEB = Path(__file__).resolve().parents[1]
PACKAGE = Path(".consensus/private-sec-fund-reports/tsla-2026-q3")
REVIEW = "5d2d0843d879de3d13fc4fb909644c002a31d989ce50901e9c3821f2f6f62dc0"
SUBMISSIONS = "https://data.sec.gov/submissions/CIK0001318605.json"
EDGAR = "https://www.sec.gov/Archives/edgar/data/1318605/"
IR = "https://ir.tesla.com/press-release/earnings-consensus-{}-quarter-2026"
HOLDINGS = {"SPY": "0001410368-26-123764", "QQQ": "0001067839-26-000035"}


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def persist(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent) as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
        os.link(out.name, path)


def original(directory, key, url, originals, cutoff, reader):
    path = directory / key
    receipt = path.with_name(key + ".json")
    if reader and not (path.exists() or receipt.exists()):
        data = reader.get(url, 5_000_000)
        stamp = sec.utc(datetime.now(timezone.utc))
        meta = {"url": url, "responseUrl": url, "status": 200, "bytes": len(data),
                "sha256": sha(data), "retrievedAt": stamp}
        persist(path, data)
        persist(receipt, json.dumps(meta, sort_keys=True).encode())
    return reports.load(directory, key, url, originals, cutoff or datetime.now(timezone.utc))

# The earlier Item 2.02 each quarter covered deliveries, not financial results.
# Bind each estimate to the exact results announcement and 10-Q.
PERIODS = [
    ("first", "2026-01-01", "2026-03-31", "2026-04-22", "0001628280-26-026551", "0001628280-26-026673"),
    ("second", "2026-04-01", "2026-06-30", "2026-07-22", "0001628280-26-049213", "0001628280-26-049270"),
    ("third", "2026-07-01", "2026-09-30", "2026-10-21", "0001628280-26-066738", "0001628280-26-066775"),
]


def forecasts(data, cutoff):
    require(sha(data) == REVIEW, "Different reviewed issuer expectations")
    review = json.loads(data)
    require(review["method"] == "reviewed-tesla-operating-margin-2026-v1" and len(review["facts"]) == 3 and
            sec.timestamp(review["reviewedAt"]) <= cutoff, "Missing or late expectations review")
    for q, (r, period) in enumerate(zip(review["facts"], PERIODS), 1):
        ordinal, _, end, announced, *_ = period
        require(r["period"] == f"2026Q{q}" and r["url"] == IR.format(ordinal)
                and end < sec.iso_day(r["published"]).isoformat() < announced
                and type(r["meanTenths"]) is int and type(r["contributors"]) is int and r["contributors"] >= 3,
                "Expected a dated pre-announcement estimate for that quarter")
    return review


def verify_index(raw, filings, acc, day, form, name):
    indexes = [i for i, item in enumerate(filings["accessionNumber"]) if item == acc]
    require(len(indexes) == 1, "Ambiguous SEC filing")
    i = indexes[0]
    text = plain(raw)
    match = reports.unique(
        rf"SEC Accession No\. {acc} Filing Date (\d{{4}}-\d{{2}}-\d{{2}}) Accepted "
        r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) Documents \d+ Period of Report (\d{4}-\d{2}-\d{2})", text)
    filed, accepted, period = match
    clock = datetime.strptime(accepted, "%Y-%m-%d %H:%M:%S").replace(tzinfo=sec.NEW_YORK)
    label = "EXTRACTED XBRL INSTANCE DOCUMENT " + name + " XML" if form == "10-Q" else "8-K " + name + " iXBRL 8-K"
    require(f"Form {form} -" in text and "Tesla, Inc. (Filer) CIK : 0001318605 " in text and
            text.count(label) == 1 and f"/1318605/{acc.replace('-', '')}/{name}" in raw.decode() and
            filings["form"][i] == form and filings["primaryDocument"][i] == name.replace("_htm.xml", ".htm") and
            filings["reportDate"][i] == period == day and filings["filingDate"][i] == filed and
            sec.timestamp(filings["acceptanceDateTime"][i]) == clock and
            (form == "10-Q" or (filed == day and "2.02" in filings["items"][i].split(",") and "Item 2.02:" in text)),
            "Issuer, clock, item or accession mismatch")
    return {"accession": acc, "filed": filed, "acceptedAt": sec.utc(clock)}


def release(raw, end, announcement, ordinal):
    label = lambda s: sec.iso_day(s).strftime("%B %d, %Y").replace(" 0", " ")
    text = plain(raw)
    require(text.count("Item 2.02 Results of Operations and Financial Condition. On " + label(announcement) +
            ", Tesla, Inc. released its financial results for the quarter ended " + label(end) +
            " by posting its " + ordinal.title() + " Quarter 2026 Update") == 1,
            "Item 2.02 is not the matching quarterly earnings release")


def margin(raw, q, start, end):
    tags = ("Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "OperatingIncomeLoss")
    a = issuer.quarterly_dollars(raw, "0001318605", tags, start, end, "2026", str(q))
    require(a[tags[0]] == a[tags[1]], "Disagreeing consolidated revenue facts")
    value = Decimal(a["OperatingIncomeLoss"]) * 1000 / Decimal(a["Revenues"])
    return int(value.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def holding(root, fund, cutoff):
    folder = root / ".consensus/private-sec-etf-flows/v1" / fund / HOLDINGS[fund]
    for path in (folder.parent.parent.parent, folder.parent.parent, folder.parent):
        info = path.lstat()
        require(path.is_dir() and not path.is_symlink() and info.st_uid == os.getuid() and not info.st_mode & 0o077,
                "Expected private N-PORT archive")
    receipt = sec.read_receipt(folder, fund)
    require(receipt["periodEnd"] == PERIODS[-1][2] and receipt["symbol"] == fund and
            sec.timestamp(receipt["verifiedAt"]) <= cutoff, "Wrong N-PORT date or scope")
    data = sec.protected(folder / "filing.xml", 8_000_000)
    require(sha(data) == receipt["xmlSha256"], "Holding changed after verification")
    candidates = [row for row in ET.fromstring(data).findall(".//{*}invstOrSec")
                  if row.findtext("{*}cusip") == "88160R101" or
                  any(x.get("value") == "US88160R1014" for x in row.findall("{*}identifiers/{*}isin"))]
    require(len(candidates) == 1, "Missing or ambiguous share class")
    stock = candidates[0]
    fields = {"cusip": "88160R101", "assetCat": "EC", "payoffProfile": "Long", "invCountry": "US", "curCd": "USD", "units": "NS"}
    require([item.get("value") for item in stock.findall("{*}identifiers/{*}isin")] == ["US88160R1014"]
            and all(sec.value(stock, key) == value for key, value in fields.items())
            and sec.value(stock, "name") in ("Tesla Inc", "Tesla, Inc.")
            and min(Decimal(sec.value(stock, key)) for key in ("balance", "valUSD")) > 0, "Wrong holding")
    weight = Decimal(sec.value(stock, "pctVal"))
    require(0 < weight < 100, "Wrong weight")
    return receipt, int((weight * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))

def replay(root, cutoff, reader=None):
    directory = root / PACKAGE
    for folder in (directory.parent, directory):
        info = folder.lstat()
        require(folder.is_dir() and not folder.is_symlink() and info.st_uid == os.getuid() and not info.st_mode & 0o077,
                "Missing private report originals")
    review = forecasts(sec.protected(directory / "expectations.json", 2000), cutoff or datetime.now(timezone.utc))
    originals = {}

    def doc(name, url):
        return original(directory, name, url, originals, cutoff, reader)

    summary = json.loads(doc("filings", SUBMISSIONS))
    require(summary["cik"] == "0001318605" and summary["name"] == "Tesla, Inc.", "Different issuer submissions")
    filings = summary["filings"]["recent"]

    def filing(acc, form, day):
        directory_url = EDGAR + acc.replace("-", "") + "/"
        index = acc + "-index.htm"
        name = "tsla-" + day.replace("-", "") + ("_htm.xml" if form == "10-Q" else ".htm")
        stamp = verify_index(doc(index, directory_url + index), filings, acc, day, form, name)
        data = doc(name, directory_url + name)
        require(all(sec.timestamp(originals[key]["retrievedAt"]) > sec.timestamp(stamp["acceptedAt"])
                    for key in ["filings", index, name]), "Receipt before filing")
        return data, stamp

    quarters = []
    for q, (ordinal, start, end, announced, result_id, quarter_id) in enumerate(PERIODS, 1):
        r = review["facts"][q - 1]
        announcement, first = filing(result_id, "8-K", announced)
        release(announcement, end, announced, ordinal)
        xml, later = filing(quarter_id, "10-Q", end)
        require(first["acceptedAt"] < later["acceptedAt"], "Unexpected release order")
        actual = margin(xml, q, start, end)
        quarters.append({"periodEnd": end, "estimateDate": r["published"], "contributors": r["contributors"],
                         "expectedTenths": r["meanTenths"], "actualTenths": actual,
                         "announced": first, "reported": later})
    positions = {}
    for fund in HOLDINGS:
        receipt, bp = holding(root, fund, cutoff or datetime.now(timezone.utc))
        originals[fund] = {k: receipt[k] for k in ("verifiedAt", "indexSha256", "xmlSha256")}
        positions[fund] = {"weightBp": bp, "accession": receipt["accession"], "acceptedAt": receipt["acceptedAt"]}
    stamps = [sec.timestamp(review["reviewedAt"])]
    stamps.extend(sec.timestamp(r.get("retrievedAt") or r["verifiedAt"]) for r in originals.values())
    return {"quarters": quarters, "holdings": positions, "checkedAt": sec.utc(max(stamps)),
            "sha256": sha(json.dumps([REVIEW, originals], sort_keys=True, separators=(",", ":")).encode())}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=WEB)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--cutoff")
    mode.add_argument("--capture", action="store_true", help="Fetch missing SEC originals only")
    args = parser.parse_args()
    if args.capture:
        require(args.root == WEB, "Collect only on the publisher")
        fd = sec.collector_lock(WEB / PACKAGE)
        try:
            print(json.dumps(replay(WEB, None, sec.SecReader()), allow_nan=False))
        finally:
            os.close(fd)
    else:
        asof = sec.timestamp(args.cutoff)
        require(asof <= datetime.now(timezone.utc), "Future replay clock")
        print(json.dumps(replay(args.root, asof), allow_nan=False))
