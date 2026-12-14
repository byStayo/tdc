"""Compare original EDGAR notices with later public Form 4 disclosures.

This read-only join never asserts that a proposal caused a particular trade.
Keep filer identifiers in memory. Output counts only, never people or prices.
"""
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal
import json
from pathlib import Path
import re
import runpy
import sys
from xml.etree import ElementTree as ET


FORM144 = runpy.run_path(str(Path(__file__).with_name("parse-sec-form144.py")))
COMMON = {"common", "common stock", "common shares"}


def require(condition):
    if not condition:
        raise ValueError("SEC disclosure comparison needs source review")


def field(node, path):
    found = node.findall(path)
    require(len(found) == 1 and (found[0].text or "").strip())
    return found[0].text.strip()


def identifier(value):
    require(re.fullmatch(r"[0-9]{1,10}", value) and int(value) > 0)
    return value.zfill(10)


def parse_filing(document, issuer):
    text = document["text"]
    require("<!DOCTYPE" not in text and "<!ENTITY" not in text)
    root = ET.fromstring(text)
    start = field(root, "periodOfReport")
    require(root.tag == "ownershipDocument" and field(root, "documentType") == "4")
    require(identifier(field(root, "issuer/issuerCik")) == issuer)
    require(start == document["reportDate"] == date.fromisoformat(start).isoformat())
    owners = [identifier(field(owner, "reportingOwnerId/rptOwnerCik")) for owner in root.findall("reportingOwner")]
    require(owners and len(owners) == len(set(owners)))
    transactions = []
    for row in root.findall("nonDerivativeTable/nonDerivativeTransaction"):
        if field(row, "transactionCoding/transactionCode") != "S":
            continue
        day = field(row, "transactionDate/value")
        require(start <= day <= document["filingDate"] and date.fromisoformat(day).isoformat() == day)
        require(field(row, "transactionCoding/transactionFormType") == "4")
        require(field(row, "transactionAmounts/transactionAcquiredDisposedCode/value") == "D")
        if field(row, "transactionCoding/equitySwapInvolved") not in {"0", "false"}:
            continue
        if field(row, "ownershipNature/directOrIndirectOwnership/value") != "D":
            continue
        quantity = field(row, "transactionAmounts/transactionShares/value")
        require(re.fullmatch(r"[0-9]{1,16}(?:\.[0-9]{1,8})?", quantity) and Decimal(quantity) > 0)
        transactions.append((day, field(row, "securityTitle/value").casefold(), Decimal(quantity)))
    return owners, transactions


def compare(batch):
    issuer = batch["cik"]
    require(identifier(issuer) == issuer)
    proposals = defaultdict(list)
    duplicates = set()
    for notice in batch["notices"]:
        proposal = FORM144["parse"](notice["text"])
        require(issuer == proposal["cik"] and notice["proposals"] == proposal["proposals"])
        require(notice["noticeDate"] == proposal["noticeDate"])
        raw = ET.fromstring(notice["text"])
        path = "./sec:headerData/sec:filerInfo/sec:filer/sec:filerCredentials/sec:cik"
        owner = identifier(field(raw, path.replace("sec:", "{" + FORM144["NS"]["sec"] + "}")))
        quantities = raw.findall("sec:formData/sec:securitiesInformation/sec:noOfUnitsSold", FORM144["NS"])
        require(len(quantities) == len(proposal["proposals"]))
        for row, original in zip(proposal["proposals"], quantities):
            quantity = (original.text or "").strip()
            require(re.fullmatch(r"[0-9]{1,16}(?:\.[0-9]{1,8})?", quantity))
            row["units"] = Decimal(quantity)
            key = (owner, row["approxSaleDate"])
            proposals[key].append(row)
            if len(proposal["proposals"]) > 1:
                duplicates.add(key)

    sales = defaultdict(list)
    joint = set()
    for index, filing in enumerate(batch["filings"]):
        owners, transactions = parse_filing(filing, issuer)
        for day, title, qty in transactions:
            for owner in owners:
                key = (owner, day)
                if len(owners) > 1:
                    joint.add(key)
                else:
                    sales[key].append((index, title, qty))

    counts = Counter()
    for key, rows in proposals.items():
        row, executions = rows[0], sales[key]
        if batch["amended"]:
            state = "amended"
        elif len(rows) != 1 or key in duplicates or key in joint or len({i for i, _, _ in executions}) > 1:
            state = "ambiguous"
        elif key[1] < batch["from"] or key[1] > batch["through"]:
            state = "outsideWindow"
        elif not executions:
            state = "noComparableSale"
        elif row["security"].casefold() not in COMMON or any(title not in COMMON for _, title, _ in executions):
            state = "classReview"
        elif row["units"] != row["units"].to_integral_value() or sum(qty for _, _, qty in executions) != row["units"]:
            state = "quantityReview"
        else:
            state = "sameDayQuantity"
        counts[state] += len(rows)
    return counts


if __name__ == "__main__":
    try:
        summary = Counter()
        for batch in json.load(sys.stdin):
            summary.update(compare(batch))
        print(json.dumps(summary, sort_keys=True))
    except Exception:
        sys.exit("SEC disclosure comparison needs source review")
