"""Private comparison of original earnings exhibits with matching filed GAAP statements.

Only the fixed calendar is admissible. No price, model output, social post or
analyst estimate is read. Return values go to the private publisher, never Git.
"""
import argparse
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import importlib
import json
import os
from pathlib import Path
import re

m = importlib.import_module("verify-issuer-margins")
sec, require, plain = m.sec, m.require, m.plain
HOME = m.WEB / ".consensus/private-sec-fund-reports/revenue-announcements-v1"
TAG = "RevenueFromContractWithCustomerExcludingAssessedTax"
NOW = lambda: datetime.now(timezone.utc)


@dataclass(frozen=True)
class Event:
    ticker: str
    cik: str
    event: str
    end: str
    quarter: int
    fiscal: int
    decimals: int


# The 2025 cohort tests the extraction only. No estimate is compared for it.
REHEARSAL = (
    Event("ABM", "0000771497", "2025-12-17", "2025-10-31", 4, 2025, -5),
    Event("MU", "0000723125", "2025-12-17", "2025-11-27", 1, 2026, -6),
    Event("NKE", "0000320187", "2025-12-18", "2025-11-30", 2, 2026, -6),
    Event("DRI", "0000940944", "2025-12-18", "2025-11-23", 2, 2026, -5),
)
LIVE = (
    Event("ABM", "0000771497", "2026-12-16", "2026-10-31", 4, 2026, -5),
    Event("MU", "0000723125", "2026-12-17", "2026-12-03", 1, 2027, -6),
    Event("NKE", "0000320187", "2026-12-17", "2026-11-30", 2, 2027, -6),
    Event("DRI", "0000940944", "2026-12-18", "2026-11-29", 2, 2027, -5),
)
HEADLINES = {
    "ABM": "ABM REPORTS FOURTH QUARTER AND FULL FISCAL {} RESULTS",
    "MU": "REPORTS RESULTS FOR THE FIRST QUARTER OF FISCAL {}",
    "NKE": "REPORTS FISCAL {} SECOND QUARTER RESULTS",
    "DRI": "REPORTS FISCAL {} SECOND QUARTER RESULTS",
}
HEADINGS = {
    "ABM": r"ABM INDUSTRIES INCORPORATED AND SUBSIDIARIES CONSOLIDATED INCOME (?:\(LOSS\) )?STATEMENT INFORMATION",
    "MU": r"MICRON TECHNOLOGY, INC\. CONSOLIDATED STATEMENTS OF OPERATIONS",
    "NKE": r"NIKE, INC\. CONSOLIDATED STATEMENTS OF INCOME",
    "DRI": r"DARDEN RESTAURANTS, INC\. CONSOLIDATED STATEMENTS OF EARNINGS",
}


def word_date(day):
    return sec.iso_day(day).strftime("%B %d, %Y").replace(" 0", " ")


def exhibit(raw, company, annual=False):
    """Restrict extraction to the first comparative column of the identified table."""
    text = plain(raw).upper()
    header = text[:3000]
    t, end = company.ticker, sec.iso_day(company.end)
    issued = word_date(company.event).upper()
    title = HEADLINES[t].format(company.fiscal)
    require(title in header and (issued in header or issued.replace("DECEMBER", "DEC.") in header),
            "Wrong fiscal release or announcement date")
    day = re.escape(end.strftime("%m/%d/%Y"))
    prior = r"\d{1,2}/\d{1,2}/\d{4}"
    money = r" \(IN MILLIONS, EXCEPT PER SHARE (?:DATA|AMOUNTS)\)"
    unaudited = r" \(UNAUDITED\)"
    two = f" {day} {prior}"
    require(not annual or t == "ABM", "No annual column for this company")
    if t == "ABM":
        stamp = end.strftime("%B %d,").upper()
        duration = " YEARS ENDED " if annual else " THREE MONTHS ENDED "
        expected = (unaudited + duration + stamp + money +
                    rf" {end.year} {end.year-1} INCREASE / \(DECREASE\) REVENUES")
    elif t == "NKE":
        expected = (unaudited + " THREE MONTHS ENDED % SIX MONTHS ENDED %" +
                    money + two + " CHANGE" + two + " CHANGE REVENUES")
    elif t == "DRI":
        expected = money + unaudited + " THREE MONTHS ENDED SIX MONTHS ENDED" + two + two + " SALES"
    else:
        prev_date = r" [A-Z]+ [0-9]{1,2}, \d{4}"
        expected = (money + unaudited + r" 1ST QTR\. 4TH QTR\. 1ST QTR\. " +
                    word_date(company.end).upper() + prev_date + prev_date + " REVENUE")
    pattern = HEADINGS[t] + expected + r" \$ ([1-9]\d{0,2}(?:,\d{3})+(?:\.\d)?) \$ [\d,]+"
    amount = m.reports.unique(pattern, text)
    require(isinstance(amount, str) and ("." in amount) == (company.decimals == -5),
            "Unexpected revenue precision")
    return int(Decimal(amount.replace(",", "")) * 1_000_000)


def index_document(raw, row, company):
    """Bind issuer, form, release clock and actual document path to the filing directory."""
    acc, form, primary = row["accessionNumber"], row["form"], row["primaryDocument"]
    text = plain(raw)
    filed, accepted, end = m.reports.unique(
        rf"SEC Accession No\. {re.escape(acc)} Filing Date (\d{{4}}-\d{{2}}-\d{{2}}) Accepted "
        r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) Documents \d+ Period of Report (\d{4}-\d{2}-\d{2})", text)
    clock = datetime.strptime(accepted, "%Y-%m-%d %H:%M:%S").replace(tzinfo=sec.NEW_YORK)
    require(f"Form {form} -" in text and f"(Filer) CIK : {company.cik} " in text
            and end == row["reportDate"] and filed == row["filingDate"]
            and sec.timestamp(row["acceptanceDateTime"]) == clock
            and re.fullmatch(r"[A-Za-z0-9_.-]+\.htm", primary)
            and re.search(rf"\b{re.escape(primary)} (?:iXBRL )?{form} ", text), "SEC filing identity")
    source = raw.decode()
    base = f"/{int(company.cik)}/{acc.replace('-', '')}/"
    require(base + primary in source, "Unexpected primary document")
    if form == "8-K":
        require("Item 2.02:" in text and "2.02" in row["items"].split(","), "Missing earnings item")
        name = m.reports.unique(r" ([A-Za-z0-9_.-]+\.htm) EX-99\.1 \d+\b", text)
    else:
        name = m.reports.unique(r"EXTRACTED XBRL INSTANCE DOCUMENT ([A-Za-z0-9_.-]+_htm\.xml) XML ", text)
        require(name == primary[:-4] + "_htm.xml", "Mismatched financial statement")
    require(base + name in source, "Unexpected EDGAR document path")
    return name


def filings(payload, company):
    require(str(payload["cik"]).zfill(10) == company.cik and company.ticker in payload["tickers"],
            "Unexpected submissions listing")
    data = payload["filings"]["recent"]
    fields = ("accessionNumber", "form", "items", "acceptanceDateTime", "reportDate", "filingDate", "primaryDocument")
    size = len(data["form"])
    require(1 <= size <= 5000 and all(isinstance(data[k], list) and len(data[k]) == size for k in fields)
            and len(set(data["accessionNumber"])) == size, "Malformed submissions")
    rows = [{k:data[k][i] for k in fields} for i in range(size)
            if data["form"][i] in {"8-K", "8-K/A", "10-Q", "10-Q/A", "10-K", "10-K/A"}]
    announcements = [r for r in rows if r["form"].startswith("8-K") and "2.02" in r["items"].split(",")
                     and company.end < r["reportDate"] <= company.event]
    statements = [r for r in rows if r["form"].startswith(("10-Q", "10-K")) and r["reportDate"] == company.end]
    if not announcements:
        require(not statements and not any(r["form"].startswith("8-K") and "2.02" in r["items"].split(",")
                                           and r["reportDate"] > company.event for r in rows),
                "Different reporting day")
        return None
    require(len(announcements) == 1 and announcements[0]["form"] == "8-K" and
            announcements[0]["reportDate"] == company.event, "Ambiguous earnings announcement")
    if not statements:
        require(not any(r["form"].startswith(("10-Q", "10-K")) and r["reportDate"] > company.end for r in rows),
                "Different period end")
        return [announcements[0]]
    require(len(statements) == 1 and statements[0]["form"] == ("10-K" if company.quarter == 4 else "10-Q"),
            "Conflicting statements or amendment")
    prior = sorted((r for r in rows if r["form"].startswith(("10-K", "10-Q")) and r["reportDate"] < company.end),
                   key=lambda r:r["reportDate"], reverse=True)
    require(len(prior) >= 2 and prior[0]["reportDate"] != prior[1]["reportDate"] and
            prior[0]["form"] == ("10-K" if company.quarter == 1 else "10-Q"), "Missing prior fiscal boundary")
    return [announcements[0], statements[0], prior[0]]


def calculation(company, rows, data):
    """Compare the press table and the filed statement, to the stated dollar precision."""
    released = exhibit(data[0], company)
    start = (sec.iso_day(rows[2]["reportDate"]) + timedelta(days=1)).isoformat()
    require(75 <= (sec.iso_day(company.end) - sec.iso_day(start)).days <= 105, "Invalid quarterly interval")
    def amount(xml, since, end, focus, duration):
        return m.issuer.filed_dollars(xml, company.cik, [TAG], since, end, str(company.fiscal), focus,
                                      duration, company.decimals)[TAG]
    step = 10 ** -company.decimals
    low, high = released - step // 2, released + step // 2
    match = "exact"
    if company.quarter == 4:
        require(company.ticker == "ABM" and start == f"{company.fiscal}-08-01", "ABM fiscal year boundary")
        since = f"{company.fiscal-1}-11-01"
        full_year = amount(data[1], since, company.end, "FY", "year")
        require(full_year == exhibit(data[0], company, annual=True), "Different annual revenue in press table")
        revenue = full_year - amount(data[2], since, rows[2]["reportDate"], "Q3", "nine-month")
        if revenue != released:
            # Each reported amount represents an interval of one rounding unit.
            # Subtraction compounds the two half-unit bounds. Require a specific
            # rounding disclosure and a nonempty overlap. Keep the distinction.
            text = plain(data[0]).lower()
            require("underlying whole-dollar amounts" in text and
                    "recalculate based on reported numbers due to rounding" in text,
                    "No rounding disclosure")
            low, high = max(low, revenue - step), min(high, revenue + step)
            require(high > low, "Incompatible rounding intervals")
            match = "rounding_overlap"
    else:
        revenue = amount(data[1], start, company.end, f"Q{company.quarter}", "quarter")
        require(revenue == released, "Press release and filed quarterly revenue differ")
    require(revenue > 0 and low > 0, "Nonpositive revenue")
    return {"basis":match, "lowerUsd":low, "upperUsd":high}

def binding(company):
    return {"ticker":company.ticker, "cik":company.cik, "event":company.event,
            "period":f"Q{company.quarter} {company.fiscal}", "end":company.end}


def secure_folder(folder):
    if folder.exists() or folder.is_symlink():
        info = folder.lstat()
        require(not folder.is_symlink() and folder.is_dir() and info.st_uid == os.getuid() and
                not info.st_mode & 0o077, "Originals require an owner-only folder")
    else:
        folder.mkdir(mode=0o700)


def review(home, company, rehearsal, at, reader):
    day = at.astimezone(sec.NEW_YORK).date()
    scope = binding(company)
    if not rehearsal and day < sec.iso_day(company.event):
        return dict(scope, status="scheduled")
    cohort = home / ("rehearsal" if rehearsal else "original")
    folder = cohort / company.ticker
    receipts = {}
    if reader:
        secure_folder(cohort)
        secure_folder(folder)
    seal = folder / "matched.json"
    previous = json.loads(sec.protected(seal, 5000)) if seal.exists() else None
    if previous is not None:
        require(isinstance(previous, dict) and isinstance(previous.get("catalogue"), str), "Missing catalogue")
        catalogue = previous["catalogue"]
        reader = None
    elif rehearsal:
        catalogue = "submissions.json"
    elif reader and day <= sec.iso_day(company.event) + timedelta(days=75):
        catalogue = "submissions-" + day.isoformat() + ".json"
    else:
        reader = None
        saved = sorted(p.name for p in folder.glob("submissions-????-??-??.json"))
        if not saved:
            return dict(scope, status="awaiting_check")
        catalogue = saved[-1]
    if rehearsal:
        require(catalogue == "submissions.json", "Unrecognized rehearsal catalogue")
    else:
        stamp = re.fullmatch(r"submissions-(\d{4}-\d{2}-\d{2})\.json", catalogue)
        require(stamp and sec.iso_day(company.event) <= sec.iso_day(stamp[1]) <= day, "Invalid SEC review day")
    def read(key, url):
        return m.original(folder, key, url, receipts, None if reader else at, reader)
    payload = json.loads(read(catalogue, f"https://data.sec.gov/submissions/CIK{company.cik}.json"))
    catalogued = sec.timestamp(receipts[catalogue]["retrievedAt"])
    if not rehearsal:
        require(catalogued.astimezone(sec.NEW_YORK).date().isoformat() == stamp[1], "Changed review day")
    selected = filings(payload, company)
    if selected is None:
        require(previous is None and not rehearsal, "Missing sealed announcement")
        require(day <= sec.iso_day(company.event) + timedelta(days=5), "Announcement overdue")
        return dict(scope, status="awaiting_announcement")
    data = []
    for i, row in enumerate(selected[:3 if company.quarter == 4 else 2]):
        acc = row["accessionNumber"]
        clock = sec.timestamp(row["acceptanceDateTime"])
        require(re.fullmatch(r"\d{10}-\d{2}-\d{6}", acc)
                and sec.iso_day(row["reportDate"]) <= clock.astimezone(sec.NEW_YORK).date()
                and clock <= catalogued, "Inconsistent filing time or accession")
        if i < 2:
            require(clock.astimezone(sec.NEW_YORK).date() >= sec.iso_day(company.event),
                    "Results on file before the announcement date")
        else:
            require(clock.astimezone(sec.NEW_YORK).date() < sec.iso_day(company.end), "Late prior statement")
        url = f"https://www.sec.gov/Archives/edgar/data/{int(company.cik)}/{acc.replace('-', '')}/"
        index = acc + "-index.htm"
        name = index_document(read(index, url + index), row, company)
        data.append(read(name, url + name))
        require(all(sec.timestamp(receipts[f]["retrievedAt"]) >= clock for f in (index, name)),
                "Retrieval before SEC acceptance")
    if len(selected) == 1:
        require(previous is None and not rehearsal, "Missing sealed financial statement")
        exhibit(data[0], company)
        require(day <= sec.iso_day(company.event) + timedelta(days=75), "Statement overdue")
        return dict(scope, status="awaiting_statement")
    result = calculation(company, selected, data)
    accepted = [r["acceptanceDateTime"] for r in selected[:2]]
    ref = hashlib.sha256(json.dumps(receipts, sort_keys=True).encode()).hexdigest()
    record = dict(scope, catalogue=catalogue, evidence=ref, basis=result["basis"],
                  accepted=accepted, accessions=[r["accessionNumber"] for r in selected])
    if previous is not None:
        require(record == previous, "Different original result")
    elif reader:
        m.persist(seal, json.dumps(record, sort_keys=True).encode())
    elif not rehearsal:
        raise ValueError("Missing completion receipt")
    return dict(scope, status="checked", **result, evidence=ref, accepted=accepted,
                verifiedAt=max(item["retrievedAt"] for item in receipts.values()))


def run(args):
    rehearsal = args.rehearse
    at = sec.timestamp(args.as_of) if args.as_of else NOW()
    require(at <= NOW(), "No future reviews")
    require(not args.capture or not args.as_of, "Capture requires the actual current time")
    reader = sec.SecReader() if args.capture else None
    if reader:
        secure_folder(HOME.parent)
        secure_folder(HOME)
    lock = sec.collector_lock(HOME) if reader else None
    try:
        out = []
        for company in (REHEARSAL if rehearsal else LIVE):
            try:
                out.append(review(HOME, company, rehearsal, at, reader))
            except Exception as e:
                if rehearsal:
                    raise
                # One delayed company cannot suppress the other results.
                out.append(dict(binding(company), status="review",
                                reason="transport" if isinstance(e, OSError) else "originals"))
        return {"cohort":"rehearsal" if rehearsal else "original", "rows":out}
    finally:
        if lock is not None:
            os.close(lock)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capture", action="store_true")
    parser.add_argument("--rehearse", action="store_true")
    parser.add_argument("--as-of")
    inputs = parser.parse_args()
    packet = run(inputs)
    if inputs.rehearse:
        print(json.dumps({"cohort":packet["cohort"], "privateOnly":True, "estimatesCompared":0,
                          "checks":[{k:r[k] for k in ("ticker","event","basis","verifiedAt")} for r in packet["rows"]]}))
    else:
        print(json.dumps(packet, allow_nan=False))
