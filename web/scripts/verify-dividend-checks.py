"""Offline calendar and public ledger replay. No outcomes, amounts, or price files."""
from bisect import bisect_right
from datetime import date, timedelta, datetime, timezone
from email.utils import parsedate_to_datetime
from hashlib import sha256
from importlib import import_module
from io import BytesIO
import json
import os
from pathlib import Path
import re
import stat
from subprocess import check_output
import xml.etree.ElementTree as ET
from zipfile import ZipFile

native = import_module("verify-issuer-distributions")
require = native.require
ROOT = Path(__file__).resolve().parents[1]
CALENDAR = ROOT / ".consensus/private-issuer-dates/q4-2026-calendar"
FILES = {
    "iShares": ("iShares.pdf", "4af4758d8cd2cd933e4effd54e98ec7c788e195aa27180e410d47095e13f879e"),
    "State Street": ("State-Street.pdf", "7453b14ef3801fd55bbca7f8569df2d40149b4a107f580625b5aa56130799aef"),
    "Invesco": ("Invesco.xlsx", "b29be9a67040a5e2a9a5aa39bebf0216698d721bafd4e30db0d199279c26794c"),
}


def source(name, url):
    filename, expected = FILES[name]
    path = CALENDAR / filename
    raw = native.local(path, 1_000_000)
    info = json.loads(native.local(path.with_name(filename + ".json"), 2500),
                      object_pairs_hook=native.checked_object)
    stamp = native.instant(info["capturedAt"])
    served = parsedate_to_datetime(info["servedAt"])
    require(info["issuer"] == name and info["url"] == url and info["bytes"] == len(raw)
            and sha256(raw).hexdigest() == info["sha256"] == expected
            and parsedate_to_datetime(info["modifiedAt"]) <= served <= stamp <= datetime.now(timezone.utc)
            and (stamp - served).total_seconds() < 60, "Issuer calendar original or timestamp changed")
    return raw


def qqq(data):
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    with ZipFile(BytesIO(data)) as book:
        strings = ["".join(t.text or "" for t in e.iter(ns+"t"))
                   for e in ET.fromstring(book.read("xl/sharedStrings.xml"))]
        cells = {}
        for c in ET.fromstring(book.read("xl/worksheets/sheet1.xml")).iter(ns+"c"):
            value = c.findtext(ns+"v")
            if value:
                cells[c.get("r")] = strings[int(value)] if c.get("t") == "s" else value
    require([cells[k] for k in ("A147", "B147", "D147", "AL4", "AM4", "AN4")] ==
            ["46090E103", "QQQ", "Quarterly", "Record Date", "Ex-Date Date", "Payable Date"],
            "QQQ calendar columns changed")
    require(cells["AL147"] == cells["AM147"], "QQQ ex-date and record date diverged")
    ex, pay = [(date(1899, 12, 30) + timedelta(days=int(cells[k]))).isoformat() for k in ("AM147", "AN147")]
    yield "QQQ", ex, pay, False


def pdf(raw):
    return check_output(["pdftotext", "-layout", "-", "-"], input=raw, timeout=30).decode().split("\f")


def ishares(raw, year=2026):
    pages = pdf(raw)
    for fund, page, title in (("IWM", 4, "Domestic Equity Funds"), ("TLT", 2, "Bond and Equity Funds")):
        section = pages[page-1].split(title, 1)[1].split(fund+" iShares ", 1)[0]
        require(fund+" iShares " in pages[page-1] and "Excise Purposes" in section,
                "Unverified iShares distribution group")
        def dates(prefix):
            blocks = section.split(prefix)
            require(len(blocks) == 4 and year in (2026, 2027), "Different iShares schedule layout")
            line = blocks[year-2025].splitlines()[0]
            return [datetime.strptime(t,"%d-%b-%y").date().isoformat() for t in line.split()]
        ex, pay = dates("EX-DATE/RECORD DATE:"), dates("PAY DATE:")
        require(ex and len(ex) == len(pay) and ex == sorted(set(ex))
                and all(d.startswith(str(year)+"-") and d < paid for d, paid in zip(ex, pay))
                and ex[-1] == f"{year}-12-30", "Incomplete iShares table")
        for day, paid in zip(ex, pay):
            if day >= "2026-10-01":
                yield fund, day, paid, day == ex[-1]


def spdr(raw):
    pages = pdf(raw)
    for fund, page in (("DIA", 1), ("SPY", 3)):
        text = pages[page-1].split("("+fund+")", 1)[1]
        for line in text.splitlines():
            values = re.match(r"^(October|November|December|Potential Excise Distribution)\s+(\S+)\s+(\S+)\s+(\S+)", line)
            if not values:
                continue
            label, ex, record, paid = values.groups()
            require(ex == record, "Unmatched State Street ex-date")
            day, pay = [datetime.strptime(x,"%m/%d/%Y").date().isoformat() for x in (ex,paid)]
            possible = label.startswith("Potential")
            yield fund, day, pay, possible
            if possible:
                break


def read(path):
    return json.loads((ROOT / path).read_text(), object_pairs_hook=native.checked_object)


def verify():
    meta = CALENDAR.lstat()
    require(stat.S_ISDIR(meta.st_mode) and stat.S_IMODE(meta.st_mode) == 0o700 and meta.st_uid == os.getuid(),
            "Private calendar folder required")
    # Use only the reviewed exchange clock. Compute all entries and exits
    # independently from the public issue times with a right-sided search.
    modules = """
      import {quarter,issuerSchedules,iSharesOpenings2027} from './lib/consensus/distribution-schedule.ts';
      import {exchangeSessions,exchangeSession} from './lib/consensus/exchange-calendar.ts';
      const days=exchangeSessions("2026-11-02","2027-03-31").map(d=>exchangeSession(d));
      const next=iSharesOpenings2027;
      if(next.some(e=>!exchangeSession(e.ex)||!exchangeSession(e.pay)||e.pay<e.ex))
        throw Error("Missing trading calendar for scheduled payments");
      console.log(JSON.stringify({quarter,issuerSchedules,days,next}));
    """
    cfg = json.loads(check_output(["node","--experimental-strip-types","--input-type=module","-e",modules],
                                  cwd=ROOT,timeout=60))
    roadmap = read("public/research/roadmap.json")
    review = roadmap["distributions"]
    report = read("lib/consensus/performance.json")
    issues = read("public/consensus/index.json")
    times = {e["id"]: e["issuedAt"] for e in issues}
    require(roadmap["edition"] == issues[-1]["id"] and review["asOf"] == report["generatedAt"] == roadmap["evaluated"]
            and review["sources"] == cfg["issuerSchedules"], "Different edition, calendar or evaluation")
    events = {}
    for name, parse in (("iShares",ishares),("State Street",spdr),("Invesco",qqq)):
        for fund, ex, pay, possible in parse(source(name,review["sources"][name])):
            require((fund,ex) not in events, "Duplicate distribution")
            events[fund,ex] = dict(fund=fund,ex=ex,pay=pay,optional=possible,issuer=name,open=0,overdue=0,starts=0)
    require(len(events) == len(cfg["quarter"]) == 14 and all(
        all(events[d["fund"],d["ex"]][k] == v for k,v in d.items()) for d in cfg["quarter"]),
        "Calendar differs from the three original issuer documents")
    next_events = list(ishares(source("iShares", cfg["issuerSchedules"]["iShares"]), 2027))
    require(len(next_events) == 18 and
            sorted(next_events) == sorted((e["fund"], e["ex"], e["pay"], e["optional"]) for e in cfg["next"]),
            "Unexpected 2027 iShares opening schedule")
    opens = [d["openAt"] for d in cfg["days"]]
    funds = {f:dict(fund=f,overdue=0,open=0,weekly=0,monthly=0,starts=0) for f,_ in events}
    seen = set()
    for t in report["pending"]:
        symbol, term, issue = t["instrument"], t["horizon"], t["snapshotId"]
        require((symbol,term,issue) not in seen and symbol in funds, "Duplicate or unknown target")
        seen.add((symbol,term,issue))
        start = bisect_right(opens,times[issue])
        end = start + {"daily":0,"weekly":4,"monthly":20}[term]
        first, last = cfg["days"][start], cfg["days"][end]
        state = "overdue" if last["closeAt"] <= review["asOf"] else "open"
        scheduled = False
        for (fund,ex), row in events.items():
            if symbol != fund or not first["session"] <= ex <= last["session"]:
                continue
            enter = ex == first["session"]
            row["starts" if enter else state] += 1
            if not row["optional"]:
                if enter:
                    funds[fund]["starts"] += 1
                else:
                    scheduled = True
        if scheduled:
            funds[symbol][term] += 1
            funds[symbol][state] += 1
    require(sorted(review["funds"],key=lambda r:r["fund"]) == [funds[f] for f in sorted(funds)],
            "Distinct forecast counts differ")
    active = [v for v in events.values() if v["open"]+v["overdue"]+v["starts"]]
    by_date = lambda r:(r["ex"],r["fund"])
    require(sorted(review["rows"],key=by_date)==sorted(active,key=by_date), "Distribution rows differ")
    print(json.dumps(dict(edition=roadmap["edition"],matchedDates=len(events),openings2027=len(next_events),pending=len(seen),
                          scheduledCrossings=sum(r["open"]+r["overdue"] for r in funds.values()),
                          starts=sum(r["starts"] for r in funds.values()),funds=len(funds))))


if __name__ == "__main__":
    verify()
