"""Reproduce the Peoples Bancorp EPS comparison only from private SEC originals.

The issuer explicitly compares adjusted earnings to a survey in two exhibits.
The separate October 19 preview was manually checked and is only corroboration.
"""
import argparse
import importlib
import os
import io
import json
import re
from datetime import datetime, timezone
from decimal import Decimal
from xml.etree import ElementTree as ET

m = importlib.import_module("verify-issuer-margins")
sec, require, unique = m.sec, m.require, m.reports.unique
CIK, END = "0000318300", "2026-09-30"
PREVIEW = "https://www.investing.com/news/earnings/peoples-bancorp-earnings-in-focus-after-728m-acquisition-deal-93CH-4957718"
BASE = "https://www.sec.gov/Archives/edgar/data/318300/"
DOCUMENTS = (
    ("item", "0000318300-26-000231", "2026-10-20", "2026-10-19", "pebo-20261019.htm",
     (("earnings.htm","exhibit991q32026.htm","EX-99.1"), ("presentation.htm","q32026earningspresentati.htm","EX-99.2"))),
    ("call", "0000318300-26-000235", "2026-10-26", "2026-10-26", "pebo-20261026.htm",
     (("call.htm","ex991q32026conferencecallt.htm","EX-99.1"),)),
    ("xbrl", "0000318300-26-000241", "2026-10-29", END, "pebo-20260930.htm",
     (("fiscal.xml","pebo-20260930_htm.xml","XML"),)),
)


def cents(value):
    require(re.fullmatch(r"[0-9]+\.[0-9]{2}", value), "Expected a reported per-share dollar amount")
    return int(100*Decimal(value))


def gaap_earnings(raw):
    """Exclude basic, segment, comparative and year-to-date EPS."""
    require(len(raw) <= 5_000_000 and not re.search(br"<!\s*(?:DOCTYPE|ENTITY)\b", raw, re.I), "Quarterly statement")
    ns = {}
    for _, (p, u) in ET.iterparse(io.BytesIO(raw), events=("start-ns",)):
        require(ns.get(p, u) == u, "Ambiguous namespace")
        ns[p] = u
    root = ET.fromstring(raw)
    x = "{http://www.xbrl.org/2003/instance}"
    require(root.tag == x+"xbrl" and ns.get("iso4217") == "http://www.xbrl.org/2003/iso4217" and
            ns.get("") == x[1:-1], "Invalid statement basis")
    labels = dict(EntityCentralIndexKey=CIK, EntityRegistrantName="PEOPLES BANCORP INC.", DocumentType="10-Q",
                  TradingSymbol="PEBO", DocumentPeriodEndDate=END, DocumentFiscalPeriodFocus="Q3",
                  DocumentFiscalYearFocus="2026", AmendmentFlag="false")
    for field, expected in labels.items():
        fact, = root.findall("{http://xbrl.sec.gov/dei/2026}"+field)
        require(fact.text == expected, "Different filer or period")
    contexts = {}
    for c in root.findall(x+"context"):
        key=c.get("id")
        require(key and key not in contexts, "Ambiguous context")
        contexts[key] = c
    eligible = []
    for fact in root.findall("{http://fasb.org/us-gaap/2026}EarningsPerShareDiluted"):
        c = contexts[fact.get("contextRef")]
        if c.find(".//"+x+"segment") is not None or c.find(x+"scenario") is not None:
            continue
        period, = c.findall(x+"period")
        if period.find(x+"instant") is not None:
            continue
        start, end = (period.findtext(x+k) for k in ("startDate","endDate"))
        if (start, end) != ("2026-07-01", END):
            continue
        require(len(period)==2 and all(fact.get(k) for k in ("id", "unitRef")), "Ambiguous EPS period or unit")
        identity, = c.findall(x+"entity/"+x+"identifier")
        require(identity.text==CIK and identity.get("scheme")=="http://www.sec.gov/CIK" and
                fact.get("decimals")=="2" and len(fact)==0, "Invalid issuer or rounding")
        unit, = [u for u in root.findall(x+"unit") if u.get("id")==fact.get("unitRef")]
        divide, = unit
        require(divide.tag==x+"divide" and len(divide)==2, "Not a ratio")
        for branch,name,value in zip(divide, ("unitNumerator","unitDenominator"), ("iso4217:USD","shares"), strict=True):
            part, = branch
            require(branch.tag==x+name and part.tag==x+"measure" and part.text==value, "Not dollars per share")
        eligible.append((fact.get("id"),fact.get("contextRef"),fact.get("unitRef"),cents(fact.text)))
    # The income statement and per-share note both include this quarter.
    require(len(eligible)==2 and {v[0] for v in eligible}=={"f-284","f-2870"} and
            eligible[0][1:]==eligible[1][1:], "Missing or conflicting quarterly EPS")
    return eligible[0][-1]


def components(slide, script, release):
    require("Third Quarter 2026 Earnings Conference Call October 20, 2026" in slide and
            "3rd Quarter 2026 Results" in script and "Tuesday, October 20, 2026" in script and
            "October 20, 2026" in release and "(NASDAQ: PEBO)" in release, "Issuer or quarter differs")
    money = r"\$(\d+\.\d{2})"
    gaap = cents(unique(r"quarter ended September 30, 2026\. Net income .{1,120}?diluted common share of "+money, release))
    reported, loss, costs, total, adjusted, estimate = map(cents, unique(
        r"Net income was .{1,35}?or "+money+r" of diluted EPS .{1,65}?investment securities.{1,180}?diluted EPS by "+money+
        r".{1,68}?acquisition-related expenses.{1,55}?diluted EPS by "+money+r".{1,90}?expenses of "+money+
        r".{1,65}?EPS.{1,12}?"+money+r" exceeded consensus analyst estimates of "+money+r" for the quarter", slide))
    spoken = tuple(map(cents, unique(
        r"[Ff]or the third quarter.{1,65}?diluted earnings per share of "+money+r".{1,95}?diluted EPS.{1,42}?"+money+
        r".{1,57}?consensus analyst estimates of "+money+r".{1,101}?investment securities.{1,61}?diluted EPS by "+money+
        r".{1,195}?acquisition-related expenses.{1,73}?diluted EPS by "+money, script)))
    require(spoken == (reported, adjusted, estimate, loss, costs) and estimate==93 and reported==gaap and
            (loss, costs)==(10, 3) and loss+costs==total and gaap+total==adjusted and adjusted>estimate,
            "Slide, call, GAAP, adjusting items or preview mismatch")
    return gaap,adjusted,estimate


def evidence(root, cutoff, reader=None):
    folder=root/".consensus/private-sec-fund-reports/pebo-2026-q3"
    private = importlib.import_module("wmr-results").private
    private(folder.parent)
    if reader:
        folder.mkdir(mode=0o700, exist_ok=True)
    private(folder)
    receipts, files, dates = {}, {}, {}
    def get(key, url):
        return m.original(folder, key, url, receipts, cutoff, reader)
    roster=json.loads(get("filings", f"https://data.sec.gov/submissions/CIK{CIK}.json"))
    require(roster["cik"]==CIK and roster["tickers"]==["PEBO"] and
            roster["name"]=="PEOPLES BANCORP INC" and roster["exchanges"]==["Nasdaq"], "Wrong issuer")
    table=roster["filings"]["recent"]
    for label,accession,filed,report,main,parts in DOCUMENTS:
        base=BASE+accession.replace("-","")+"/"
        index=get(label+"-index.htm",base+accession+"-index.htm")
        text=m.plain(index)
        form="10-Q" if label=="xbrl" else "8-K"
        when=unique(rf"SEC Accession No\. {accession} Filing Date {filed} Accepted "
                    rf"({filed} \d{{2}}:\d{{2}}:\d{{2}}) Documents \d+ Period of Report {report} ",text)
        stamp=datetime.strptime(when,"%Y-%m-%d %H:%M:%S").replace(tzinfo=sec.NEW_YORK)
        require(table["accessionNumber"].count(accession)==1, "Unexpected filing")
        i=table["accessionNumber"].index(accession)
        require(table["form"][i]==form and table["filingDate"][i]==filed and table["reportDate"][i]==report and
                table["primaryDocument"][i]==main and sec.timestamp(table["acceptanceDateTime"][i])==stamp and
                f"PEOPLES BANCORP INC (Filer) CIK : {CIK} " in text and f"Form {form} -" in text and
                text.count(f"{main} iXBRL {form} ")==1 and (base+main).removeprefix("https://www.sec.gov").encode() in index,
                "Filing, service and clock differ")
        dates[label]=stamp
        if form=="8-K":
            require("2.02" in table["items"][i].split(",") and text.count("Item 2.02:")==1, "Wrong item")
            actual=m.plain(get(label+"-report.htm",base+main))
            if label=="item":
                # Item 2.02 and the cover refer to Oct 19. The attached release is dated Oct 20.
                require("On October 19, 2026" in actual and "third quarter of 2026" in actual and
                        "release is attached as Exhibit 99.1" in actual and "slides is attached as Exhibit 99.2" in actual,
                        "Wrong earnings attachments")
            else:
                require("On October 20, 2026" in actual and "September 30, 2026" in actual and
                        "transcript of the conference call is included as Exhibit 99.1" in actual, "Wrong call")
        for key,filename,kind in parts:
            require(text.count(filename+" "+kind+" ")==1 and (base+filename).removeprefix("https://www.sec.gov").encode() in index,
                    "Mismatched exhibit")
            files[key]=get(key,base+filename)
    require(dates["item"]<dates["call"]<dates["xbrl"]<min(sec.timestamp(v["retrievedAt"]) for v in receipts.values()),
            "Unexpected filing or evidence timing")
    gaap,adjusted,estimate=components(*(m.plain(files[k+".htm"]) for k in ("presentation","call","earnings")))
    require(gaap_earnings(files["fiscal.xml"])==gaap, "Quarterly GAAP earnings differ")
    return {"symbol":"PEBO","name":"Peoples Bancorp","quarter":"Q3 FY2026","periodEnd":END,"filed":"2026-10-20",
            "acceptedAt":sec.utc(dates["item"]),"release":receipts["presentation.htm"]["url"],
            "preview":PREVIEW,"previewDate":"2026-10-19","gaapCents":gaap,"adjustedCents":adjusted,"estimateCents":estimate,
            "call":receipts["call.htm"]["url"],"financials":receipts["xbrl-index.htm"]["url"],
            "confirmedAt":sec.utc(dates["xbrl"])}, receipts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capture", action="store_true", help="Add missing originals only. Never approve new facts.")
    args = parser.parse_args()
    if args.capture:
        parent = m.WEB / ".consensus/private-sec-fund-reports"
        importlib.import_module("wmr-results").private(parent)
        fd = sec.collector_lock(parent)
        try:
            row, docs = evidence(m.WEB, None, sec.SecReader())
        finally:
            os.close(fd)
    else:
        row, docs = evidence(m.WEB, datetime.now(timezone.utc))
    print(json.dumps({"symbol": row["symbol"], "period": row["periodEnd"], "documents": len(docs),
                      "confirmed": row["confirmedAt"], "differenceCents": row["adjustedCents"]-row["estimateCents"]}))
