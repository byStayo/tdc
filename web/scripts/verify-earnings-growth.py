"""Reconstruct the quarterly earnings ledger and compare the model independently.

No HTTP access. --features stops without opening any price observations.
"""
import argparse
from collections import Counter, defaultdict
from datetime import date, datetime
import gzip
from io import BytesIO
import json
import math
from pathlib import Path
import runpy
from statistics import fmean
from zipfile import ZipFile
import duckdb

WEB = Path(__file__).resolve().parents[1]
METHOD = "earnings-surprise-v1"
ROOT = WEB / ".consensus/private-research" / METHOD
CONTROL = runpy.run_path(str(WEB / "scripts/verify-retail-bills.py"))
REF, OPS = CONTROL["REF"], CONTROL["OPS"]
check, private, sha, digest = (OPS[k] for k in ("check","private","sha","js_hash"))
near, evidence = CONTROL["near"], CONTROL["evidence"]
POLICY = "616ef907f1ce1e44e4fb6431d541d070dd62531dc5aff2e3b714a565c0ae21f6"
SOURCE = "40893f6e919935a6eef5d315754d6c2a4e56f6749f6821a9577c6fa471c1a5ad"
INPUT = "99f50d3441ce2a05ba10deed5238fd82d3ea4590795ec2e689a51cc654d068f8"
PANEL = "6ae76767a65130d6e85fc5e757d38b80c6ea9cf64898f3da4a7340750aedc4cc"
LIMIT = .01/405


def original(name, url, hashes):
    p = ROOT / name
    receipt = json.loads(private(p.with_suffix(".json")))
    data = private(p, receipt["sha256"], limit=20_000_000)
    check(receipt["bytes"] == len(data) and receipt["url"] == url and receipt["status"] == 200 and
          datetime.fromisoformat(receipt["observedAt"]).year == 2026, "Original differs")
    hashes.append(sha(data))
    return data


def ledger():
    hashes = []
    base = "https://huggingface.co/datasets/ZipLime/earnings-calendar/resolve/b8a956f4f956d1706ccf1139a81a2e8f4c899933"
    original("earnings.parquet", base + "/data/earnings/part-00000.parquet", hashes)
    records = {}
    for i in range(24):
        y, q = 2020+(i+3)//4, (i+3)%4+1
        link = f"https://www.sec.gov/Archives/edgar/full-index/{y}/QTR{q}/master.zip"
        with ZipFile(BytesIO(original(f"{y}q{q}.zip", link, hashes))) as z, z.open("master.idx") as f:
            for b in f:
                if b"|8-K|" not in b and b"|10-Q|" not in b:
                    continue
                company, form, day, name = b.strip().rsplit(b"|", 3)
                if form not in (b"8-K", b"10-Q"):
                    continue
                cik = int(company.split(b"|",1)[0])
                check(int(name.split(b"/")[-2]) == cik, "CIK mismatch")
                key = (cik,name.split(b"/")[-1][:-4].decode(),form.decode())
                records[key] = day.decode() if key not in records else None
    check(sha("".join(hashes).encode()) == SOURCE and len(records)==531607, "Original files differ")
    return records


def matched():
    records = ledger()
    query = """select cik, form, accession_number, statement_accession, announced_date_et::varchar,
           epoch(announced_at), epoch(statement_accepted_at), period_end::varchar, fiscal_period,
           fiscal_year, quarters, currency, figures_source, revenue, revenue_year_ago, net_income
           from dataset where announced_date_et >= '2020-10-01'"""
    result = []
    with duckdb.connect(config={"threads":1, "memory_limit":"110MB",
                                "autoload_known_extensions":False,"autoinstall_known_extensions":False}) as conn:
        conn.from_parquet(str(ROOT / "earnings.parquet")).create_view("dataset")
        cursor = conn.execute(query)
        while rows := cursor.fetchmany(1024):
            for cik, form, press, report, day, a, b, end, fp, fy, q, cc, src, rev, old, profit in rows:
                if (form != "8-K" or q != 1 or fp not in {"Q1","Q2","Q3"} or cc != "USD"
                    or not fy or src != "company_fundamentals" or b<a or not end):
                    continue
                amounts = [profit,rev,old]
                if None in amounts or min(rev,old)<=0 or not all(abs(x)<2**53 and x==int(x) for x in amounts):
                    continue
                d1 = records.get((int(cik),press,"8-K"))
                d2 = records.get((int(cik),report,"10-Q"))
                if not d2 or not d1 or d1!=day:
                    continue
                announced, filed = (datetime.fromtimestamp(u,OPS["NY"]).date() for u in (a,b))
                if announced.isoformat()!=day or filed.isoformat()!=d2 or not (0<(announced-date.fromisoformat(end)).days<=90
                        and 0<=(filed-announced).days<=30):
                    continue
                result.append([cik,report,d2,end,fy,fp,*map(int,amounts),press,day])
    result.sort()
    data = gzip.decompress(private(ROOT / "candidates.json.gz"))
    check(digest(result) == sha(data) == INPUT, "Raw projected links differ")
    return result


def changes():
    pairs = matched()
    statements = {}
    for row in pairs:
        check(statements.setdefault(tuple(row[:2]),row[:9]) == row[:9], "Conflicting duplicate")
    check(len(pairs)==38971 and len(statements)==37530, "Unexpected deduplication")
    by_year = defaultdict(list)
    results = []
    for item in sorted(statements.values(),key=lambda r:(r[2],r[0],r[1])):
        by_year[(item[0],item[4],item[5])].append(item)
    for (cik,y,q), items in by_year.items():
        # The first filing wins only if it is unique that day. Future filings
        # cannot be used to rewrite the original decision.
        if len(items)>1 and items[0][2]==items[1][2]:
            continue
        p = items[0]
        previous = [v for v in by_year[cik,y-1,q] if v[2]<p[3]] if (cik,y-1,q) in by_year else []
        if len(previous)!=1:
            continue
        prior = previous[0]
        distance = (date.fromisoformat(p[3])-date.fromisoformat(prior[3])).days
        if not 364<=distance<=366 or p[8] != prior[7]:
            continue
        def direction(index):
            return int(p[index]>prior[index])-int(p[index]<prior[index])
        results.append(dict(cik=cik,statement=p[1],filed=p[2],earlier=prior[1],profit=direction(6),sales=direction(7)))
    return sorted(results,key=lambda r:(r["filed"],r["cik"],r["statement"]))


def rebuild():
    check(sha((WEB/"docs/EARNINGS_GROWTH_STUDY.md").read_bytes()) == POLICY, "Protocol changed")
    events = changes()
    by_date = defaultdict(list)
    for row in events:
        by_date[date.fromisoformat(row["filed"])].append(row)
    trading = OPS["trading_days"]("2022-01-03","2026-10-01")
    reasons = dict(lookback=0,short=0,thin=0)
    rows = []
    prior_full = 0
    for i,d in enumerate(trading):
        is_full = OPS["market_close"](d)==16
        enough = prior_full>=5
        prior_full += int(is_full)
        if not enough:
            reasons["lookback"]+=1
            continue
        if not is_full:
            reasons["short"]+=1
            continue
        recent = [event for day in trading[i-5:i] for event in by_date[day]]
        freq = Counter(r["cik"] for r in recent)
        members = [r for r in recent if freq[r["cik"]]==1]
        if len(members)<3:
            reasons["thin"]+=1
            continue
        rows.append(dict(target=d.isoformat(),at=OPS["local_clock"](d,8,0,OPS["NY"]),
                         **{"from":trading[i-5].isoformat()},through=trading[i-1].isoformat(),firms=len(members),
                         profit=sum(r["profit"] for r in members),sales=sum(r["sales"] for r in members),
                         members=digest(members)))
    panel = dict(method=METHOD,policy=POLICY,archives=SOURCE,links=38971,statements=37530,conflicts=0,
                 compared=len(events),changes=digest(events),reasons=reasons,rows=rows)
    check(digest(panel)==PANEL and panel==json.loads(private(ROOT / "features.json")), "Window or membership differs")
    return rows


def evaluate(rows, full, fund, expected):
    index = {r["session"]: i for i, r in enumerate(full)}
    observations = []
    for r in rows:
        i = index[r["target"]]
        bar = full[i]
        check(i >= 5 and full[i-1]["closeAt"] < r["at"] < bar["openAt"],
              "Price window mismatch")
        history = [math.log(p["close"]/p["open"]) for p in full[i-5:i]]
        features = [history[-1], fmean(history), fmean(map(abs, history)),
                    *[(1 if fund != "TLT" else -1) * r[k]/r["firms"] for k in ("profit", "sales")]]
        observations.append(dict(features=features, up=int(bar["close"] > bar["open"]), tie=bar["close"] == bar["open"],
                                 id=fund + "/" + r["target"], decision=r["at"]))
    i, j = 3*len(rows)//5, 4*len(rows)//5
    train, val, test = observations[:i], observations[i:j], observations[j:]
    check(expected["fund"] == fund and [len(train), len(val), len(test)] == expected["counts"] and
          len(train) >= 300 and len(val) >= 100 and len(test) >= 100 and expected["start"] == test[0]["decision"]
          and expected["end"] == test[-1]["decision"] and sum(r["up"] for r in test) == expected["up"] and
          sum(r["tie"] for r in test) == expected["ties"], "Chronological split changed")
    augmented, candidate = OPS["fit"](5, train, val, test)
    base, control = OPS["fit"](4, train, val, test)
    coefficient = augmented["weights"][-1]
    near(coefficient, expected["coefficient"])
    check([augmented["regularization"], base["regularization"]] == expected["penalty"], "Selection changed")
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


def verify(features_only):
    rows=rebuild()
    check(len(rows)==1094,"Session count changed")
    if features_only:
        return {"dates":len(rows),"sources":25,"pricesOpened":False,"sha256":PANEL}
    data=private(ROOT / "result.json")
    report, report_hash = json.loads(data), sha(b"".join(data.split()))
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
    return {"dates":len(rows), "models":5, "forwardCredit":0, "report":report_hash,
            "replicate":sum(r["replicate"] for r in report["results"])}


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--features",action="store_true")
    print(json.dumps(verify(parser.parse_args().features)))
