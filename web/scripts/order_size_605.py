"""Match the two SEC Rule 605 venues on the same order sizes and lot types."""
from __future__ import annotations

import argparse
import datetime as dt
from fractions import Fraction
from html.parser import HTMLParser
import hashlib
import json
import os
from urllib.parse import urljoin
from zoneinfo import ZoneInfo

if __package__:
    from . import hrtf_605 as reports
else:
    import hrtf_605 as reports

INDEX = "https://www.janestreet.com/execution-quality-reports/"
JNST = reports.ROOT.parent / "jnst-v1"
METHOD = "sec-covered-order-size-v1"
CENTERS = ("HRTF", "JNST")
SIZES = reports.BUCKETS - {"0"}


class Directory(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = set()

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            href = dict(attrs).get("href")
            if href:
                self.urls.add(urljoin(INDEX, href))


def collect(code):
    # Take the period already verified for the HRTF comparison, including when
    # one venue publishes first. Do not search back to find a convenient pair.
    now = dt.datetime.now(ZoneInfo("America/New_York")).strftime("%Y%m")
    reports.require(code in (reports.previous(now), reports.previous(reports.previous(now))),
                    "An eligible HRTF pair is required")
    months = [reports.previous(code), code]
    if all((JNST / m).is_dir() for m in months):
        return
    with reports.get(INDEX) as source:
        body = source.read(500001)
        reports.require(source.url == INDEX and source.status == 200 and
                        source.headers.get_content_type() == "text/html" and 0 < len(body) <= 500000,
                        "Unexpected JNST directory")
    listing = Directory()
    listing.feed(body.decode("utf-8"))
    listing.close()
    reports.require(all(reports.source(m, ext, "JNST") in listing.urls for m in months for ext in reports.LIMITS),
                    "The corresponding JNST months have not both appeared")
    for m in months:
        reports.fetch_month(m, JNST, "JNST")


def ratios(tables):
    """Same exact four sets of (ETF, lot, size) before computing any share."""
    reports.require(len(tables) == 4 and all(set(t) == set(tables[0]) for t in tables),
                    "Different SEC order groups across centers or months")
    keys = set(tables[0])
    reports.require({k[0] for k in keys} == set(reports.FUNDS) and
                    all(type(n) is int and 0 < n < 10**13 for table in tables for n in table.values()),
                    "Missing or invalid covered order counts")
    result = [{} for _ in tables]
    for symbol in reports.FUNDS:
        cells = sorted(k for k in keys if k[0] == symbol)
        reports.require({k[1] for k in cells} == {"ODD", "ROUND"} and {k[2] for k in cells} == SIZES,
                        "Incomplete matched order sizes")
        for target, table in zip(result, tables):
            lower = sum(table[k] for k in cells if k[2] == "250")
            total = sum(table[k] for k in cells)
            reports.require(0 < lower < total, "Invalid small-order denominator")
            target[symbol] = Fraction(lower, total)
    return result


def compare(code, cutoff, hrtf=reports.ROOT, jnst=JNST):
    months = (reports.previous(code), code)
    evidence = []
    orders = []
    for center, root in zip(CENTERS, (hrtf, jnst)):
        for period in months:
            table = {}
            evidence.append(reports.review(root, period, cutoff, reporter=center, order_counts=table))
            orders.append(table)
    primary = reports.summarized(code, evidence[0], evidence[1])
    parts = ratios(orders)
    changes = {
        center: {symbol: round(10000 * (parts[i+1][symbol] - parts[i][symbol]))
                 for symbol in reports.FUNDS}
        for center, i in zip(CENTERS, (0, 2))
    }
    manifests = [row[0] for row in evidence]
    raw = json.dumps(manifests, sort_keys=True, separators=(",", ":")).encode()
    return dict(primary=primary, mix=dict(
        method=METHOD, prior=primary["prior"], session=primary["session"],
        retrievedAt=max(d[k]["retrievedAt"] for d in manifests for k in reports.LIMITS),
        sha256=hashlib.sha256(raw).hexdigest(), hrtf=primary["sha256"],
        groups=len(orders[0]), changes=changes))


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--capture", metavar="YYYYMM")
    group.add_argument("--replay", metavar="YYYYMM")
    parser.add_argument("--cutoff")
    args = parser.parse_args()
    code = args.capture or args.replay
    reports.month(code)
    if args.capture:
        reports.require(not args.cutoff, "Cannot select a receipt time for capture")
        collect(code)
    cutoff = args.cutoff or reports.stamp()
    reports.require(reports.clock(cutoff) <= dt.datetime.now(reports.UTC), "Future comparison cutoff")
    print(json.dumps(compare(code, cutoff), separators=(",", ":")))


if __name__ == "__main__":
    main()
