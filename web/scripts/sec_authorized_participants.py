"""Check annual creation and redemption activity from the filed Form N-CEN, Item E.2.

Keep annual aggregates private. An authorized participant is an intermediary,
and the filing does not say which customer or trading day was involved.
"""
import argparse
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
import os
from pathlib import Path
import re
import runpy
import xml.etree.ElementTree as ET

SRC = runpy.run_path(str(Path(__file__).with_name("diagnose-sec-etfiq-discrepancies.py")))
sec = SRC["sec"]
ROOT = SRC["ROOT"]
NS = "{http://www.sec.gov/edgar/ncen}"
# Native EDGAR files, index first. Review amendments before replacing a pair.
PINS = {
    "spy-cen-december": ("SPY", "0001410368-26-023904", "N-CEN", "2025-12-31",
        "943ebe84e15045e5115308001319309c6de1967037f9e1c74e03da30feab2501",
        "8a9f123f374408ac987506d7bf43b02eab4057ed2703438090cd1d6dfb993c0a"),
    "dia-cen-december": ("DIA", "0001410368-26-023903", "N-CEN", "2025-12-31",
        "5259bf0094a37a44981dd9d419b1868ccdc2f3618ded4af28ab1bcc7359d18bb",
        "00956a7d4efd123ac70141c3d37277266a37904fd2127de38f6befc20552c5a5"),
    "iwm-cen-amendment": ("IWM", "0001004726-26-009545", "N-CEN/A", "2026-03-31",
        "dd130df6fdc0ecfca83c7050cd4c23453fdacec14943ce9070dbb4ac8538ed2e",
        "55beee50176b808a9e1553eb78f16484eb9d03654f50ab1acf2d7537e84615d3"),
    "qqq-cen-september": ("QQQ", "0001067839-26-000042", "N-CEN", "2026-09-30",
        "ffd783455c1d0fda030bf77b56033a69093051e3db1b23ada670675255f3e9cc",
        "69d8c2c1c6607f26f95993b09136b1640c7d2349f3e416fd338f2b2a52430b38"),
    "tlt-annual-fees": ("TLT", "0001410368-26-044733", "N-CEN", "2026-02-28",
        "27fce60b975d812b8378ce7be99ca83462d4124de33a1f46b4dc3291655cb06f",
        "e2a9d26a24df7bd8fd019f11bdadec01b35d5968d266e29e5f0113b270a60088"),
    "iwm-cen-march": ("IWM", "0001004726-26-004646", "N-CEN", "2026-03-31",
        "9d64e64b0dd37adc9ce5ea8aa9fb791968a4230cc976b03b3300e4c080f14feb",
        "d924a3d7e28e67ae9b3e4c486124396cb7ee6e18dc618ff5498aab43b8b474c0"),
    "qqq-cen-conversion": ("QQQ", "0001067839-26-000018", "N-CEN", "2025-12-19",
        "8e3bc78b40852f4f9859e08a89c7fab042537494f29205657116b133e6c13c78",
        "034ac52a0d2891d84707fc8ff91f372afbcda7590faba12bf7bbd1708bc7337c"),
    "qqq-nport-december": ("QQQ", "0001067839-26-000016", "NPORT-P", "2025-12-31",
        "74bc03d094759fd96a57ef738f7ebef175da8be19dcf5ee448108f8647ef3f91",
        "9ea743d80b511852c238f9b4281a35f7db5f61d19f2fbd8a43cc0b921d0a3079"),
    "qqq-nport-march": ("QQQ", "0001067839-26-000024", "NPORT-P", "2026-03-31",
        "628e1ef2cba05c25405d4c7550e26709696d51cb1a3a2ba8729b5e4bc93204f2",
        "9ecd92e1b08e558378ecd01f05b82d36d6caf6031138a2a01c040dbc9f5fbbbd"),
}
REPORTS = {"SPY": "spy-cen-december", "QQQ": "qqq-cen-september", "IWM": "iwm-cen-amendment",
           "DIA": "dia-cen-december", "TLT": "tlt-annual-fees"}
NAMES = {"SPY": "SPDR S&P 500 ETF TRUST", "DIA": "SPDR DOW JONES INDUSTRIAL AVERAGE ETF TRUST",
         "IWM": "iShares Russell 2000 ETF", "QQQ": "Invesco QQQ Trust, Series 1",
         "TLT": "iShares 20+ Year Treasury Bond ETF"}
HOLD = {"approvedForModel": False, "dailyObservationsAdded": 0}


def require(test, reason):
    if not test:
        raise ValueError(reason)


def single(parent, path):
    items = parent.findall("/".join(NS + key for key in path.split("/")))
    require(len(items) == 1, "A required N-CEN element is missing or repeated")
    return items[0]


def field(parent, path):
    return single(parent, path).text


def read_pair(name, reader=None):
    symbol, acc, _, _, *hashes = PINS[name]
    originals = []
    for suffix, url, sha, limit in zip(("-index", ""), sec.urls(sec.FUNDS[symbol], acc),
                                       hashes, (200_000, 8_000_000)):
        get = (lambda url=url, limit=limit: reader.get(url, limit)) if reader else None
        originals.append(SRC["checked_file"](ROOT / (name + suffix + ".bin"), sha, limit, get))
    return originals


def original(name, reader=None):
    sym, acc, form, end, *_ = PINS[name]
    fund = sec.FUNDS[sym]
    index, data = read_pair(name, reader)
    text = SRC["plain"](index)
    clocks = re.findall(r"SEC Accession No\. (\S+) Filing Date (\S+) Accepted "
                        r"(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) Documents \d+ Period of Report (\S+)", text)
    link = f"/Archives/edgar/data/{fund.cik}/{acc.replace('-', '')}/primary_doc.xml"
    require(len(clocks) == 1 and clocks[0][0] == acc and clocks[0][3] == end
            and f"Form {form} -" in text and f"CIK : {fund.cik:010}" in text
            and f"File No.: {fund.file_number} " in text and f'href="{link}"' in index.decode(),
            "Unexpected N-CEN form, issuer, accession or native document")
    filed = sec.iso_day(clocks[0][1])
    accepted = datetime.strptime(clocks[0][2], "%Y-%m-%d %H:%M:%S").replace(tzinfo=sec.NEW_YORK)
    require(sec.iso_day(end) < accepted.date() <= filed <= accepted.date() + timedelta(days=7),
            "Unexpected N-CEN filing chronology")
    root = ET.fromstring(data)
    header = single(root, "headerData")
    body = single(root, "formData")
    company = single(body, "registrantInfo")
    period = single(body, "generalInfo")
    partial = "Y" if sym == "QQQ" else "N"
    require(root.tag == NS + "edgarSubmission" and field(header, "submissionType") == form
            and field(header, "filerInfo/filer/issuerCredentials/cik") == field(company, "registrantCik") == f"{fund.cik:010}"
            and field(header, "filerInfo/filer/fileNumber") == field(company, "investmentCompFileNo") == fund.file_number
            and period.get("reportEndingPeriod") == end and period.get("isReportPeriodLt12") == partial,
            "N-CEN XML and index disagree")
    stamp = {"symbol": sym, "accession": acc, "form": form, "periodEnd": end, "filed": filed.isoformat(),
             "acceptedAt": sec.utc(accepted), "shortPeriod": partial == "Y"}
    if name == "qqq-cen-conversion":
        require(field(company, "registrantLei") == fund.lei and field(company, "registrantFullName") == NAMES[sym]
                and not list(body.iter(NS + "exchangeTradedFund")), "QQQ transition filing changed")
        return stamp, None

    etfs = single(body, "exchangeSeriesInfo").findall(NS + "exchangeTradedFund")
    if fund.series:
        proof = SRC["identity"](index, sym, acc, form, "primary_doc.xml")
        require(all(stamp[k] == v for k, v in proof.items()), "N-CEN filing clock mismatch")
        etfs = [e for e in etfs if field(e, "etfSeriesId") == fund.series]
        other = single(body, "managementInvestmentQuestionSeriesInfo")
        matching = [e for e in other.findall(NS + "managementInvestmentQuestion")
                    if field(e, "mgmtInvSeriesId") == fund.series]
        require(len(etfs) == len(matching) == 1 and field(matching[0], "mgmtInvLei") == fund.lei
                and field(matching[0], "mgmtInvFundName") == field(etfs[0], "fundName") == NAMES[sym],
                "Unexpected series, fund name or LEI")
    else:
        require(len(etfs) == 1 and not etfs[0].findall(NS + "etfSeriesId")
                and field(company, "registrantFullName") == NAMES[sym]
                and field(company, "registrantLei") == fund.lei, "Unexpected unit trust")
        single(body, "unitInvestmentTrust")
    exchange = single(etfs[0], "securityExchanges/securityExchange")
    mic = "XNAS" if sym in ("QQQ", "TLT") else "ARCX"
    require(exchange.get("fundsTickerSymbol") == sym and exchange.get("fundExchange") == mic,
            "N-CEN listing mismatch")
    return stamp, etfs[0]


def amount(value):
    require(re.fullmatch(r"(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?", value), "Invalid E.2 dollar amount")
    return Decimal(value)


def activity(etf):
    group = single(etf, "authorizedParticipants")
    rows = group.findall(NS + "authorizedParticipant")
    require(0 < len(rows) == len(group) <= 500, "Missing or unsupported E.2 rows")
    active, identities = [], [set() for _ in range(4)]
    for row in rows:
        def attr(key):
            return row.get("authorizedParticipant" + key, "")

        purchases, redeemed = amount(attr("PurchaseValue")), amount(attr("RedeemValue"))
        if purchases == redeemed == 0:
            # Inactive aliases can share an ID, and one may lack an LEI.
            continue
        lei, crd, number = attr("Lei"), attr("CrdNo"), attr("FileNo")
        name = " ".join(attr("Name").upper().split())
        require(re.fullmatch(r"[0-9A-Z]{18}[0-9]{2}", lei)
                and int("".join(str(int(ch, 36)) for ch in lei)) % 97 == 1
                and re.fullmatch(r"[0-9]{9}", crd) and int(crd)
                and re.fullmatch(r"0{0,2}8-[0-9]+", number) and int(number.split("-")[1]) and name,
                "Invalid active participant identity")
        for bucket, key in zip(identities, (lei, int(crd), int(number.split("-")[1]), name)):
            require(key not in bucket, "Two active rows share an identity")
            bucket.add(key)
        active.append((purchases, redeemed))
    require(active, "No active E.2 participant")
    result = {"listedRows": len(rows), "active": len(active)}
    for key, amounts in zip(("created", "redeemed"), zip(*active)):
        total = sum(amounts)
        require(total > 0, "One side of E.2 lacks activity")
        top = sum(sorted(amounts, reverse=True)[:3])
        result[key] = {"firms": sum(v > 0 for v in amounts), "totalUsd": format(total, "f"),
                       "topThreeBp": int((top * 10_000 / total).to_integral_value())}
    return result


# These iShares Trust reports belong to other series. Match the filed
# indexes before excluding later reports under the common registrant CIK.
OTHER_SERIES = {
    "0001004726-26-010687": ("N-CEN", "2026-08-31", "99906e27c3d82a1efe8836950e6b538254d5de0caa713fe146c4116ae1b11085"),
    "0001004726-26-009550": ("N-CEN", "2026-07-31", "6616b6276b7ca53ad521a832176b72af4eae54454201abdb3646165ff152281c"),
    "0001004726-26-009546": ("N-CEN/A", "2026-04-30", "d4810d0afc9392775063be0aa4db5abc38ff191cd126d2ec114f922350bcd9c0"),
    "0001004726-26-005735": ("N-CEN", "2026-04-30", "3a16c0b20f56433007a5b817fc140e1517622037f8e27c53b4a5a7431f8a66be"),
}


def exclude_others(reader=None):
    for accession, (form, end, sha) in OTHER_SERIES.items():
        url = sec.urls(sec.FUNDS["IWM"], accession)[0]
        get = (lambda url=url: reader.get(url, 200_000)) if reader else None
        data = SRC["checked_file"](ROOT / ("cen-" + accession + "-index.bin"), sha, 200_000, get)
        text = SRC["plain"](data)
        require(f"Form {form} -" in text and f"No. {accession} " in text and "CIK : 0001100663" in text
                and f"Period of Report {end} " in text and "Series S" in text, "Unverified iShares index")
        for symbol in ("IWM", "TLT"):
            fund = sec.FUNDS[symbol]
            require(fund.series not in text and fund.share_class not in text and f" {symbol} " not in text,
                    "A later report might contain the target series")


def expected_reports():
    by_cik = {}
    for symbol, accession, form, end, *_ in PINS.values():
        if form.startswith("N-CEN"):
            by_cik.setdefault(sec.FUNDS[symbol].cik, {})[accession] = (form, end)
    for acc, (form, end, _) in OTHER_SERIES.items():
        by_cik[sec.FUNDS["IWM"].cik][acc] = (form, end)
    return by_cik


def inventory_status(inventories, stamps):
    """An unreviewed accession or a shortened filing inventory invalidates freshness."""
    for cik, expected in expected_reports().items():
        inventory = inventories[cik]
        require(str(inventory["cik"]).zfill(10) == f"{cik:010}", "Unrelated SEC inventory")
        table = inventory["filings"]["recent"]
        cols = [table[c] for c in ("form", "accessionNumber", "reportDate", "acceptanceDateTime", "filingDate")]
        require(all(isinstance(c, list) and c for c in cols) and len(set(map(len, cols))) == 1,
                "Incomplete N-CEN inventory")
        first = min(end for _, end in expected.values())
        observed = {}
        for form, acc, end, accepted, filed in zip(*cols):
            if form not in ("N-CEN", "N-CEN/A"):
                continue
            sec.iso_day(end)
            if end < first:
                continue
            require(sec.ACCESSION.fullmatch(acc) and acc not in observed, "Duplicate N-CEN inventory record")
            observed[acc] = (form, end)
            if acc in stamps:
                stamp = stamps[acc]
                require(stamp["filed"] == filed and sec.timestamp(stamp["acceptedAt"]) == sec.timestamp(accepted),
                        "Inventory and N-CEN acceptance times disagree")
        if observed != expected:
            return "new_or_missing_filing"
    return "verified"


def study(reader=None, inventories=None):
    require(ROOT.is_dir() and not ROOT.is_symlink() and ROOT.stat().st_uid == os.getuid()
            and not ROOT.stat().st_mode & 0o077, "Missing or unprotected N-CEN directory")
    exclude_others(reader)
    previous, conversion = original("qqq-cen-conversion", reader)
    require(conversion is None and previous["shortPeriod"], "QQQ conversion status is uncertain")
    old, first = original("iwm-cen-march", reader)
    stamps = {s["accession"]: s for s in (previous, old)}
    funds = {}
    for symbol, name in REPORTS.items():
        stamp, node = original(name, reader)
        if symbol == "IWM":
            require(stamp["periodEnd"] == old["periodEnd"] and stamp["acceptedAt"] > old["acceptedAt"]
                    and ET.tostring(node) == ET.tostring(first), "IWM amendment changed its ETF disclosure")
        if symbol == "QQQ":
            require(stamp["periodEnd"] > previous["periodEnd"] and stamp["acceptedAt"] > previous["acceptedAt"],
                    "QQQ conversion sequence changed")
        stamps[stamp["accession"]] = stamp
        funds[symbol] = {**stamp, **activity(node)}
    status = "pinned_originals" if inventories is None else inventory_status(inventories, stamps)
    return {**HOLD, "status": status, "funds": funds if status != "new_or_missing_filing" else {},
            "iwmAmendmentMatched": True, "qqqPriorPeriodEnd": previous["periodEnd"]}


def scheduled_check(inventories):
    # This optional check runs offline, using only the SEC inventories from
    # the normal N-PORT reader. Never promote its aggregates to the draft.
    try:
        return study(inventories=inventories)
    except (OSError, ET.ParseError, ValueError, KeyError, ArithmeticError, TypeError, AttributeError):
        return {**HOLD, "status": "originals_need_review", "funds": {}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collect", action="store_true", help="Fetch missing pinned originals and verify filing lists")
    args = parser.parse_args()
    os.umask(0o077)
    reader, inventories = None, None
    if args.collect:
        sec.private_dir(ROOT)
        reader = sec.SecReader()
        inventories = {cik: json.loads(reader.get(f"https://data.sec.gov/submissions/CIK{cik:010}.json", 6_000_000))
                       for cik in expected_reports()}
    result = study(reader, inventories)
    print(json.dumps(result, sort_keys=True))
    raise SystemExit(2 if result["status"] == "new_or_missing_filing" else 0)
