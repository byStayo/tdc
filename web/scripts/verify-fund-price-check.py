"""Recheck the frozen five-fund forecast comparison offline with NumPy."""
import datetime as dt
import json
import math
from pathlib import Path
import runpy
from urllib.parse import parse_qs, urlsplit
import numpy as np

V = runpy.run_path(str(Path(__file__).with_name("verify-fund-calendars.py")))
W, F, WEB, DATA, SRC, clocks, read, check, sha, near = (V[k] for k in
    ("W", "F", "WEB", "DATA", "SOURCE", "clocks", "read", "check", "sha", "near"))
HOME = DATA / "private-research/fund-price-check-v1"
PLAN = "9180af809035d9865889ed4ea1639755750d86f7dc81201614deb433f51330db"
INDEX = "ee056ffb09f87ab7f32149818fa1e353c42b9e7bdac05d673e4b3caf514a4d29"
CAPTURE = "bda889deee6d70226c5965e4edb461628fd4b194b0af65812c12ed5d61784d35"
IDS = dict(SPY=10860, QQQ=9519, IWM=6213, DIA=3116, TLT=11418)
DAYS = clocks["trading_days"]("2022-01-03", "2026-11-02")
FIRST = V["FIRST"]

def second(fund, pin, basis):
    packet, h = read(HOME / f"{fund}-{basis}.json")
    check(h == pin[basis], "Different signed packet")
    url = urlsplit(packet["source"])
    check(url.scheme == "https" and url.netloc == "getmarkethistory.com" and
          url.path == f"/query/v1/bars/stocks/us/{fund}/1d" and not url.fragment and
          parse_qs(url.query, strict_parsing=True) == {
              "start":["2022-01-03"], "end":["2026-11-02"], "feed":["consolidated"], "hours":["regular"],
              "adjust":[basis], "tz":["exchange"], "limit":["1300"], "format":["jsonl"]}, "Wrong price request")
    header = packet["headers"]
    check(sha(packet["text"].encode()) == packet["sha256"] and
          header["x-format"] == "jsonl" and header["x-session"] == "exchange America/New_York 00:00"
          and header["x-feed"] == "consolidated" and header["x-hours"] == "regular"
          and header["x-row-count"] == "1213" and header["x-bars-charged"] == "1300"
          and header["x-bars-paid-remaining"] == "0" and int(header["x-bars-remaining"]) >= 10_000
          and not set(header).intersection({"x-next-cursor","link","x-limit-clamped"}), "Wrong price response")
    prices = []
    for d, raw in zip(DAYS, packet["text"].splitlines(), strict=True):
        row = json.loads(raw)
        expected = dt.datetime.combine(d, dt.time.min, tzinfo=F["ny"])
        check(dt.datetime.fromisoformat(row["timestamp"]) == expected and row["symbol"] == fund
              and row["symbol_id"] == IDS[fund] and row["is_gap"] is False and row["gap_fill_method"] == 0
              and row["volume"] > 0 and row["trade_count"] > 0
              and all(0 < row["low"] <= row[key] <= row["high"] for key in ("open","close","vwap")),
              "Inconsistent OHLC or daily date")
        prices.append((row["open"],row["close"]))
    return np.array(prices)


def compare(a, b, days, receipt):
    i = np.array([DAYS.index(dt.date.fromisoformat(day)) for day in days])
    k = days.index(FIRST[0])
    a_sign = np.sign(a[:,1]-a[:,0])
    b_sign = np.sign(b[:,1]-b[:,0])
    equal = a == b
    same = np.abs(a-b) <= .01 + np.spacing(np.maximum(a,b))*2
    for tag, idx in [("all",np.arange(len(a))), ("initial",i[:k]), ("test",i[k:]), ("model",i)]:
        def n(mask):
            return int(mask[idx].sum())
        counts = dict(n=len(idx),open=n(equal[:,0]),close=n(equal[:,1]),bothWithinCent=n(same.all(axis=1)),
                      sameSign=n(a_sign==b_sign),sameLabel=n((a_sign>0)==(b_sign>0)),
                      firstTies=n(a_sign==0),secondTies=n(b_sign==0))
        check(counts == receipt[tag], "Session mismatch table differs")
    mismatches = []
    for j in np.flatnonzero(~equal.all(axis=1)):
        segment = "outside" if j not in i else ("test" if j in i[k:] else "initial")
        mismatches.append(dict(session=str(DAYS[j]),segment=segment,open=equal[j,0],close=equal[j,1],
            bothWithinCent=same[j].all(),sameSign=a_sign[j]==b_sign[j],sameLabel=(a_sign[j]>0)==(b_sign[j]>0),
            firstTie=a_sign[j]==0,secondTie=b_sign[j]==0))
    check(mismatches == receipt["mismatches"], "Price exceptions differ")
    return i

def refit(days, issued, close, x, y):
    parts = []
    grid = W["GRID"]
    for j, opening in enumerate(FIRST):
        first = days.index(opening)
        stop = days.index(FIRST[j+1]) if j < 5 else len(days)
        n = first-25
        check(n>=100 and close[first-1] < issued[first], "Unsettled training label")
        candidates = W["probabilities"](x[:n], y[:n], x[n:first], np.tile(grid,(34,1)))
        mse = ((candidates-y[n:first,None])**2).mean(axis=0).reshape(34,4)
        best = grid[mse.argmin(axis=1)]
        parts.append(W["probabilities"](x[:first],y[:first],x[first:stop],best[:,None]))
    return dict(zip(W["FIT_NAMES"],np.vstack(parts).T,strict=True))


def columns(d):
    singles = {k:d[k] for k in W["FIT_NAMES"][4:19]}
    p = np.array(list(singles.values()))
    return {"joint":d["joint"],"equal":p.mean(axis=0),"majority":(p>.5).mean(axis=0),**singles,
            "always-up":np.ones(p.shape[1]), "coin":np.full(p.shape[1],.5)}


def score(p, y, saved):
    check(int(((p>.5)==y).sum())==saved["hits"], "Directional accuracy differs")
    near(float(((p-y)**2).mean()),saved["brier"],"Squared error differs")


def verify():
    check(len(DAYS)==1213 and sha((WEB/"docs/FUND_CALENDAR_PRICE_CHECK.md").read_bytes())==PLAN,
          "Changed date range or price comparison")
    base, sig=read(V["ROOT"]/"forecasts.json")
    sources, stamp=read(HOME/"sources.json")
    comparison, receipt=read(HOME/"measurements.json")
    scores, report=read(HOME/"scores.json")
    check(sig==sources["frozen"]==INDEX and stamp==comparison["sources"]==CAPTURE and sources["plan"]==PLAN
          and receipt==scores["comparison"]=="7cbc86b02aa23add51704785c22c4aacf45233a8321090b0a71a8be8b2491ac8",
          "Changed sources, outputs or inputs")
    prices, frames=V["rebuild"]()
    prior, earlier=read(W["ROOT"]/"predictions.json")
    check(earlier==V["ORIGINAL"] and prices==base["identity"],"Previous comparison changed")
    control=DATA/"private-technical-momentum"
    index=V["get"](control/"prelaunch-technical-momentum-volatility-v1.json",SRC["CONTROL"])
    tests=0
    for k, fund in enumerate(V["FUNDS"]):
        row=sources["second"][k]
        sums=scores["results"][k]
        measured=comparison["measurements"][k]
        check(row["fund"]==sums["fund"]==measured["fund"]==fund,"Wrong fund")
        a=np.array([(m["open"],m["close"]) for m in SRC["domestic"](control,index["cohorts"][k],fund,DAYS)])
        b=second(fund,row,"raw")
        check(np.array_equal(b,second(fund,row,"splits")),"Split basis differs")
        days,issued,close,x,y,_,_=frames[k]
        i=compare(a,b,days,measured)
        technical=V["TERMS"].index("technicals")
        updated=x.copy()
        updated[:,technical]=[math.log(c/o) for o,c in b[i-1]]
        check(np.count_nonzero(updated[:,technical]!=x[:,technical])==measured["changedTechnicals"],
              "Different technical returns")
        alt=(b[i,1]>b[i,0]).astype(int)
        previous, key=read(V["ROOT"]/f"predictions-{fund}.json")
        check(key==base["records"][k],"Original prediction packet differs")
        old=columns(V["forecasts"](k,frames[k],prior["panel"][k],previous["prediction"])[4])
        new=columns(refit(days,issued,close,updated,alt))
        forecast, signature=read(HOME/f"forecast-{fund}.json")
        first=days.index(FIRST[0])
        labels=y[first:]
        revised=alt[first:]
        check(signature==sums["identity"] and forecast["comparison"]==receipt
              and len(labels)==V["TEST"][k]==sums["n"]==len(forecast["retrained"])
              and int(labels.sum())==sums["firstUp"] and int(revised.sum())==sums["secondUp"],
              "Retrained series differs")
        tests+=len(labels)
        for day, record in zip(days[first:],forecast["retrained"],strict=True):
            check(day==record["day"] and record["fold"]==sum(day>=d for d in FIRST)-1
                  and list(record["predictions"])==list(new), "Changed prediction date, columns, or fold")
        for key, fit in zip(new,sums["fits"],strict=True):
            p,q=old[key],new[key]
            observed=np.array([t["predictions"][key] for t in forecast["retrained"]])
            near(q,observed,"Different new price-series probability")
            check(key==fit["id"] and np.array_equal(q>.5,observed>.5) and
                  int(((p>.5)!=(q>.5)).sum())==fit["changedCalls"],"Changed directional prediction")
            near(float(np.abs(q-p).mean()),fit["meanProbabilityChange"],"Different mean probability change")
            score(p,labels,fit["original"])
            score(p,revised,fit["rescored"])
            score(q,revised,fit["refit"])
    check(tests==1046 and len(scores["results"])==len(frames)==5,"Missing a fund")
    print(json.dumps(dict(digest=report,forecasts=tests,pricePairs=len(DAYS)*len(frames),
                          replacementProbabilities=tests*len(new),comparisons=3*len(new)*len(frames))))

if __name__=="__main__":
    verify()
