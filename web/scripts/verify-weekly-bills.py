"""Offline cross-check of current weekly bills, separately from historical outcomes."""
import base64
from datetime import date, datetime, timezone
import gzip
from hashlib import sha256
import json
from math import expm1, log
from pathlib import Path
import re
import runpy
from statistics import fmean, geometric_mean
import sys
from xml.etree import ElementTree

WEB = Path(__file__).resolve().parents[1]
ops = runpy.run_path(str(WEB/"scripts/verify-ons-services-study.py"))
check, private, stamp, ny = (ops[k] for k in ("check","private","stamp","NY"))
TERMS = {4, 6, 8, 13, 17, 26}


def index(record, through):
    raw = gzip.decompress(base64.b64decode(record["gzip"], validate=True))
    check(len(raw) < 2_000_000 and sha256(raw).hexdigest() == record["sha256"], "Changed bill catalogue")
    retrieved = stamp(record["retrievedAt"])
    check(retrieved <= datetime.now(timezone.utc), "Future evidence")
    rows = json.loads(raw)
    check(len(rows) == 250, "Incomplete catalogue")
    sales = {}
    for r in rows:
        if r["type"] != "Bill" or r["cashManagementBill"] != "No" or int(r["securityTermWeek"]) not in TERMS:
            continue
        d = date.fromisoformat(r["competitiveAuctionCloseDate"][:10])
        t = datetime.strptime(r["competitiveAuctionCloseTime"], "%I:%M %p").time()
        if datetime.combine(d,t,tzinfo=ny) > retrieved:
            continue
        identity = (d, int(r["securityTermWeek"]))
        check(identity not in sales and d <= through, "Unaccounted auction")
        sales[identity] = r
    check(max(sales)[0] == through, "Last date mismatch")
    return {k: sales[k] for day, term in sales if day == through
            for k in sorted(x for x in sales if x[1] == term)[-5:]}


def compare(original, sale, d, term):
    name = sale["treasuryAuctionResultsXmlFileName"]
    check(re.fullmatch(f"R_{d:%Y%m%d}_[1-4][.]xml", name) and original["url"] == "https://www.treasurydirect.gov/xml/"+name
          and sha256(original["text"].encode()).hexdigest() == original["sha256"] and "<!" not in original["text"],
          "Changed original")
    t = datetime.fromisoformat(sale["updatedTimestamp"]).replace(tzinfo=ny)
    doc = ElementTree.fromstring(original["text"])
    results, = doc.findall("TreasuryAuctionResults")

    def get(k):
        v, = results.findall(".//"+k)
        return v.text.strip()
    check(t <= stamp(original["retrievedAt"]) <= datetime.now(timezone.utc) and
          get("CompetitiveAuctionCloseDate") == str(d) and get("CUSIP") == sale["cusip"] and
          get("SecurityDescription") == f"{term}-Week Bill" and get("CashManagementBill") == "N" and
          get("TreasuryRetailInsideOfOfferingAmount") == get("FIMANoncompetitiveInsideOfOfferingAmount") == "Y" and
          get("SOMAInsideOfOfferingAmount") == "N" and get("TreasuryAuctionResultsPressReleaseFileName")==name[:-3]+"pdf",
          "Bill identity differs")
    def amount(label):
        k = label+"ParAwarded"
        api = k.replace("FIMA","Fima").replace("SOMA","Soma")
        value = int(get(k))
        check(value >= 0 and value % 100 == 0 and str(value) == sale[api[0].lower()+api[1:]], "Mismatched par")
        return value
    retail = amount("RetailNoncompetitive")
    inside = amount("GrandTotal") - amount("SOMANoncompetitive")
    competitive = sum(amount(g+"Competitive") for g in ("PrimaryDealers","DirectBidders","IndirectBidders"))
    other = sum(amount(g+"Noncompetitive") for g in ("PrimaryDealers","DirectBidders","IndirectBidders","FIMA"))
    check(inside == competitive + other + retail == int(get("TotalParAwardedInsideOfOfferingAmount")) and
          retail > 0 and get("OfferingAmount") == sale["offeringAmount"], "Totals do not balance")
    return 100*retail/inside


def verify(when):
    root = WEB / ".consensus/private-research/weekly-bill-shares"
    data = json.loads(private(root/f"{when}.json"))
    a, b = (index(data[k],when) for k in ("announced", "awarded"))
    sources = {o["url"].split("/")[-1]:o for o in data["originals"]}
    check(a == b and len(a) == len(sources) == len(data["originals"]), "Different catalogues or overlapping originals")
    changes, spread = [], []
    for term in sorted({term for _,term in a}):
        keys = sorted(k for k in a if k[1] == term)
        check(len(keys) == 5 and all(6 <= (k[0]-p[0]).days <= 8 for p,k in zip(keys,keys[1:])), "Weekly gap")
        shares = [compare(sources[a[k]["treasuryAuctionResultsXmlFileName"]],a[k],*k) for k in keys]
        avg = geometric_mean(shares[:-1])
        spread.append(log(shares[4]/avg))
        changes.append(dict(term=str(term)+"-Week",sharePct=round(shares[4],4),referencePct=round(avg,4)))
    return dict(sales=len(a), date=str(when), changes=changes, changePct=round(100*expm1(fmean(spread)),4))


if __name__ == "__main__":
    print(json.dumps(verify(date.fromisoformat(sys.argv[1]))))
