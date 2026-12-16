"""Reconcile SEC filing items with the two nightly indexes and any contemporaneous submissions."""
import argparse
import base64
import hashlib
import importlib
import json
import re
from datetime import date, datetime, timezone
from html.parser import HTMLParser

index = importlib.import_module("verify-fund-current-reports")
members, root, read = index.members, index.root, index.read
check, stamp = members.check, members.sec.timestamp


def digest(values):
    return hashlib.sha256(json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.extend([data.strip()] if data.strip() else [])

    def field(self, key):
        check(self.parts.count(key) == 1, "Ambiguous SEC field")
        return self.parts[self.parts.index(key)+1]


def submission(cik, roster):
    url = f"https://data.sec.gov/submissions/CIK{cik:010}.json"
    path = root / roster["lookupDate"] / (members.sha(url.encode()) + ".json")
    saved = json.loads(read(path, 48_000_000))
    raw = base64.b64decode(saved["original"], validate=True)
    obj = json.loads(raw)
    check(saved["url"] == url and members.sha(raw) == saved["sha256"] and int(obj["cik"]) == cik and
          stamp(saved["receivedAt"]) <= stamp(roster["verifiedAt"]), "Wrong issuer submissions")
    recent = obj["filings"]["recent"]
    columns = ("accessionNumber", "form", "filingDate", "reportDate", "acceptanceDateTime", "items")
    return {number: (kind, day, event, stamp(at), items.split(","))
            for number, kind, day, event, at, items in zip(*(recent[k] for k in columns), strict=True)
            if kind == "8-K"}


def audit(session):
    counts = index.audit(session)
    issue = json.loads(read(root / "issues" / (session + ".json"), 4096))
    roster = members.roster(None, stamp(issue["verifiedAt"]))
    groups = {r["fund"]: set(r["companies"]) for r in roster["funds"] if r["fund"] in counts["funds"]}
    companies = set.union(*groups.values())
    receipts, paired, reporters = [], 0, set()
    periods = {f: [0, 0] for f in groups}
    history = {}
    for i, day in enumerate(issue["days"]):
        entry = json.loads(read(root / "indexes" / (day+".json"), 4_000_000))
        flat = index.unpack(entry["master"], 4_000_000).decode("latin1")
        current = []
        for line in flat.splitlines():
            if "|8-K|" + day.replace("-", "") + "|" not in line:
                continue
            fields = line.split("|")
            cik = int(fields[0])
            if cik not in companies:
                continue
            acc = fields[-1].split("/")[-1].removesuffix(".txt")
            check(re.fullmatch(r"[0-9]{10}-[0-9]{2}-[0-9]{6}", acc), "Wrong SEC number")
            url = f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace('-', '')}/{acc}-index.html"
            current.append((url, cik, acc))
        check(len(current) == len(set(current)), "Duplicate EDGAR report in daily list")
        for url, cik, acc in sorted(current):
            saved = json.loads(read(root / "filing-items-v1" / (members.sha(url.encode())+".json"), 500_000))
            page = Page()
            page.feed(index.unpack(saved, 300_000).decode("utf-8"))
            page.close()
            filed, event = page.field("Filing Date"), page.field("Period of Report")
            when = datetime.fromisoformat(page.field("Accepted")).replace(tzinfo=members.sec.NEW_YORK)
            codes = [re.match(r"Item (\d\.\d\d):", p)[1] for p in page.parts if p.startswith("Item ")]
            check(filed == day and date.fromisoformat(event) <= date.fromisoformat(filed)
                  and saved["url"] == url and "Form 8-K" in page.parts and acc in page.parts
                  and any(p.startswith(f"{cik:010} ") for p in page.parts) and codes and len(set(codes)) == len(codes)
                  and when <= stamp(saved["modifiedAt"]) <= stamp(saved["receivedAt"]) <= datetime.now(timezone.utc),
                  "Different SEC identity, date or items")
            if cik not in history:
                history[cik] = submission(cik, roster)
            if filed < roster["lookupDate"]:
                check(history[cik].get(acc) == ("8-K", filed, event, when, codes),
                      "SEC items disagree with the original submissions")
                paired += 1
            reporters.add(cik)
            for fund, memberset in groups.items():
                periods[fund][int(i >= 5)] += int(cik in memberset)
            receipts.append(digest([url, saved["sha256"], saved["modifiedAt"], saved["receivedAt"]]))
    check(0 < len(receipts) <= 150, "Missing or excessive report set")
    return dict(proof=digest([issue["proof"], receipts]), reports=len(receipts), issuers=len(reporters),
                submissionMatches=paired, reportsByPeriod=periods, issuersByPeriod=counts["funds"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("session", type=date.fromisoformat)
    print(json.dumps(audit(parser.parse_args().session.isoformat())))
