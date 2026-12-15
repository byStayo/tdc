"""Rebuild every per-ETF date, training split and probability. Offline only."""
import datetime as dt
import json
import math
from pathlib import Path
import re
import runpy
import numpy as np

W = runpy.run_path(str(Path(__file__).with_name("verify-fifteen-walk.py")))
F, DATA, WEB, FUNDS, TERMS, check, sha, get, near = (W[k] for k in
    ("F", "DATA", "WEB", "FUNDS", "FEATURES", "check", "sha", "get", "near"))
C, SOURCE, clocks, DATE = (F[k] for k in ("C", "BASE", "support", "DATE"))
ROOT = DATA / "private-research/fund-calendars-v1"
FIRST = ("2024-09-19", "2024-11-08", "2025-01-06", "2025-03-17", "2025-07-17", "2025-09-26")
COUNTS = (374, 364, 361, 323, 348)
TEST = (225, 222, 221, 174, 204)
POLICY = "0df2475d6e5afff1bee143517f64d77e79b0db0f41163050bed7951f86c4dcd2"
CALENDAR = "4c280195475454ef3df025b5644a9b97378b2fba9dd27e76de18f9f327f42c73"
JOIN = "692278c19f26966ac92aac0cd313cb498ac0dcbc55b125a16208d58be9c17cbc"
ORIGINAL = "dfd277ba3210032f0dad2ed736b7e32a41675427311763ed4faadebc7ee05db3"


def read(path):
    raw = F["private"](path)
    compact = re.sub(rb'"(?:[^"\\]|\\.)*"|\s+', lambda m: m[0] if m[0].startswith(b'"') else b'', raw)
    item = json.loads(compact)
    check(json.loads(raw) == item, "Record encoding differs")
    return item, sha(compact)


def option_reader(pin):
    source = get("private-cftc-options/cftc-tff-options-history-v1.json")["source"]
    check(sha(source.encode()) == pin, "Different CFTC release")
    reports = {}
    for r in json.loads(source):
        key = (r["cftc_contract_market_code"], DATE(r["report_date_as_yyyy_mm_dd"][:10]), r["futonly_or_combined"])
        check(key not in reports, "Duplicate CFTC entry")
        reports[key] = int(r["open_interest_all"]), r["contract_units"], r["market_and_exchange_names"]

    def change(k, stamp):
        def level(day):
            f, m = (reports[C["CODES"][k], day, mode] for mode in ("FutOnly", "Combined"))
            check(m[0] >= f[0] > 0 and m[1:] == f[1:], "Invalid underlying product")
            return m[0]-f[0], f[0], m[1:]
        after, base, code = level(DATE(stamp))
        before, _, prior = level(DATE(stamp)-dt.timedelta(days=7))
        check(code == prior, "Changed weekly underlying")
        return (after-before)/base
    return change


def rebuild():
    cal, signature = read(ROOT/"calendar.json")
    prices = get(ROOT/"prices.json")
    check(signature == CALENDAR == prices["calendar"] and prices["joined"] == JOIN
          and sha((WEB/"docs/FIFTEEN_FUND_CALENDARS.md").read_bytes()) == POLICY == cal["definition"]
          and tuple(cal["boundaries"]) == FIRST and prices["reference"] == ORIGINAL, "Changed protocol")
    archive = get(F["ROOT"] / "inputs.json", F["INPUTS"])
    prior = get(C["WORK"] / "inputs.json", C["INPUTS"])
    dates = clocks["trading_days"]("2022-01-03", "2026-11-02")
    pins, manifest = prior["manifest"]["sources"], archive["manifest"]
    outside = DATA / "private-market-history"/SOURCE["METHOD"]
    history = get(outside/"comparison.json", pins["international"])
    international = SOURCE["international"](outside, history["originals"], dates)["VXUS"]
    checked = C["prepared_rows"](dates, prior["rows"], pins, international)
    sample = [(j, d) for j, d in enumerate(checked) if DATE("2024-01-04") <= dates[d[0]] <= DATE("2026-05-01")]
    check(len(sample) == 398 and sample[-1][0] < 416, "Incorrect sample boundary")
    months = F["recommendations"](manifest)
    prev = clocks["previous_period"]
    social = F["audience"](manifest)
    options = option_reader(pins["cftc"])
    folder = DATA/"private-technical-momentum"
    verified = get(folder/"prelaunch-technical-momentum-volatility-v1.json", SOURCE["CONTROL"])
    check(verified["before"] == clocks["CUTOFF"], "Wrong price cutoff")
    result = []
    for k, fund in enumerate(FUNDS):
        morning, overlaps = F["premarket"](fund, manifest["sources"][k], [dates[d[0]-1] for _,d in sample])
        check(overlaps == manifest["edgeMatches"][k], "Changed premarket checks")
        bars = SOURCE["domestic"](folder, verified["cohorts"][k], fund, dates)
        check(prices["series"][k] == dict(fund=fund,sha=F["js_hash"](bars)), "Different price file")
        days, issued, x, y, close, ties = [], [], [], [], [], []
        for j, (i, common, positions) in sample:
            day, yesterday = dates[i], dates[i-1]
            if str(yesterday) not in social or not morning[yesterday]:
                continue
            active, first, last, pre = morning[yesterday]
            at = C["clock"](day,8,0,F["ny"])
            old, today = bars[i-1:i+1]
            check(active>=2 and first<last<at and old["closeAt"]<at<today["openAt"]<today["closeAt"]<verified["before"]
                  and (not close or close[-1]<at), "Forecast includes future observations")
            week = prior["rows"][j]["positions"][k]["reportDate"]
            features = dict(common, technicals=math.log(old["close"]/old["open"]), institutions=positions[k][0],
                            options=options(k,week), premarket=pre, analysts=months[prev(prev(str(day)[:7]))],
                            social=social[str(yesterday)][k])
            x.append([features[key] for key in TERMS])
            y.append(int(today["close"]>today["open"]))
            days.append(str(day))
            issued.append(at)
            close.append(today["closeAt"])
            ties.append(int(today["close"]==today["open"]))
        extra = sorted(item["day"] for item in archive["excluded"] if not item["social"] and fund not in item["premarket"])
        check(cal["calendars"][k] == dict(fund=fund,days=days,extra=extra)
              and len(days) == COUNTS[k] and len(days)-days.index(FIRST[0]) == TEST[k], "Changed calendar")
        result.append((days,issued,close,np.array(x),np.array(y),np.array(ties),np.isin(days,extra)))
    return prices, result


def fit(known, test, stamp, close, x, y, recorded):
    n = len(known)
    core, tuning = known[:-25], known[-25:]
    check(n >= 125 and close[known[-1]] < stamp[test[0]] and
          (recorded["start"], recorded["fitEnds"], recorded["selectStarts"], recorded["selectEnds"]) ==
          (n, close[core[-1]], stamp[tuning[0]], close[tuning[-1]]), "Earlier outcome timing differs")
    models = recorded["fits"]
    check(tuple(m["id"] for m in models) == W["FIT_NAMES"], "Changed design matrices")
    grid = W["GRID"]
    p = W["probabilities"](x[core],y[core],x[tuning],np.tile(grid,(len(models),1)))
    losses = ((p-y[tuning,None])**2).mean(axis=0).reshape(len(models),4)
    best = grid[losses.argmin(axis=1)]
    near(losses,[m["losses"] for m in models],"Validation results differ")
    near(best,[m["penalty"] for m in models],"Selected penalty differs")
    prediction = W["probabilities"](x[known],y[known],x[test],best[:,None])
    values = np.array([m["forecasts"] for m in models]).T
    near(prediction,values,"Probability differs")
    check(np.array_equal(prediction>.5,values>.5),"Direction differs")
    near(prediction[:,4:19].mean(axis=1),recorded["equal"],"Average differs")
    near((prediction[:,4:19]>.5).sum(axis=1),recorded["votes"],"Ballots differ")
    near(y[known].mean(),recorded["prevalence"],"Training share differs")
    return np.column_stack((prediction, prediction[:,4:19].mean(axis=1), np.full(len(test),y[known].mean())))


def forecasts(k, frame, reference, saved):
    days, stamp, close, x, y, ties, extra = frame
    check(saved["fund"] == reference["fund"] == FUNDS[k] and len(saved["folds"]) == 6, "Wrong fund")
    results = [[],[]]
    for j, fold in enumerate(saved["folds"]):
        start = days.index(FIRST[j])
        stop = days.index(FIRST[j+1]) if j<5 else len(days)
        test = np.arange(start,stop)
        original = ~extra[test]
        check(fold["days"]==days[start:stop] and original.sum()==25, "Different test windows")
        for m,key in enumerate(("fixed","extended")):
            known = np.arange(start)
            if m == 0:
                known = known[~extra[:start]]
                check(len(known)==125+25*j, "Reference size")
            pred = fit(known,test,stamp,close,x,y,fold[key])
            results[m].append(pred)
            if m == 0:
                expected = reference["folds"][j]["fits"]
                near(pred[original,:34],np.array([r["forecasts"] for r in expected]).T,"Old predictions differ")
    def pack(seq):
        matrix = np.vstack(seq)
        data = dict(zip((*W["FIT_NAMES"],"equal","prevalence"),matrix.T,strict=True))
        data["coin"]=np.full(len(matrix),.5)
        return data
    start = days.index(FIRST[0])
    return y[start:],ties[start:],extra[start:],pack(results[0]),pack(results[1])


def weights(n):
    # Directly count how many times each date occurs. The TypeScript version
    # uses sums of complete blocks and the trailing partial block instead.
    seed=20261215
    count=np.zeros((50000,n),dtype=np.uint8)
    blocks=(n+9)//10
    offsets=np.empty((50000,blocks),dtype=np.uint16)
    for j in range(50000):
        for k in range(blocks):
            seed=(seed*1664525+1013904223)%(1<<32)
            offsets[j,k]=(seed*n)//(1<<32)
    draws=np.arange(50000)
    for j in range(n):
        count[draws,(offsets[:,j//10]+j%10)%n]+=1
    check((count.sum(axis=1)==n).all(),"Wrong resampled count")
    return count.astype(np.float64)/n


def scores(k, data, result):
    y,ties,new,fixed,current=data
    size=len(y)
    check(size==TEST[k] and result["fund"]==FUNDS[k], "Wrong test sample")
    ones=np.ones(size,dtype=bool)
    vote=np.array([current["only-"+key]>.5 for key in TERMS]).sum(axis=0)>=8
    def check_model(p, row, take):
        estimate = p[take]>.5
        check((row["hits"],row["rises"])==((estimate==y[take]).sum(),estimate.sum()), "Hits or directions differ")
        near(((p[take]-y[take])**2).mean(),row["brier"],"Brier score mismatch")
    for part, take in (("all",ones),("common",~new),("added",new)):
        row=result[part]
        check((row["days"],row["up"],row["ties"],row["majority"]) ==
              (take.sum(),y[take].sum(),ties[take].sum(),(vote[take]==y[take]).sum()),"Cohort differs")
        for label, estimates in (("fixed",fixed),("extended",current)):
            for name in W["RECIPES"]:
                check_model(estimates[name],row[label][name],take)

    pairs, recorded, checks=[], [], []
    def add(baseline,candidate,row):
        pairs.append((baseline-y)**2-(candidate-y)**2)
        recorded.append([row["gain"],row["lower"]])
    for name, row in zip(W["RECIPES"],result["models"],strict=True):
        check(row["name"]==name,"Recipe mismatch")
        for key,entry in zip(("fixed",*W["BASIS"]),row["checks"],strict=True):
            check(entry["control"]==key,"Unexpected control")
            add(fixed[name] if key=="fixed" else current[key], current[name], entry)
        checks.append((len(pairs),6,row["cleared"]))
    for key,row in zip(TERMS,result["families"],strict=True):
        only=current["only-"+key]
        omit=current["omit-"+key]
        check(key==row["family"] and row["changes"]==((omit>.5)!=(current["joint"]>.5)).sum(), "Omission differs")
        check_model(only,row,ones)
        add(omit,current["joint"],row["removal"])
        add(current["prevalence"],only,row["rate"])
        add(current["coin"],only,row["coin"])
        checks.append((len(pairs),3,row["cleared"]))
    deltas=np.stack(pairs,axis=1)
    check(deltas.shape==(size,57),"Missing bound")
    lower=np.partition(weights(size)@deltas,8,axis=0)[8]
    mean=deltas.mean(axis=0)
    near(np.stack([mean,lower],axis=1),recorded,"Bounds differ")
    for end,need,passed in checks:
        check(bool(((mean[end-need:end]>.01)&(lower[end-need:end]>0)).all()) is passed, "Invalid screen")


def verify_view(k, frame, data, view):
    names = get(F["ROOT"]/"inputs.json", F["INPUTS"])
    expected = {r["day"]:dict(missing=r["premarket"],social=r["social"]) for r in names["excluded"]}
    flags = [{"day":r["day"],"social":False,"missing":[]} for r in names["rows"]]
    flags.extend(dict(day=day,**item) for day,item in expected.items())
    check(view["flags"]==sorted(flags,key=lambda r:r["day"]) and tuple(view["channels"])==TERMS,
          "Availability screen missing source exclusions")
    fund=view["funds"][k]
    check(fund["fund"]==FUNDS[k] and len(fund["windows"])==6,"Incorrect fund display")
    days,issued,close,_,past,_,extra=frame
    for j, info in enumerate(fund["windows"]):
        start=days.index(FIRST[j])
        stop=days.index(FIRST[j+1]) if j<5 else len(days)
        check(info==dict(first=days[start],last=days[stop-1],earlier=125+j*25,training=start,
                         prevalence=float(past[:start].mean()),selectStarts=issued[start-25],through=close[start-1]),"Displayed window differs")
    y,ties,added,fixed,current=data
    matrix=np.stack([current["only-"+t] for t in TERMS],axis=1)
    check(len(fund["tests"])==len(y),"Reader skipped a date")
    for i,(row,day) in enumerate(zip(fund["tests"],days[days.index(FIRST[0]):],strict=True)):
        check((row["day"],row["fold"],row["extra"],row["tie"],row["up"],row["votes"]) ==
              (day,sum(day>=d for d in FIRST)-1,added[i],ties[i],y[i],(matrix[i]>.5).sum()),
              "Date, ballot or outcome incorrect")
        near(row["calls"],matrix[i],"Single-family probability is wrong")
        near([row["fixed"],row["joint"],row["equal"]],
             [fixed["joint"][i],current["joint"][i],current["equal"][i]],"Displayed forecast differs")


def verify():
    prices, rows=rebuild()
    reference, digest=read(W["ROOT"]/"predictions.json")
    check(digest==ORIGINAL,"Original replay changed")
    index, seal=read(ROOT/"forecasts.json")
    comparison, identifier=read(ROOT/"comparison.json")
    expected=[sha((WEB/"lib/consensus"/(n+".ts")).read_bytes()) for n in
              ("fund-calendar-fit","fund-calendar-data","fifteen-walk","learning","model")]
    check(index["code"]==expected and index["identity"]==prices==comparison["identity"] and
          comparison["forecasts"]==seal and len(index["records"])==len(comparison["results"])==5,
          "An implementation, price or run record differs")
    for k,fund in enumerate(FUNDS):
        batch, signed=read(ROOT/("predictions-"+fund+".json"))
        check(batch["identity"]==prices and batch["code"]==expected and signed==index["records"][k],"Changed record")
        data=forecasts(k,rows[k],reference["panel"][k],batch["prediction"])
        scores(k,data,comparison["results"][k])
        verify_view(k,rows[k],data,comparison["reader"])
        print(fund,len(data[0]),"tests,",int(data[2].sum()),"additional,",len(data[0])*68,"probabilities",flush=True)
    print("Verified 285 bounds, 60 forecast blocks and",sum(TEST)*68,"probabilities",seal,identifier)


if __name__=="__main__":
    verify()
