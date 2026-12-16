"""Reproduce Tesla's two quarterly EPS comparisons, keeping both bases separate.

The archived estimates are six individually reviewed company survey facts.
Read only local receipts unless explicitly capturing missing SEC exhibits.
"""
import argparse
import importlib
import json
import os
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

margin = importlib.import_module("verify-issuer-margins")
sec, require, unique = margin.sec, margin.require, margin.reports.unique
REVIEW = "c1643ac06d704f4cb57126d3165193791643fe5a3d6cb43ef27e02b3d8037a1c"
EXHIBITS = ("exhibit991.htm", "exhibit991.htm", "exhibit9914.htm")
SHARE = r"(?:\d+\.\d{2}|\(\d+\.\d{2}\))"
LABEL = "EPS attributable to common stockholders, diluted "
X = "{http://www.xbrl.org/2003/instance}"


def cents(value):
    return int(Decimal(value.replace("(", "-").replace(")", "")) * 100)


def exhibit(text, q):
    # Both the financial summary and reconciliation must contain all five
    # displayed quarters in chronological order, ending in the quarter at issue.
    headers = " ".join(f"Q{(n % 4)+1}-{2025+n//4}" for n in range(q-1, q+4)) + " "
    summary = headers + "YoY Total automotive revenues "
    bridge = headers + "Net income attributable to common stockholders (GAAP) "
    require(text.count(summary) == text.count(bridge) == 1 and text.index(summary) < text.index(bridge),
            "Missing or duplicated quarter header")
    a = text[text.index(summary):text.index(bridge)]
    b = text[text.index(bridge):]
    rows = []
    for basis in ("GAAP", "non-GAAP"):
        label = LABEL + "(" + basis + ") "
        pattern = re.escape(label) + " ".join([f"({SHARE})"] * 5) + r" (?!\(?\d+\.\d{2}\b)"
        require(a.count(label) == b.count(label) == 1 and a.index(label) < 1600 and b.index(label) < 2250,
                "Ambiguous EPS rows")
        left, right = unique(pattern, a), unique(pattern, b)
        require(left == right, "Financial summary and reconciliation disagree")
        rows.append(tuple(map(cents, left)))
    require("Stock-based compensation expense, net of tax, per share" in b and
            "Shares used in EPS calculation, diluted (GAAP and non-GAAP)" in b,
            "Missing per-share reconciliation")
    return list(zip(*rows))


def quarterly_gaap(raw, start, end, q):
    root = ET.fromstring(raw)
    contexts = root.findall(X + "context")
    require(len({c.get("id") for c in contexts}) == len(contexts), "Duplicate XBRL context")
    accepted = set()
    for c in contexts:
        if c.findtext(f"{X}period/{X}startDate") != start or c.findtext(f"{X}period/{X}endDate") != end:
            continue
        entity = c.find(X + "entity")
        if entity is None or entity.find(X + "segment") is not None or c.find(X + "scenario") is not None:
            continue
        ident = entity.find(X + "identifier")
        if ident is not None and ident.text == "0001318605" and ident.get("scheme") == "http://www.sec.gov/CIK":
            accepted.add(c.get("id"))
    year = 2025 if q == 1 else 2026
    items = [node for node in root.findall(f"{{http://fasb.org/us-gaap/{year}}}EarningsPerShareDiluted")
             if node.get("contextRef") in accepted]
    require(len(items) == 1, "Expected one consolidated diluted EPS fact for this quarter")
    item = items[0]
    units = [u for u in root.findall(X + "unit") if u.get("id") == item.get("unitRef")]
    require(len(units) == 1 and item.get("decimals") == "2" and
            re.fullmatch(r"-?\d+\.\d{2}", item.text or ""), "Expected earnings in cents per share")
    divide = units[0].find(X + "divide")
    require(len(units[0]) == 1 and divide is not None and len(divide) == 2 and
            [n.text for n in divide.findall(f"{X}unitNumerator/{X}measure")] == ["iso4217:USD"] and
            [n.text for n in divide.findall(f"{X}unitDenominator/{X}measure")] == ["shares"],
            "Expected USD per share")
    return cents(item.text)


def replay(root, cutoff, reader=None):
    # Recheck the exact 8-K, 10-Q and both positions. The hash binds their
    # original response receipts and the previously reviewed survey dates.
    base = margin.replay(root, cutoff)
    directory = root / margin.PACKAGE
    raw = sec.protected(directory / "eps-expectations.json", 2000)
    require(margin.sha(raw) == REVIEW, "Different EPS survey review")
    survey = json.loads(raw)
    review_time = sec.timestamp(survey["reviewedAt"])
    require(review_time <= (cutoff or datetime.now(timezone.utc)) and
            survey["method"] == "reviewed-tesla-quarterly-mean-eps-2026-v1" and len(survey["facts"]) == 3,
            "Missing, late or incomplete EPS review")
    receipts, rows, prior = {}, [], []
    for q, (ordinal, start, end, announced, acc, _) in enumerate(margin.PERIODS, 1):
        fact, period, name = survey["facts"][q-1], base["quarters"][q-1], EXHIBITS[q-1]
        require(fact["period"] == f"2026Q{q}" and fact["published"] == period["estimateDate"] and
                fact["url"] == margin.IR.format(ordinal) and end < fact["published"] < announced,
                "Wrong survey, publication date or quarter")
        url = margin.EDGAR + acc.replace("-", "") + "/" + name
        index = sec.protected(directory / (acc + "-index.htm"), 800_000)
        require(margin.plain(index).count("2 EX-99.1 " + name + " EX-99.1 ") == 1 and
                index.decode().count(url.removeprefix("https://www.sec.gov")) == 1, "Wrong 8-K exhibit")
        key = acc + "-eps.htm"
        data = margin.original(directory, key, url, receipts, cutoff, reader)
        require(sec.timestamp(receipts[key]["retrievedAt"]) > sec.timestamp(period["announced"]["acceptedAt"]),
                "Exhibit receipt predates release")
        series = exhibit(margin.plain(data), q)
        require(series[-q:-1] == prior, "Comparative quarters changed")
        prior.append(series[-1])
        xml = sec.protected(directory / ("tsla-" + end.replace("-", "") + "_htm.xml"), 5_000_000)
        require(quarterly_gaap(xml, start, end, q) == series[-1][0], "10-Q and GAAP release disagree")
        row = {"periodEnd": end, "estimateDate": fact["published"], "survey": fact["url"],
               "announced": announced, "exhibit": url}
        for basis, value in zip(("gaap", "nonGaap"), series[-1]):
            f = fact[basis]
            require(type(f["meanCents"]) is int and type(f["inputs"]) is int and f["inputs"] >= 3,
                    "Incomplete analyst survey")
            row[basis] = {**f, "actualCents": value}
        rows.append(row)
    stamps = [review_time, sec.timestamp(base["checkedAt"])]
    stamps.extend(sec.timestamp(d["retrievedAt"]) for d in receipts.values())
    record = [REVIEW, base["sha256"], receipts]
    return {"quarters": rows, "lastFiledAt": base["quarters"][-1]["reported"]["acceptedAt"],
            "checkedAt": sec.utc(max(stamps)), "holdings": base["holdings"],
            "sha256": margin.sha(json.dumps(record, sort_keys=True, separators=(",", ":")).encode())}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=margin.WEB)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--cutoff")
    mode.add_argument("--capture", action="store_true")
    args = parser.parse_args()
    if args.capture:
        require(args.root == margin.WEB, "Collect only on the publisher")
        fd = sec.collector_lock(margin.WEB / margin.PACKAGE)
        try:
            print(json.dumps(replay(args.root, None, sec.SecReader()), allow_nan=False))
        finally:
            os.close(fd)
    else:
        at = sec.timestamp(args.cutoff)
        require(at <= datetime.now(timezone.utc), "Future replay clock")
        print(json.dumps(replay(args.root, at), allow_nan=False))
