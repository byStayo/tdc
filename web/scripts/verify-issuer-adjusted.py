"""Verify the selected issuer and WMR adjusted-EPS observations, SEC exhibits and N-PORT scopes.

The preview links are manually corroborated publication dates and amounts.
These are retrospective comparisons, never pre-release inputs or return labels.
"""
import argparse
import importlib
import json
import re
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from xml.etree import ElementTree as ET

m = importlib.import_module("verify-issuer-margins")
wmr = importlib.import_module("wmr-results")
sec, require, unique = m.sec, m.require, m.reports.unique
EDGAR = "https://www.sec.gov/Archives/edgar/data/"
PREVIEW = "https://www.investing.com/news/"
# Scope the original 8-K, its exhibit and its financial period separately.
COMPANIES = {
    "V": ("Visa", "VISA INC.", 1403161, "visa-2026-q4", "0001403161-26-000126",
          "v-20261027.htm", "q42026earningsrelease.htm", "2026-09-30", "2026-10-27", "Q4 FY2026",
          "Visa Inc", "US92826C8394", "92826C839"),
    "MDT": ("Medtronic", "Medtronic plc", 1613103, "mdt-2027-q2", "0001628280-26-075604",
            "mdt-20261124.htm", "exhibit991-fy27q2earningsr.htm", "2026-10-30", "2026-11-24", "Q2 FY2027",
            "Medtronic PLC", "IE00BTN1Y115", "000000000"),
    "KR": ("Kroger", "KROGER CO", 56873, "kr-2026-q3", "0001104659-26-134087",
           "tm2630942d1_8k.htm", "tm2630942d1_ex99-1.htm", "2026-11-07", "2026-12-03", "Q3 FY2026",
           "Kroger Co/The", "US5010441013", "501044101"),
}
# The reviewed expectations come from the two WMR CSVs, not from these links.
# Visa's preview is dated the announcement day, before its after-close release.
CORROBORATION = {
    "V": ("2026-10-27", 344, "stock-market-news/visa-fiscal-earnings-preview-guidance-and-vas-growth-in-focus-93CH-4976651"),
    "MDT": ("2026-11-23", 133, "earnings/medtronic-earnings-in-focus-as-robotic-surgery-ambitions-meet-reality-93CH-5045926"),
    "KR": ("2026-12-02", 116, "earnings/kroger-earnings-on-deck-can-new-ceo-restore-grocery-momentum-93CH-5061903"),
}
EVENTS = {
    "MDT": ("Medtronic and Analog Devices earnings (before the open)", "Medtronic adjusted EPS", "20:45",
            "https://www.globalbankingandfinance.com/medtronic-posts-mixed-quarterly-results-maintains-annual/"),
    "KR": ("Kroger Q3 earnings call (before the open)", "Adjusted EPS", "22:00",
           "https://www.cnbc.com/2026/12/03/stocks-moving-the-most-today-live-updates.html"),
}
POSITIONS = {"PEBO": ("Peoples Bancorp, Inc.", "US7097891011", "709789101")}
FUNDS = {
    "IWM": ("0002071691-26-029078", "2026-09-30", ("PEBO",)),
    "SPY": ("0001410368-26-123764", "2026-09-30", ("V", "MDT", "KR")),
    "DIA": ("0001410368-26-095867", "2026-07-31", ("V",)),
}


def cents(value):
    require(isinstance(value, str) and re.fullmatch(r"(?:0|[1-9]\d{0,3})\.\d{2}", value),
            "Expected USD EPS to the cent")
    return int(Decimal(value) * 100)


def expectation(symbol, tables):
    name, _, cik, _, acc, _, exhibit, end, day, quarter, *_ = COMPANIES[symbol]
    if symbol == "V":
        rows = [r for r in tables["earnings"] if r["ticker"] == symbol and r["date"] == day]
        require(len(rows) == 1, "Missing or ambiguous EPS observation")
        r = rows[0]
        require((r["company"], r["quarter"], r["timing"], r["eps_basis"], r["revenue_currency"]) ==
                (name, quarter, "AMC", "adjusted", "USD") and
                r["filing_url"] == f"{EDGAR}{cik:010d}/{acc.replace('-', '')}/{exhibit}",
                "Wrong fiscal quarter, basis, currency or exhibit")
        actual, estimate = cents(r["eps"]), cents(r["eps_estimate"])
    else:
        event, item, kst, url = EVENTS[symbol]
        rows = [r for r in tables["macro"] if r["date_kst"] == day and
                r["indicator"] == event and r["item"] == item]
        require(len(rows) == 1, "Missing or ambiguous adjusted calendar result")
        r = rows[0]
        # KST is the scheduled event time, not the time of SEC acceptance.
        require(r["country"] == "US" and r["time_kst"] == kst and r["source_url"] == url and
                r["actual"].startswith("$") and r["forecast"].startswith("$"), "Unmatched EPS event")
        actual, estimate = cents(r["actual"][1:]), cents(r["forecast"][1:])
    preview_date, checked, _ = CORROBORATION[symbol]
    require(checked == estimate and end < preview_date <= day and (symbol == "V" or preview_date < day),
            "Estimate differs from dated preview")
    return actual, estimate


def verify_filing(symbol, summary, index, item):
    _, company, cik, _, acc, main, exhibit, end, day, *_ = COMPANIES[symbol]
    require(summary["cik"] == f"{cik:010d}" and summary["name"] == company, "Different filer")
    recent = summary["filings"]["recent"]
    require(recent["accessionNumber"].count(acc) == 1, "Ambiguous filing")
    i = recent["accessionNumber"].index(acc)
    doc = m.plain(index)
    accepted = unique(rf"SEC Accession No\. {acc} Filing Date {day} Accepted "
                      rf"({day} \d{{2}}:\d{{2}}:\d{{2}}) Documents \d+ Period of Report {day} ", doc)
    stamp = datetime.strptime(accepted, "%Y-%m-%d %H:%M:%S").replace(tzinfo=sec.NEW_YORK)
    prefix = f"/{cik}/{acc.replace('-', '')}/"
    require("Form 8-K -" in doc and f"{company} (Filer) CIK : {cik:010d} " in doc and
            doc.count("Item 2.02:") == 1 and doc.count(main + " iXBRL 8-K ") == 1 and
            doc.count(exhibit + " EX-99.1 ") == 1 and
            all((prefix + file).encode() in index for file in (main, exhibit)) and
            recent["form"][i] == "8-K" and recent["primaryDocument"][i] == main and
            recent["filingDate"][i] == day == recent["reportDate"][i] and
            "2.02" in recent["items"][i].split(",") and sec.timestamp(recent["acceptanceDateTime"][i]) == stamp
            and (stamp.hour >= 16 if symbol == "V" else stamp.hour < 9),
            "8-K index, filing, exhibit or clock mismatch")
    statement = m.plain(item)
    clause = unique(r"Item 2\.02\.? Results of Operations and Financial Condition\.? On (.{1,480}?Exhibit 99\.1)",
                    statement)
    quarter = {"V": "fiscal fourth quarter and full-year ended September 30, 2026",
               "MDT": "second quarter fiscal year 2027 financial results",
               "KR": "third quarter 2026 results"}
    require(f"{cik:010d}" in statement and
            clause.startswith(sec.iso_day(day).strftime("%B %d, %Y").replace(" 0", " ")) and
            quarter[symbol] in clause and end < day, "8-K describes different results")
    return sec.utc(stamp)


def reported(symbol, text):
    """Cross-check the headline/summary and the quarterly GAAP reconciliation,
    taking the diluted quarter column only, never the annual or YTD column."""
    money = r"\$ ?(\d+\.\d{2})"
    require(text.startswith("EX-99.1 2 " + COMPANIES[symbol][6] + " "), "Different exhibit")
    if symbol == "V":
        summary = unique(r"Fiscal Fourth Quarter Results: . GAAP net income of \$[\d.]+B or " + money +
                         r" per share and non-GAAP net income of \$[\d.]+B or " + money + " per share", text)
        ledger = unique(r"Three Months Ended September 30, 2026 Operating Expenses .{1,310}?Diluted Earnings Per Share "
                        r".{1,100}? GAAP \$ [\d,]+ .{1,60}?% \$ [\d,]+ " + money +
                        r" .{1,460}? Non-GAAP \$ [\d,]+ .{1,60}?% \$ [\d,]+ " + money +
                        " Twelve Months Ended", text)
    elif symbol == "MDT":
        require("fiscal year 2027 (FY27), which ended October 30, 2026" in text, "Different Medtronic period")
        summary = unique("GAAP diluted EPS of " + money + "; non-GAAP diluted EPS of " + money, text)
        ledger = unique(r"Three months ended October 30, 2026 .{1,450}?Diluted EPS Effective Tax Rate GAAP "
                        r".{1,90}? \$ [\d,]+ " + money + r" [\d.]+ % Non-GAAP Adjustments: .{1,600}? "
                        r"Non-GAAP .{1,90}? \$ [\d,]+ " + money + r" [\d.]+ % Currency impact", text)
    else:
        require("third quarter 2026 ended on November 7, 2026" in text, "Different Kroger period")
        summary = unique(r"Third Quarter Financial Results 3Q26 .{1,540}?Earnings \(Loss\) Per Share " +
                         money + r" .{1,26}? Adjusted EPS \(Table 6\) " + money, text)
        ledger = unique(r"THIRD QUARTER YEAR-TO-DATE 2026 2025 2026 2025 Net earnings \(loss\) "
                        r".{1,1250}?Net earnings \(loss\) attributable to The Kroger Co\. per diluted common share " +
                        money + r" .{1,1080}?Net earnings attributable to The Kroger Co\. per diluted common share "
                        "excluding the adjustment items above " + money, text)
    require(ledger == summary, "The adjusted earnings reconciliation differs from the summary")
    return tuple(map(cents, ledger))


def holdings(root, fund, cutoff):
    accession, day, symbols = FUNDS[fund]
    folder = root / ".consensus/private-sec-etf-flows/v1" / fund / accession
    for d in (folder.parent.parent.parent, folder.parent.parent, folder.parent):
        wmr.private(d)
    receipt = sec.read_receipt(folder, fund)
    require(receipt["symbol"] == fund and receipt["accession"] == accession and receipt["periodEnd"] == day
            and sec.timestamp(receipt["verifiedAt"]) <= cutoff, "Wrong fund, holdings period or review date")
    raw = sec.protected(folder / "filing.xml", 8_000_000)
    require(m.sha(raw) == receipt["xmlSha256"], "N-PORT changed")
    stocks = ET.fromstring(raw).findall(".//{*}invstOrSec")
    weights = {symbol: weight(symbol, stocks) for symbol in symbols}
    return receipt, weights


def weight(symbol, stocks):
    name, isin, cusip = POSITIONS[symbol] if symbol in POSITIONS else COMPANIES[symbol][-3:]
    def ids(stock):
        return [x.get("value") for x in stock.findall("{*}identifiers/{*}isin")]

    # Medtronic's US filing uses a placeholder. Never select a position by zeros.
    found = [s for s in stocks if isin in ids(s) or (cusip != "000000000" and s.findtext("{*}cusip") == cusip)]
    require(len(found) == 1, "Missing or ambiguous equity position")
    stock = found[0]
    fields = {"assetCat": "EC", "units": "NS", "curCd": "USD", "payoffProfile": "Long", "name": name,
              "cusip": cusip, "invCountry": isin[:2]}
    require(ids(stock) == [isin] and all(sec.value(stock, k) == v for k, v in fields.items()) and
            min(Decimal(sec.value(stock, k)) for k in ("balance", "valUSD")) > 0, "Different holding or asset class")
    pct = Decimal(sec.value(stock, "pctVal"))
    require(0 < pct < 100, "Invalid constituent weight")
    return int((pct * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def verify_result(root, cutoff, symbol, tables):
    name, _, cik, folder, acc, main, exhibit, end, day, quarter, *_ = COMPANIES[symbol]
    base = root / ".consensus/private-sec-fund-reports" / folder
    wmr.private(base.parent)
    wmr.private(base)
    originals = {}
    prefix = f"{EDGAR}{cik}/{acc.replace('-', '')}/"
    def doc(key, url):
        return m.original(base, key, url, originals, cutoff, None)
    summary = json.loads(doc("filings", f"https://data.sec.gov/submissions/CIK{cik:010d}.json"))
    index = doc("index.htm", prefix + acc + "-index.htm")
    item = doc("item.htm", prefix + main)
    accepted = verify_filing(symbol, summary, index, item)
    gaap, adjusted = reported(symbol, m.plain(doc("release.htm", prefix + exhibit)))
    actual, estimate = expectation(symbol, tables)
    require(actual == adjusted, "Calendar compared a different EPS measure")
    require(all(sec.timestamp(meta["retrievedAt"]) > sec.timestamp(accepted) for meta in originals.values()),
            "Capture precedes the filing")
    preview, _, url = CORROBORATION[symbol]
    return ({"symbol": symbol, "name": name, "quarter": quarter, "periodEnd": end, "filed": day,
             "acceptedAt": accepted, "release": prefix + exhibit, "preview": PREVIEW + url,
             "previewDate": preview, "gaapCents": gaap, "adjustedCents": adjusted,
             "estimateCents": estimate}, originals)


def replay(root, fund, cutoff):
    receipt, weights = holdings(root, fund, cutoff)
    docs = {"fund": {k: receipt[k] for k in ("verifiedAt", "indexSha256", "xmlSha256")}}
    tables = {}
    if fund != "IWM":
        for key in (["listing", "earnings", "macro"] if fund == "SPY" else ["listing", "earnings"]):
            docs[key], tables[key] = wmr.read(root, key, wmr.REVIEW[key], cutoff)
    rows = []
    for symbol, bp in weights.items():
        if symbol == "PEBO":
            result, originals = importlib.import_module("verify-peoples-quarter").evidence(root, cutoff)
        else:
            result, originals = verify_result(root, cutoff, symbol, tables)
            source = docs["earnings" if symbol == "V" else "macro"]
            require(sec.timestamp(source["retrievedAt"]) > sec.timestamp(result["acceptedAt"]),
                    "Expected a retrospective comparison")
        docs.update({symbol + "-" + key: value for key, value in originals.items()})
        rows.append({**result, "weightBp": bp})
    stamp = max(sec.timestamp(r.get("retrievedAt") or r["verifiedAt"]) for r in docs.values())
    return {"fund": fund, "holdingsDate": receipt["periodEnd"], "accession": receipt["accession"],
            "holdingAcceptedAt": receipt["acceptedAt"], "results": rows,
            "checkedAt": stamp.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "sha256": m.sha(json.dumps(docs, sort_keys=True, separators=(",", ":")).encode())}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=m.WEB)
    parser.add_argument("--cutoff", required=True)
    parser.add_argument("--fund", choices=FUNDS, required=True)
    args = parser.parse_args()
    asof = sec.timestamp(args.cutoff)
    require(asof <= datetime.now(timezone.utc), "Future replay")
    print(json.dumps(replay(args.root, args.fund, asof), allow_nan=False))
