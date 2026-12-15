"""Rebuild the Treasury bill comparison from government XML, offline.

The source-only check runs before the sealed price comparison. No access to
prospective outcome ledgers, account credentials, or network resources.
"""
import argparse
from collections import defaultdict, deque
import datetime as dt
from decimal import Decimal
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import runpy
from statistics import fmean
from xml.etree import ElementTree as xml

WEB = Path(__file__).resolve().parents[1]
REF = runpy.run_path(str(WEB / "scripts/verify-international-funds.py"))
OPS = REF["support"]
check, private, sha, digest, stamp, clock = (OPS[k] for k in ("check", "private", "sha", "js_hash", "stamp", "local_clock"))
METHOD = "retail-bills-v1"
ROOT = WEB / ".consensus/private-research" / METHOD
PANEL = "157d3b7ce6eda7a00962f61cf4965a0d7720d2ea53c020e69030a163d17148d8"
POLICY = "3f901c9c1463ec2d5ab5edcbb69da7629d254aa2530db31db874bb0858b4a34e"
CATALOGUE = "623b66da78d63439c766894e205b24c2a5af4cf041c54b81060654b5616f5e57"
TERMS = {f"{n}-Week" for n in (4, 6, 8, 13, 17, 26)}
LIMIT = 0.01 / 405


def near(a, b):
    check(math.isfinite(a) and math.isclose(a, b, rel_tol=0, abs_tol=1e-12), "Numerical mismatch")


def stored(name):
    # The sealed JS files have no whitespace inside any of their string fields.
    # Preserve their exact decimal spelling when hashing the compact form.
    content = private(ROOT / f"{name}.json")
    return json.loads(content), sha(b"".join(content.split()))


def original(path, url):
    entry = json.loads(private(path))
    t = stamp(entry["received"])
    check(entry["url"] == url and entry["sha"] == sha(entry["body"].encode()) and
          stamp("2026-10-01T00:00:00.000Z") <= t <= dt.datetime.now(dt.timezone.utc), "Invalid source file")
    return entry["body"], entry["sha"]


def parse_sale(row):
    date, issue, mat = (dt.date.fromisoformat(row[k + "_date"]) for k in ("auction", "issue", "maturity"))
    term = row["security_term"]
    name = row["xml_filenm_comp_results"]
    check(date < issue and abs((mat-issue).days - 7*int(term.split("-")[0])) <= 1 and
          row["record_date"] == str(issue) and re.fullmatch("R_" + date.strftime("%Y%m%d") + r"_[1-4]\.xml", name),
          "Issue or term error")
    body, pin = original(ROOT / "xml" / (name + ".json"), "https://www.treasurydirect.gov/xml/" + name)
    check("<!" not in body and len(body.encode()) <= 65536, "Unexpected XML")
    doc = xml.fromstring(body)
    check(doc.tag == "{http://www.treasurydirect.gov/}AuctionData" and
          [el.tag for el in doc] == ["AuctionAnnouncement", "AuctionResults"], "Unrecognized result format")
    a, b = doc

    def value(parent, key):
        one, = parent.findall(key)
        check(one.text and one.text.strip() == one.text and not one.attrib and not list(one), "Invalid " + key)
        return one.text

    ch, = [label for label in ("TreasuryRetail", "TreasuryDirect") if a.find(label + "TenderAccepted") is not None]
    expected = {"SecurityType": "BILL", "SecurityTermWeekYear": term.upper(), "CUSIP": row["cusip"],
                "AuctionDate": str(date), "IssueDate": str(issue), "MaturityDate": str(mat), "SOMAIncluded": "N",
                "NonCompetitiveTenderAccepted": "Y", "CompetitiveTenderAccepted": "Y", ch + "TenderAccepted": "Y"}
    check(all(value(a, tag) == exp for tag, exp in expected.items()) and
          row["treas_retail_tenders_accepted"] == row["noncomp_tenders_accepted"] == "Yes" and
          row["soma_included"] == "No" and value(b, "ResultsPDFName") == name[:-4]+".pdf", "Announcement differs")
    offered = int(row["offering_amt"])
    check(offered > 0 and Decimal(value(a, "OfferingAmount")) * 10**9 == offered, "Billions differ")
    close = dt.datetime.strptime(value(a, "CompetitiveClosingTime"), "%H:%M")
    check(close.strftime("%I:%M %p") == row["closing_time_comp"], "Auction close differs")
    available = None
    if b.find("ReleaseTime") is not None and not any(re.search(r"^(Amended|Revised|Reissued|Correction|Amendment)",
                                                               el.tag, re.I) for el in doc.iter()):
        release = dt.datetime.strptime(value(b, "ReleaseTime"), "%H:%M")
        minute = stamp(clock(date, release.hour, release.minute, OPS["NY"]))
        check(release >= close and minute <= stamp(str(date)+"T22:00:00Z"), "Unverified release minute")
        available = minute + dt.timedelta(minutes=1)

    mapping = {"PrimaryDealer": "primary_dealer", "IndirectBidder": "indirect_bidder", "DirectBidder": "direct_bidder",
               "Competitive": "comp", "NonCompetitive": "noncomp", "FIMA": "fima_noncomp",
               "SOMA": "soma", "Total": "total", ch: "treas_retail"}
    numbers = {}
    for tag, key in mapping.items():
        amount = value(b, tag+"Accepted")
        check(amount == row[key+"_accepted"] and re.fullmatch(r"(0|[1-9]\d{0,13})", amount), "Par mismatch " + tag)
        numbers[key] = int(amount)
    check(sum(b.find(k+"Accepted") is not None for k in ("TreasuryDirect", "TreasuryRetail")) == 1,
          "Multiple retail channels")
    dealers = sum(numbers[k] for k in ("primary_dealer", "indirect_bidder", "direct_bidder"))
    issued = dealers + numbers["noncomp"] + numbers["fima_noncomp"]
    check(0 < dealers == numbers["comp"] and issued + numbers["soma"] == numbers["total"] and
          0 < numbers["treas_retail"] <= numbers["noncomp"] and abs(issued - offered)*1000 <= offered,
          "Unbalanced sales")
    return date, (term, available, numbers["treas_retail"]/issued, offered, pin)


def rebuild():
    check(sha((WEB / "docs/TREASURY_RETAIL_BILLS.md").read_bytes()) == POLICY, "Registration changed")
    file = ROOT / "catalogue.json"
    url = json.loads(private(file))["url"]
    body, pin = original(file, url)
    check(pin == CATALOGUE and url.startswith("https://api.fiscaldata.treasury.gov/services/api/fiscal_service/"
                                            "v1/accounting/od/auctions_query?fields="), "Wrong register")
    data = json.loads(body)
    check(len(data["data"]) == data["meta"]["total-count"] == 1562 and data["links"]["next"] is None,
          "Incomplete register")
    groups = defaultdict(list)
    hashes = []
    for r in data["data"]:
        check(r["security_type"] == "Bill", "Wrong security")
        if r["security_term"] not in TERMS or r["cash_management_bill_cmb"] != "No":
            continue
        d, sale = parse_sale(r)
        check(sale[0] not in {s[0] for s in groups[d]}, "Duplicate auction")
        groups[d].append(sale)
        hashes.append(sale[-1])
    check(len(set(hashes)) == len(hashes) == 1318, "Missing or repeated auctions")
    dates = OPS["trading_days"]("2022-01-03", "2026-10-01")
    full = [d for d in dates if OPS["market_close"](d) == 16]
    rows, rejected = [], dict(calendar=0, lookback=0, timing=0)
    windows = {term: deque(maxlen=5) for term in TERMS}
    for d in sorted(groups):
        active = []
        for term, available, share, offered, source in groups[d]:
            w = windows[term]
            check(not w or 6 <= (d-w[-1][0]).days <= 8, "Unexpected auction gap")
            w.append((d, available, math.log(share), math.log(offered), source))
            active.append(w)
        if d < dates[0]:
            continue
        nxt = dates[dates.index(d)+1] if d in dates and d < dates[-1] else None
        if d not in full or nxt not in full or full.index(nxt) < 5:
            rejected["calendar"] += 1
            continue
        if any(len(w) != 5 for w in active):
            rejected["lookback"] += 1
            continue
        decision = clock(nxt, 8, 0, OPS["NY"])
        if any(r[1] is None or r[1] >= stamp(decision) for w in active for r in w):
            rejected["timing"] += 1
            continue

        def change(i):
            return fmean(w[-1][i] - fmean(r[i] for r in list(w)[:-1]) for w in active)
        rows.append(dict(date=str(d), target=str(nxt), at=decision, terms=[r[0] for r in groups[d]],
                         evidence=digest([r[4] for w in active for r in w]), supply=change(3), participation=change(2)))
    return rows, rejected, digest(hashes)


def evidence(diffs, seed, row):
    # Independent circular block implementation with precomputed block sums.
    n = len(diffs)
    check(n >= 100 and all(-1 <= d <= 1 for d in diffs), "Invalid loss differences")
    width = 1
    while width**3 < n:
        width += 1
    count = math.ceil(4/LIMIT) - 1
    check(row["blockLength"] == width and row["resamples"] == count, "Block or resolution changed")
    both = diffs + diffs
    sums_by_width = {w: [sum(both[i:i+w]) for i in range(n)] for w in {width, n % width or width}}
    blocks = [sums_by_width[min(width, n-k)] for k in range(0, n, width)]
    state = int.from_bytes(sha256(seed.encode()).digest()[:4], "little")
    mask = (1 << 32) - 1
    center = fmean(diffs)
    near(center, row["meanImprovement"])
    dist = []
    above = 0
    for _ in range(count):
        total = 0
        for sums in blocks:
            state = (state + 0x6d2b79f5) & mask
            x = ((state ^ (state >> 15)) * (state | 1)) & mask
            x ^= (x + ((x ^ (x >> 7)) * (x | 61))) & mask
            total += sums[((x ^ (x >> 14)) * n) >> 32]
        dist.append(total/n)
        above += total/n >= 2*center
    dist.sort()
    lower, upper = (2*center - dist[int(q*(count-1))] for q in (0.975, 0.025))
    near(lower, row["interval95"][0])
    near(upper, row["interval95"][1])
    p = (1+above)/(1+count)
    check(p == row["pValue"], "Paired test differs")
    return center > 0.01 and lower > 0 and p <= LIMIT


def evaluate(rows, full, fund, expected):
    index = {r["session"]: i for i, r in enumerate(full)}
    observations = []
    for r in rows:
        i = index[r["target"]]
        bar = full[i]
        check(i >= 5 and full[i-1]["session"] == r["date"] and full[i-1]["closeAt"] < r["at"] < bar["openAt"],
              "Price window mismatch")
        history = [math.log(p["close"]/p["open"]) for p in full[i-5:i]]
        features = [history[-1], fmean(history), fmean(map(abs, history)), r["supply"],
                    (1 if fund == "TLT" else -1) * r["participation"]]
        observations.append(dict(features=features, up=int(bar["close"] > bar["open"]), tie=bar["close"] == bar["open"],
                                 id=fund + "/" + r["target"], decision=r["at"]))
    i, j = 3*len(rows)//5, 4*len(rows)//5
    train, val, test = observations[:i], observations[i:j], observations[j:]
    check(expected["fund"] == fund and [len(train), len(val), len(test)] == expected["counts"] and
          len(train) >= 300 and len(val) >= 100 and len(test) >= 100 and expected["start"] == test[0]["decision"]
          and expected["end"] == test[-1]["decision"] and sum(r["up"] for r in test) == expected["up"] and
          sum(r["tie"] for r in test) == expected["ties"], "Chronological split changed")
    retail, candidate = OPS["fit"](5, train, val, test)
    base, control = OPS["fit"](4, train, val, test)
    coefficient = retail["weights"][-1]
    near(coefficient, expected["coefficient"])
    check([retail["regularization"], base["regularization"]] == expected["penalty"], "Selection changed")
    predictions = [[r["id"], r["up"], f"{a:.9f}", f"{b:.9f}"]
                   for r, a, b in zip(test, candidate, control, strict=True)]
    check(digest(predictions) == expected["forecasts"], "Forecast digest differs")

    def losses(values, result):
        pairs = [(p, r["up"]) for p, r in zip(values, test, strict=True)]
        v = [(p-y)**2 for p, y in pairs]
        check(sum((p > 0.5) == y for p, y in pairs) == result["correct"], "Correct count differs")
        near(fmean(v), result["brier"])
        return v
    v = losses(candidate, expected)
    baseline = fmean(r["up"] for r in train)
    targets = {"base": control, "prevalence": [baseline]*len(test), "coin": [0.5]*len(test)}
    passed = []
    for (k, predicted), result in zip(targets.items(), expected["controls"], strict=True):
        check(k == result["k"], "Baseline order")
        diffs = [x-y for x, y in zip(losses(predicted, result), v, strict=True)]
        passed.append(evidence(diffs, f"{METHOD}:{fund}:{k}", result))
    check(expected["replicate"] is (coefficient > 0 and all(passed)), "Replication flag")


def verify(mode):
    rows, rejected, xml_sha = rebuild()
    summary = dict(auctions=1318, xml=xml_sha, targets=len(rows), exclusions=rejected)
    if mode == "sources":
        return summary
    stored_rows, pin = stored("features")
    check(pin == PANEL and stored_rows["method"] == METHOD and stored_rows["policy"] == POLICY and
          stored_rows["sourceHash"] == CATALOGUE and stored_rows["xml"] == xml_sha and
          stored_rows["reasons"] == rejected, "Feature manifest differs")
    for computed, saved in zip(rows, stored_rows["rows"], strict=True):
        for k in ("participation", "supply"):
            near(computed[k], saved[k])
        check({**computed, "participation": saved["participation"], "supply": saved["supply"]} == saved,
              "Window, eligibility or clock differs")
    if mode == "features":
        return {**summary, "panel": pin}
    report, report_hash = stored("result")
    check(report["method"] == METHOD and report["policy"] == POLICY and report["input"] == PANEL and
          report["forwardCredit"] == 0 and report["promotion"] is False and report["alpha"] == LIMIT, "Invalid report")
    folder = WEB / ".consensus/private-technical-momentum"
    original = json.loads(private(folder / "prelaunch-technical-momentum-volatility-v1.json", REF["CONTROL"]))
    dates = OPS["trading_days"]("2022-01-03", "2026-11-02")
    check(len(dates) == 1213 and original["before"] == OPS["CUTOFF"], "Prelaunch archive")
    for fund, h, result in zip(REF["FUNDS"], report["prices"], report["results"], strict=True):
        cohort, = [c for c in original["cohorts"] if c["instrument"] == fund]
        bars = REF["domestic"](folder, cohort, fund, dates)
        check(h == digest(bars), "Price control hash")
        full = [b for b, d in zip(bars, dates, strict=True) if OPS["market_close"](d) == 16]
        evaluate(rows, full, fund, result)
        print(json.dumps({"verified": fund, "test": result["counts"][2], "paired": 3}), flush=True)
    return {**summary, "result": report_hash, "replicate": sum(r["replicate"] for r in report["results"]),
            "production": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--through", choices=("sources", "features", "results"), default="results")
    print(json.dumps(verify(parser.parse_args().through)))
