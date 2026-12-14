"""Compare QQQ's four N-PORT quarters with its shareholder statements.

Never substitute a six-month residual for an individual month or day.
Only the original 2026 comparison is supported. Later revisions require review.
"""
from decimal import Decimal
import json
import os
from pathlib import Path
import re
import runpy
import sys


SOURCE = runpy.run_path(str(Path(__file__).with_name("diagnose-sec-etfiq-discrepancies.py")))
sec = SOURCE["sec"]
ACCESSION = "0001193125-26-488043"
REPORTS = {
    "qqq-september-balance-index": ("QQQ", ACCESSION, ACCESSION + "-index.htm",
                                    "c102cfd031c16cb94b5e20c83b617309517b736d8cb6b8957496ba8d6dbaa55e"),
    "qqq-september-balance": ("QQQ", ACCESSION, "8df522241e0b31c.htm",
                              "adf19146bb8693874cfd035aa9f7ad8ab255700975f8e46a325cd159cfed015a"),
}
QUARTERS = [
    ("2026-04-01", "2026-06-30", "0001067839-26-000030", "86f2d61f048c29209592872c5807e6e220d02e0dd7ea9164af446f36561c8d22"),
    ("2026-07-01", "2026-09-30", "0001067839-26-000035", "daae43a463f7108ff57ef0e3ade0b356a13d84069d792df784b2decf076de318"),
]


def require(ok):
    if not ok:
        raise ValueError("QQQ share-flow comparison needs original statement review")


def statement(raw, annual):
    text = SOURCE["plain"](raw)
    period = ("years ended September 30, 2026 and 2025" if annual else
              "six months ended March 31, 2026 and the year ended September 30, 2025 (Unaudited)")
    heading = "Statement of Changes in Net Assets For the " + period + " Invesco QQQ Trust SM , Series 1 (QQQ)"
    require(b"C000271435Member" in raw and text.count(heading) == 1)
    table = text.split(heading, 1)[1].split("See accompanying Notes", 1)[0]
    require(200 < len(table) < 6000)

    def numbers(label, debit=False):
        number = r"([1-9]\d{0,2}(?:,\d{3})+)"
        cell = r"\(" + number + r" \)" if debit else number
        pairs = re.findall(r"\b" + re.escape(label) + " " + cell + " " + cell + r"(?= [A-Z]| *$)", table)
        require(table.count(label) == 1 and len(pairs) == 1)
        return tuple(int(amount.replace(",", "")) for amount in pairs[0])

    suffix = "year" if annual else "period"
    fields = [numbers("Proceeds from shares sold"), numbers("Value of shares repurchased", True),
              numbers("Net increase in net assets resulting from share transactions"),
              numbers("Shares sold"), numbers("Shares repurchased", True),
              numbers("Shares outstanding, beginning of " + suffix), numbers("Shares outstanding, end of " + suffix)]
    current, control = tuple(zip(*fields))
    for sales, redemptions, net, issued, redeemed, opening, closing in (current, control):
        require(sales - redemptions == net and opening + issued - redeemed == closing)
    return current, control


def compare(first, year, rows):
    march, baseline = first
    september, same_year = year
    require(baseline == same_year and september[5] == march[5] == baseline[6])
    require(len(rows) == len(QUARTERS))
    for row, (start, end, accession, sha) in zip(rows, QUARTERS):
        require(row["symbol"] == "QQQ" and row["periodStart"] == start and row["periodEnd"] == end
                and row["accession"] == accession and row["xmlSha256"] == sha and row["currency"] == "USD"
                and Decimal(row["distributionReinvestmentsUsd"]) == 0)
    require(september[6] - march[6] == (september[3] - march[3]) - (september[4] - march[4]))
    residuals = {}
    for i, key in enumerate(["shareSalesUsd", "redemptionsUsd", "netShareSalesUsd"]):
        quarter_sum = sum(Decimal(row[key]) for row in rows)
        require(quarter_sum.is_finite() and quarter_sum >= 0 and september[i] >= march[i])
        residuals[key] = quarter_sum - (september[i] - march[i])
    require(residuals["shareSalesUsd"] - residuals["redemptionsUsd"] == residuals["netShareSalesUsd"])
    # Two dollar-rounded statements. Allow half a dollar on each.
    gaps = [key for key, value in residuals.items() if abs(value) > Decimal("1")]
    return {"fund": "QQQ", "from": QUARTERS[0][0], "through": QUARTERS[1][1],
            "netSharesIssued": september[6] - march[6], "status": "disagreement" if gaps else "within_rounding",
            "review": gaps, "nportMinusStatementUsd": {k: format(v, "f") for k, v in residuals.items()},
            "approvedForModel": False, "dailyObservationsAdded": 0}


def fiscal_control(first, prior, recent):
    """Check the same accounting basis before calculating the second-half difference."""
    from sec_authorized_participants import PINS
    require(len(prior) == 2 and len(recent) == 2)
    for row, key, start in zip(prior, ("qqq-nport-december", "qqq-nport-march"), ("2025-10-01", "2026-01-01")):
        symbol, accession, form, end, index_hash, sha = PINS[key]
        require(row["symbol"] == symbol and row["periodStart"] == start and row["periodEnd"] == end
                and row["form"] == form and row["accession"] == accession and row["xmlSha256"] == sha
                and row["indexSha256"] == index_hash and row["currency"] == "USD"
                and Decimal(row["distributionReinvestmentsUsd"]) == 0)
    fields = ("shareSalesUsd", "redemptionsUsd", "netShareSalesUsd")
    deltas = {}
    for i, key in enumerate(fields):
        delta = sum(Decimal(row[key]) for row in prior) - first[0][i]
        require(delta.is_finite())
        deltas[key] = delta
    require(deltas[fields[0]] - deltas[fields[1]] == deltas[fields[2]])
    gaps = [k for k, diff in deltas.items() if abs(diff) > Decimal("0.50")]
    return {"from": "2025-10-01", "through": "2026-03-31", "review": gaps,
            "status": "disagreement" if gaps else "within_rounding",
            "nportMinusStatementUsd": {k: format(v, "f") for k, v in deltas.items()},
            "januaryToSeptemberSalesUsd": format(sum(Decimal(row[fields[0]]) for row in prior[1:] + recent), "f")}


def first_half_rows(reader=None):
    from sec_authorized_participants import PINS, read_pair
    rows = []
    for name in ("qqq-nport-december", "qqq-nport-march"):
        index, xml = read_pair(name, reader)
        rows.append(sec.parse_flow(xml, index, "QQQ", PINS[name][1], sec.utc(sec.datetime.now(sec.timezone.utc))))
    return rows


def review(collect=False, *, assets=False):
    folder = SOURCE["ROOT"]
    if collect:
        sec.private_dir(folder)
    require(folder.is_dir() and not folder.is_symlink() and folder.stat().st_uid == os.getuid()
            and not folder.stat().st_mode & 0o077)
    docs, statements = {}, {}
    reader = sec.SecReader()
    for prefix, annual in [("qqq-march-balance", False), ("qqq-september-balance", True)]:
        originals = []
        for name in [prefix + "-index", prefix]:
            _, accession, file, digest = (REPORTS if annual else SOURCE["SOURCES"])[name]
            url = sec.urls(sec.FUNDS["QQQ"], accession)[0].rsplit("/", 1)[0] + "/" + file
            size = 175000 if name.endswith("-index") else 6_000_000
            originals.append(SOURCE["checked_file"](SOURCE["ROOT"] / (name + ".bin"), digest, size,
                             (lambda: reader.get(url, size)) if collect else None))
        stamp = SOURCE["identity"](originals[0], "QQQ", accession, "N-CSR" if annual else "N-CSRS", file)
        require(stamp["periodEnd"] == ("2026-09-30" if annual else "2026-03-31"))
        statements[annual] = originals[1]
        docs[annual] = statement(originals[1], annual)
    rows = [sec.read_receipt(sec.ROOT / "QQQ" / entry[2], "QQQ") for entry in QUARTERS]
    result = compare(docs[False], docs[True], rows)
    earlier = first_half_rows(reader if collect else None)
    control = fiscal_control(docs[False], earlier, rows)
    if assets:
        from qqq_fiscal_basis import reconcile
        from sec_authorized_participants import read_pair
        sources = [read_pair(k) for k in ("qqq-nport-december", "qqq-nport-march")]
        for row in rows:
            path = sec.ROOT / "QQQ" / row["accession"]
            sources.append((sec.protected(path / "index.html", 175000), sec.protected(path / "filing.xml", 8_000_000)))
        result["assets"] = reconcile(sec, SOURCE, statements, earlier + rows, sources, reader if collect else None)
    result["firstHalf"] = control
    if control["status"] == "disagreement":
        result["status"] = "disagreement"
    return result


def scheduled_check(row, read=review):
    start, end, accession, _ = QUARTERS[-1]
    hold = {"approvedForModel": False, "dailyObservationsAdded": 0}
    if any(row.get(key) != expected for key, expected in {
            "symbol": "QQQ", "periodStart": start, "periodEnd": end, "accession": accession}.items()):
        return {**hold, "status": "new_period_or_revision"}
    try:
        return read()
    except (ValueError, KeyError, ArithmeticError, OSError):
        return {**hold, "status": "originals_need_review"}


def board_evidence():
    """The owner page gets only periods, concentration and agreement results."""
    from sec_authorized_participants import study
    annual = study()
    fiscal = review()
    require(annual["status"] == "pinned_originals" and annual["iwmAmendmentMatched"])
    require(all(r["dailyObservationsAdded"] == 0 and r["approvedForModel"] is False for r in [annual, fiscal]))
    half = fiscal["firstHalf"]
    rows = []
    for ticker, item in annual["funds"].items():
        rows.append({"fund": ticker, "period": item["periodEnd"], "filed": item["filed"],
                     "acceptedAt": item["acceptedAt"], "short": item["shortPeriod"], "form": item["form"],
                     "buy": item["created"]["topThreeBp"], "sell": item["redeemed"]["topThreeBp"]})
    return {"funds": rows, "firstHalf": half["status"], "secondHalf": fiscal["status"],
            "salesGap": fiscal["nportMinusStatementUsd"]["shareSalesUsd"],
            "redemptionGap": fiscal["nportMinusStatementUsd"]["redemptionsUsd"],
            "netGap": fiscal["nportMinusStatementUsd"]["netShareSalesUsd"]}


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["--collect"], ["--board"], ["--assets"], ["--assets", "--collect"]):
        sys.exit("Expected the offline review, --board, --assets or an optional --collect")
    os.umask(0o077)
    result = board_evidence() if sys.argv[1:] == ["--board"] else review("--collect" in sys.argv, assets="--assets" in sys.argv)
    print(json.dumps(result, sort_keys=True))
