"""Reproduce a dated two-company IWM comparison and TLT's own income statement.

Read only the original EDGAR receipts. Never infer a holding at earnings time
from the filing date, or substitute a bond fund's distributions for earnings.
"""
import argparse
from datetime import datetime, timezone
from decimal import Decimal
from hashlib import sha256
from io import BytesIO
import gzip
import importlib
import json
import os
from pathlib import Path
import re
import xml.etree.ElementTree as ET

issuer = importlib.import_module("read-issuer-quarter")
diagnose = importlib.import_module("diagnose-sec-etfiq-discrepancies")
sec, quarter = diagnose.sec, diagnose.quarter
plain = diagnose.plain
WEB = Path(__file__).resolve().parents[1]
CATALOG = {
    "FROG": {
        "identity": ("JFrog Ltd.", "2549002N8E00AY49G567"),
        "guidance": ("0001193125-26-337998", "frog-ex99_1.htm", "2026-08-06"),
        "results": ("0001193125-26-449797", "frog-ex99_1.htm", "2026-11-05"),
        "quarterly": ("0001193125-26-451981", "frog-20260930_htm.xml", "2026-11-06"),
    },
    "QLYS": {
        "identity": ("Qualys, Inc.", "549300EMBXYOW9W1XA17"),
        "guidance": ("0001107843-26-000034", "qlys-20260804xex991.htm", "2026-08-04"),
        "results": ("0001107843-26-000043", "qlys-20261109xex991.htm", "2026-11-09"),
        "quarterly": ("0001107843-26-000044", "qlys-20260930_htm.xml", "2026-11-09"),
    },
}
SEASONS = {"2026-06-30": "0002071691-26-019749", "2026-09-30": "0002071691-26-029078"}
TLT_REPLAY = "8028ae635d53362bf877c849b8f1e34638880247e737adc26bc2e664d0bf7874"


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def unique(pattern, text):
    matches = re.findall(pattern, text)
    require(len(matches) == 1, "Ambiguous financial statement or period")
    return matches[0]


def load(directory, key, url, originals, cutoff):
    path = directory / key
    row = json.loads(sec.protected(directory / (key + ".json"), 3000))
    data = sec.protected(path, 5_000_000)
    stamp = row["retrievedAt"]
    require(row == {"url": url, "responseUrl": url, "status": 200, "bytes": len(data),
                    "sha256": quarter.sha(data), "retrievedAt": stamp}
            and sec.timestamp(stamp) <= cutoff, "EDGAR response, digest or capture time mismatch")
    originals[key] = row
    return data


def company_doc(directory, symbol, kind, originals, cutoff):
    accession, filename, filing = CATALOG[symbol][kind]
    cik = issuer.CONCEPTS[symbol][0]
    base = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/"
    prefix = symbol + "-" + kind
    index = load(directory, prefix + "-index.htm", base + accession + "-index.htm", originals, cutoff)
    form = "10-Q" if kind == "quarterly" else "8-K"
    text = plain(index)
    when, end = unique(
        rf"SEC Accession No\. {accession} Filing Date {filing} Accepted "
        r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) Documents \d+ Period of Report (\d{4}-\d{2}-\d{2})", text)
    clock = datetime.strptime(when, "%Y-%m-%d %H:%M:%S").replace(tzinfo=sec.NEW_YORK)
    expected = "EXTRACTED XBRL INSTANCE DOCUMENT " + filename + " XML" if form == "10-Q" else "EX-99.1 " + filename + " EX-99.1"
    require(f"Form {form} -" in text and f"CIK : {cik} " in text and "SIC : 7372 " in text
            and text.count(expected) == 1 and (base + filename).split("gov")[1] in index.decode()
            and end == ("2026-09-30" if form == "10-Q" else filing)
            and (form == "10-Q" or "Item 2.02:" in text)
            and clock.date().isoformat() == filing, "Unmatched filing identity, exhibit or reporting period")
    key = prefix + (".xml" if form == "10-Q" else ".htm")
    raw = load(directory, key, base + filename, originals, cutoff)
    for key in [key, prefix + "-index.htm"]:
        require(clock < sec.timestamp(originals[key]["retrievedAt"]), "SEC filing captured before acceptance")
    return clock, raw


def membership(directory, period, accession, originals, cutoff):
    urls = sec.urls(sec.FUNDS["IWM"], accession)
    name = "iwm-" + period.replace("-", "")
    header = load(directory, name + "-index.htm", urls[0], originals, cutoff)
    xml = load(directory, name + ".xml", urls[1], originals, cutoff)
    head = sec.filing_header(header, sec.FUNDS["IWM"], accession)
    sec.parse_flow(xml, header, "IWM", accession, originals[name + ".xml"]["retrievedAt"])
    require(head["periodEnd"] == period and head["form"] == "NPORT-P", "IWM holdings have a different date")
    weights = {}
    items = list(ET.fromstring(xml).iter(sec.NS+"invstOrSec"))
    for symbol, details in CATALOG.items():
        label, lei = details["identity"]
        hits = [row for row in items if row.findtext(sec.NS + "lei") == lei or row.findtext(sec.NS + "name") == label]
        require(len(hits) == 1, "IWM holding is not unique")
        row = hits[0]
        require(sec.value(row, "name") == label and sec.value(row, "lei") == lei and sec.value(row, "assetCat") == "EC"
                and sec.value(row, "payoffProfile") == "Long" and Decimal(sec.value(row, "balance")) > 0,
                "Issuer is not a long IWM equity")
        pct = Decimal(sec.value(row, "pctVal"))
        require(0 < pct < 100 and pct.is_finite(), "Unverified IWM weight")
        weights[symbol] = str(pct)
    return head, weights


def range_usd(symbol, doc, q):
    if symbol == "FROG":
        prefix = f"{q} Quarter 2026 Outlook: o Revenue between "
        between = " and "
    else:
        prefix = f"{q} Quarter 2026 Guidance: Management expects revenues for the {q.lower()} quarter of 2026 to be in the range of "
        between = " to "
    number = r"\$(\d+(?:\.\d{1,3})?) million"
    lo, hi = unique(re.escape(prefix) + number + between + number, plain(doc))
    low, high = [int(Decimal(v)*1_000_000) for v in (lo, hi)]
    require(0 < low < high, "Invalid original range")
    return [low, high]


def check_result(symbol, results, reported):
    header = ("Three Months Ended September 30, Nine Months Ended September 30, 2026 2025 2026 2025 ")
    row = (r"Revenue: Subscription—self-managed and SaaS (?:\$ [\d,]+ ){4}License—self-managed "
           r"(?:[\d,]+ ){4}Total subscription revenue " if symbol == "FROG" else r"Revenues \$ ")
    match = unique(r"CONDENSED CONSOLIDATED STATEMENTS OF OPERATIONS .{0,30}in thousands, except per share data.{1,25}"
                   + header + row + r"([0-9,]+) ", plain(results))
    require(int(match.replace(",", ""))*1000 == reported, "Filed revenue differs from the reported quarter")


def smallcaps(directory, cutoff):
    originals = {}
    (earlier, prior), (latest, current) = [membership(directory, period, accession, originals, cutoff)
                                            for period, accession in SEASONS.items()]
    rows = []
    for symbol in CATALOG:
        (announced, guidance), (released, results), (filed, xml) = [
            company_doc(directory, symbol, kind, originals, cutoff) for kind in ("guidance", "results", "quarterly")]
        require(announced < sec.timestamp(earlier["acceptedAt"]) < released <= filed < sec.timestamp(latest["acceptedAt"]),
                "The holdings or release sequence changed")
        actual = issuer.revenue(xml, symbol, "2026-07-01", "2026-09-30", "2026", "3")
        check_result(symbol, results, actual)
        rows.append({"symbol": symbol, "range": range_usd(symbol, guidance, "Third"),
                     "reported": actual, "following": range_usd(symbol, results, "Fourth"),
                     "priorWeight": prior[symbol], "weight": current[symbol],
                     "clocks": [sec.utc(t) for t in (announced, released, filed)]})
    require(len(originals) == 16, "Incomplete IWM originals")
    evidence = {"rows": rows, "membershipFiled": latest["acceptedAt"],
                "retrievedAt": max(d["retrievedAt"] for d in originals.values()),
                "sha256": quarter.sha(quarter.packed(originals))}
    return evidence, list(originals)


def dollars(value):
    return int(value.replace(",", ""))


def fund_income(data):
    text = " ".join(re.sub(r"\.{3,}", " ", plain(data).replace("\u200c", "")).split())
    heading = ("iShares 10-20 Year Treasury Bond ETF iShares 20+ Year Treasury Bond ETF "
               "Six Months Ended 08/31/26 (unaudited) Year Ended 02/28/26 "
               "Six Months Ended 08/31/26 (unaudited) Year Ended 02/28/26")
    require(text.count(heading) == 1, "Ambiguous TLT statement columns")
    block = text.split(heading)[1].split("CAPITAL SHARE TRANSACTIONS")[0]
    # Third column, next to a different maturity fund and two full fiscal years.
    amount = r"([0-9]{1,3}(?:,[0-9]{3})+)"
    prefix = r"Net investment income \$ [\d,]+ \$ [\d,]+ \$ "
    income = dollars(unique(prefix + amount + r" \$ [\d,]+ Net realized loss", block))
    loss = dollars(unique(r"Net realized loss \( [\d,]+ \) \( [\d,]+ \) \( " + amount + r" \)", block))
    change = dollars(unique(r"Net change in unrealized appreciation \(depreciation\) \( [\d,]+ \) [\d,]+ \( "
                            + amount + r" \)", block))
    operations = dollars(unique(r"resulting from operations \([\d,]+\) [\d,]+ \(" + amount + r"\)", block))
    distribution = dollars(unique(r"resulting from distributions to shareholders \([\d,]+\) \(b\) \([\d,]+\) \("
                                  + amount + r"\) \(b\)", block))
    require(income - loss - change == -operations, "Fund statement does not balance")
    net = income-distribution
    title = "20+ Year Treasury Bond ETF Six Months Ended 08/31/26 (unaudited) Year Ended 02/28/26 Year Ended"
    require(text.count(title) == 1, "Unverified financial highlights")
    section = text.split(title)[1].split("See notes to financial")[0]
    require("Based on average shares outstanding." in section and
            "may be deemed a return of capital or net realized gain" in section, "Missing fund qualifications")
    def cents(pattern):
        value = unique(pattern + r"(\d+\s*\.\d{2})", section)
        return int(Decimal(value.replace(" ", ""))*100)
    start = cents(r"Net asset value, beginning of period \$ ")
    end = cents(r"Net asset value, end of period \$ ")
    earned = cents(r"Net investment income \(a\) ")
    paid = cents(r"Distributions from net investment income \(c\) \(")
    decline = cents(r"Net increase \(decrease\) from investment operations \(")
    require(start-decline-paid == end and earned > 0 and paid > 0 and
            ((net>0 and earned>paid) or (net<0 and earned<paid) or (net == earned-paid == 0)),
            "TLT aggregate and per-share comparisons disagree")
    return {"income": income, "paid":distribution, "operations":-operations, "earnedCents":earned,
            "paidCents":paid, "openingNavCents":start, "closingNavCents":end, "operationsCents":-decline}


def checked_statements(compressed, expected):
    """Hash the complete original, stripping markup as plain() does without buffering its images."""
    digest = sha256()
    visible = bytearray()
    incomplete = b""
    total = 0
    with gzip.GzipFile(fileobj=BytesIO(compressed)) as stream:
        for chunk in iter(lambda: stream.read(262_144), b""):
            total += len(chunk)
            require(total <= 50_000_000, "Unbounded TLT financial statements")
            digest.update(chunk)
            # Keep tags spanning blocks together. All text outside tags is kept.
            block = incomplete + chunk
            start = block.rfind(b"<")
            if start > block.rfind(b">"):
                block, incomplete = block[:start], block[start:]
            else:
                incomplete = b""
            require(len(incomplete) <= 2_000_000, "Unbounded markup in fund report")
            visible.extend(re.sub(rb"<[^>]+>", b" ", block))
            require(len(visible) <= 12_000_000, "Unexpected statement layout")
    require(not incomplete, "Incomplete TLT markup")
    require(digest.hexdigest() == expected, "Changed issuer statements")
    return bytes(visible)


def tlt(directory, cutoff):
    saved = json.loads(sec.protected(directory/"reports"/(TLT_REPLAY+".json"), 30_000))
    body = {k:saved[k] for k in ("evidence","firstComparedAt")}
    require(quarter.sha(quarter.packed(saved["evidence"])) == TLT_REPLAY
            and quarter.sha(quarter.packed(body)) == saved["receiptSha256"]
            and sec.timestamp(saved["firstComparedAt"]) <= cutoff, "Changed fund verification journal")
    index = diagnose.checked_file(directory/"tlt-semiannual-index.bin",diagnose.SOURCES["tlt-semiannual-index"][3], 200_000)
    head = diagnose.identity(index,"TLT",diagnose.SEMIANNUAL,"N-CSRS","primary-document.htm")
    html = checked_statements(sec.protected(directory/"tlt-august-statements.html.gz", 8_000_000),
                              diagnose.FINANCIAL_STATEMENTS)
    earlier = saved["evidence"]["tlt"]["separateSixMonthCheck"]["financialStatement"]
    require(all(earlier[k] == head[k] for k in head) and head["periodEnd"] == "2026-08-31"
            and sec.timestamp(head["acceptedAt"]) < sec.timestamp(saved["firstComparedAt"]),
            "Different TLT series or report")
    return {**fund_income(html), "filedAt":head["acceptedAt"],"retrievedAt":saved["firstComparedAt"],
            "sha256":quarter.sha(quarter.packed([quarter.sha(index),diagnose.FINANCIAL_STATEMENTS,saved["receiptSha256"]]))}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root",type=Path,default=WEB)
    parser.add_argument("--cutoff",required=True)
    parser.add_argument("--retain-iwm",type=Path)
    args=parser.parse_args()
    cutoff=sec.timestamp(args.cutoff)
    require(cutoff<=datetime.now(timezone.utc),"Future report cutoff")
    base=args.root/".consensus"
    small=base/"private-sec-fund-reports"/"iwm-2026-q3"
    if args.retain_iwm:
        source=args.retain_iwm.resolve(strict=True)
        require((args.root/".editorial").resolve() in source.parents, "Unexpected import directory")
        evidence, keys=smallcaps(source,cutoff)
        sec.private_dir(small.parent)
        sec.private_dir(small)
        for key in keys:
            for name in [key,key+".json"]:
                try:
                    os.link(source/name,small/name)
                except FileExistsError:
                    require(sec.protected(source/name,5_000_000)==sec.protected(small/name,5_000_000),
                            "A different fund report was already retained")
        require(smallcaps(small,cutoff)[0] == evidence, "Retained report changed")
    report={}
    for symbol, read in [("IWM",lambda:smallcaps(small,cutoff)[0]),
                         ("TLT",lambda:tlt(base/"private-sec-etf-flows"/"issuer-diagnostic-v1",cutoff))]:
        try:
            report[symbol]=read()
        except (ValueError, TypeError, OSError, EOFError, KeyError, ET.ParseError, IndexError):
            report[symbol]=None
    print(json.dumps(report,separators=(",",":")))


if __name__=="__main__":
    main()
