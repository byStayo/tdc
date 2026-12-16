"""Offline verification of the pinned aggregate inputs, session join, fit and block comparisons."""
import csv
import datetime as dt
import gzip
from hashlib import sha1
import json
from math import log
from pathlib import Path
import runpy

P = runpy.run_path(str(Path(__file__).with_name("verify-pair-flows.py")))
WEB, DATA, SOURCE, FUNDS, check, sha, support, private, get = (
    P[k] for k in ("WEB","DATA","SOURCE","FUNDS","check","sha","support","private","get"))
METHOD = "x-shared-attention-five-funds-v1"
WORK = DATA / "private-research" / METHOD
RAW = DATA / "private-x-attention/v1"
PLAN = "5204d48e81b92eb4f59d494d82ae24ad878bae7043bf3aa6341f6f601ef26ef8"
MANIFEST = "45cca16bdbf688d36f1e421b6e8dafc86c626a42269d0ec73169f9ad9cdfd212"
INPUT = "c2dda3cf02d77c2cc6954a7de28ae5866eec050f313dd62426f7a364a6cb7bd2"
OUTPUT = "4fad5d935cf009474a9db3353146597ef54f4def603c74db6052287a84bfdb10"


def aggregate_inputs():
    check(sha((WEB/"docs/X_SHARED_ATTENTION.md").read_bytes()) == PLAN, "Different comparison")
    text = (WEB/"scripts/x-shared-inventory.json").read_bytes()
    check(sha(text) == MANIFEST, "Different source revision")
    months = json.loads(text)["months"]
    blob = get(WORK/"source.json", INPUT)
    src = blob["payload"]
    check(sha(json.dumps(src,separators=(",",":")).encode()) == blob["sha256"] and src["method"] == METHOD and
          src["plan"] == PLAN and src["manifest"] == MANIFEST, "Different attention inventory")
    rows = []
    for (month, (_,digest)), seal in zip(months.items(), src["receipts"], strict=True):
        original = get(WORK/(month+".json"), seal)["payload"]
        check(original["month"] == month and original["sha256"] == digest and original["plan"] == PLAN,
              "Different monthly reference")
        rows.extend(original["days"])
    check(src["days"] == rows, "Changed aggregate inputs")

    counts = private(RAW/"daily_collection_counts.csv")
    identity = b"blob " + str(len(counts)).encode() + b"\0" + counts
    check(sha1(identity).hexdigest() == "ed2371dfa10ec7c3a34bb21e7e8e5585eefbc7d2",
          "Missing original query counts")
    groups = {}
    for r in csv.DictReader(counts.decode().splitlines()):
        groups.setdefault(r["date"],set()).add(r["collection"])
    path = RAW/"daily_ticker_stats.csv.gz"
    private(path,"35a97748c4d89ed43c4ac1bcecc3f8cab4afbfced8060e1b6fad862316c70af5",50_000_000)
    data = {}
    with gzip.open(path,"rt",newline="") as csvfile:
        for row in csv.reader(csvfile):
            if row[1] in FUNDS and row[0][:7] in months:
                data.setdefault(row[0],{})[row[1]] = (int(row[2]),int(row[3]))
    eligible = sorted(d for d,funds in data.items() if len(funds) == 5 and min(v[1] for v in funds.values()) >= 10)
    check([r[0] for r in rows] == eligible, "Incorrect date or privacy filter")
    result = {}
    for day, n, a, units, total, multiple, active, search in rows:
        check([data[day][f] for f in FUNDS] == list(zip(n,a,strict=True)) and
              active == len(groups.get(day,set())) and search == ("cashtag_search" in groups[day]),
              "Mention, contributor or collection totals differ")
        check(sum(units) == 60 * total and max(n) <= total and 0 <= multiple <= total and
              multiple <= sum(n)-total <= 4*multiple and
              all(12*v <= weight <= 60*v for weight,v in zip(units,n,strict=True)), "Broken allocation")
        if search:
            result[day] = [[log(n[i]/sum(n)),log(a[i]/sum(a)),log(sum(n)),active,
                            log(units[i] * sum(n)/(sum(units)*n[i]))] for i in range(5)]
    totals = dict(days=len(rows), posts=sum(r[4] for r in rows), shared=sum(r[5] for r in rows),
                  mentions=sum(sum(r[1]) for r in rows))
    return result, totals


def verify():
    index, totals = aggregate_inputs()
    days = support["trading_days"]("2022-01-03","2026-11-02")
    windows, chosen = [], []
    for i, today in enumerate(days):
        if not i or str(days[i-1]) < "2024-01-02" or str(today) > "2026-05-01":
            continue
        if any(support["market_close"](d) != 16 for d in days[i-1:i+1]):
            continue
        day = str(today-dt.timedelta(days=1))
        if day in index:
            windows.append([day,str(days[i-1]),str(today)])
            chosen.append((i,index[day]))
    check(len(windows) == 530, "Different shared date count")
    report = get(WORK/"comparison.json",OUTPUT)["report"]
    s = report["summary"]
    check(s["method"] == METHOD and s["source"] == INPUT and s["plan"] == PLAN and s["manifest"] == MANIFEST and
          all(s[k] == v for k,v in totals.items()) and report["dates"] == windows and not s["promoted"] and
          (s["train"],s["validate"],s["test"]) == (330,100,100) and
          [s[k] for k in ("first","trainThrough","testFrom","last")] == [windows[i][2] for i in (0,329,430,-1)],
          "Reported source totals, dates or design differ")
    base = DATA/"private-technical-momentum"
    reference = get(base/"prelaunch-technical-momentum-volatility-v1.json",SOURCE["CONTROL"])
    passed = 0
    for k,ticker in enumerate(FUNDS):
        bars = SOURCE["domestic"](base,reference["cohorts"][k],ticker,days)
        check(report["priceControls"][k] == support["js_hash"](bars), "Different prior history")
        samples = []
        for i, matrix in chosen:
            prev, target = bars[i-1:i+1]
            move = prev["close"] - prev["open"]
            samples.append(([(move>0)-(move<0),*matrix[k]],int(target["close"]>target["open"])))
        passed += P["check_addition"](ticker,samples,s["results"][k],report["predictions"][k],METHOD,PLAN,
                                      train=330,start=430,width=6,control="raw",penalty="rawPenalty")
    check(passed == s["passed"], "Qualification count differs")
    print(json.dumps(dict(**totals,sharedDates=len(windows),funds=5,modelPredictions=500,
                          comparisons=15,passed=passed,promoted=False)))


if __name__ == "__main__":
    verify()
