"""Offline, independent reconstruction from retained provider evidence with NumPy."""
import json
import math
from pathlib import Path
import runpy
import re
import sys
import numpy as np

F = runpy.run_path(str(Path(__file__).with_name("verify-fifteen.py")))
DATA, WEB, FUNDS, FEATURES, check, sha, get = (F[k] for k in (
    "DATA", "WEB", "FUNDS", "KEYS", "check", "sha", "get"))
ROOT = DATA/"private-research/fifteen-walk-v1"
POLICY = "1f622e234104fca57a496b057f62c813c34eaa792a43e6f6b94b166b6a55f5ca"
FIT_NAMES = ("joint", "twelve", "macro", "noCftc",
             *("only-"+k for k in FEATURES), *("omit-"+k for k in FEATURES))
BASIS = ("twelve", "macro", "only-technicals", "prevalence", "coin")
RECIPES = ("joint", "equal")
GRID = np.array([.01, .1, 1., 10.])
STARTS = tuple(range(125, 275, 25))


def near(left, right, description):
    a, b = np.asarray(left, dtype=float), np.asarray(right, dtype=float)
    check(a.shape == b.shape and np.isfinite(a).all() and np.isfinite(b).all() and
          np.allclose(a, b, atol=1e-10, rtol=1e-10), description)


def inputs():
    check(sha((WEB/"docs/FIFTEEN_WALK_FORWARD.md").read_bytes()) == POLICY, "Study changed")
    panel = get(F["ROOT"]/"inputs.json", F["INPUTS"])
    amended = get(F["ROOT"]/"interest.json", F["INTEREST"])
    days, rows = F["rebuild"](panel, amended)
    prices = DATA/"private-technical-momentum"
    source = get(prices/"prelaunch-technical-momentum-volatility-v1.json", F["BASE"]["CONTROL"])
    check(len(rows) == 275 and source["before"] == F["support"]["CUTOFF"], "Unexpected dates")
    wanted, frames = [], []
    dates = [str(days[r[0]]) for r in rows]
    issued = [F["C"]["clock"](days[r[0]], 8, 0, F["ny"]) for r in rows]
    for j, fund in enumerate(FUNDS):
        bars = F["BASE"]["domestic"](prices, source["cohorts"][j], fund, days)
        wanted.append(dict(fund=fund, sha=F["js_hash"](bars)))
        x, y, close, ties = [], [], [], []
        for t, (i, common, positions, early, ratings, social) in enumerate(rows):
            prior, today = bars[i-1:i+1]
            check(prior["closeAt"] < issued[t] < today["openAt"] < today["closeAt"] < source["before"]
                  and (not close or close[-1] < issued[t]), "Label overlaps forecast")
            close.append(today["closeAt"])
            values = dict(common, technicals=math.log(prior["close"]/prior["open"]),
                          institutions=positions[j][0], options=positions[j][1],
                          premarket=early[j], analysts=ratings, social=social[j])
            x.append([values[k] for k in FEATURES])
            y.append(int(today["close"] > today["open"]))
            if today["close"] == today["open"] and t >= 125:
                ties.append(dates[t])
        frames.append((np.array(x, dtype=float), np.array(y), close, ties))
    identity = dict(method="prelaunch-fifteen-walk-v1", definition=POLICY,
                    panel="d444f2e9ac194a7f36007ff220ebff1cacf554b199b57dbaf997fe45182725f9",
                    interest="b793b81cd476d9c8b8bc30cfae30915ab335e4b9e15b9dbf3fe5f278c579ec51",
                    calendar="544a6aded7053509d1a38c2fc2cfbb5fa26e1b586bf72bc348dd4d7067745850",
                    series=wanted, joined="e91bef2d7ef4947c78498f3a2c15adaf5e2c6909a0a2a317d8ed5ddcfcd57495")
    return dates, issued, frames, identity


def probabilities(x, y, test, penalties):
    """One masked matrix per origin, independent of the publisher's scalar estimator."""
    width = len(FEATURES)
    cols = np.arange(width)
    masks = np.column_stack([np.ones(width), cols < 12, cols < 3, (cols != 5) & (cols != 6),
                             np.eye(width), 1-np.eye(width)])
    active = np.repeat(masks, penalties.shape[1], axis=1)
    penalty = penalties.reshape(-1)
    scale = np.std(x, axis=0)
    check(np.all(scale > 0) and np.unique(y).size == 2 and x.shape == (len(y), 15),
          "Constant training feature")
    mean = np.mean(x, axis=0)
    z = (x-mean)/scale
    w, b = np.zeros_like(active), np.zeros(active.shape[1])
    def logistic(a):
        return 1/(1+np.exp(-np.clip(a, -30., 30.)))
    for _ in range(600):
        diff = logistic(z @ w + b) - y[:, None]
        w -= .08 * (z.T @ diff + w * penalty) * active / len(y)
        b -= .08 * diff.mean(axis=0)
    return logistic(((test-mean)/scale) @ w + b)


def refit(days, issued, frame, fund, recorded):
    x, y, close, ties = frame
    check(recorded["fund"] == fund and recorded["days"] == days[125:] and recorded["up"] == y[125:].tolist()
          and recorded["ties"] == ties and len(recorded["folds"]) == 6, "Wrong outcome panel")
    blocks, frequencies = [], []
    for k, start in enumerate(STARTS):
        f = recorded["folds"][k]
        cut = start-25
        check((f["start"], f["fitEnds"], f["selectStarts"], f["selectEnds"], f["first"], f["last"]) ==
              (start, close[cut-1], issued[cut], close[start-1], issued[start], issued[start+24]), "Fold clock mismatch")
        check(tuple(r["id"] for r in f["fits"]) == FIT_NAMES, "Missing projection")
        valid = probabilities(x[:cut], y[:cut], x[cut:start], np.tile(GRID, (len(FIT_NAMES), 1)))
        losses = ((valid-y[cut:start,None])**2).mean(axis=0).reshape(len(FIT_NAMES), 4)
        best = GRID[losses.argmin(axis=1)]
        near(losses, [m["losses"] for m in f["fits"]], "Selection losses differ")
        near(best, [m["penalty"] for m in f["fits"]], "Chosen penalty differs")
        pred = probabilities(x[:start], y[:start], x[start:start+25], best[:,None])
        saved = np.array([m["forecasts"] for m in f["fits"]]).T
        near(pred, saved, "Predictions differ")
        check(np.array_equal(pred>.5, saved>.5), "Estimated direction differs")
        near(pred[:,4:19].mean(axis=1), f["equal"], "Mean probability differs")
        near((pred[:,4:19]>.5).sum(axis=1), f["votes"], "Direction counts differ")
        near(y[:start].mean(), f["prevalence"], "Expanding prevalence differs")
        frequencies.extend([y[:start].mean()]*25)
        blocks.append(pred)
    data = np.vstack(blocks)
    p = dict(zip(FIT_NAMES, data.T, strict=True))
    p.update(coin=np.full(150, .5), prevalence=np.asarray(frequencies), equal=data[:,4:19].mean(axis=1))
    return dict(probabilities=p, outcome=y[125:], votes=(data[:,4:19]>.5).sum(axis=1), ties=len(ties))


def starts():
    stream = []
    state = 20261215
    for _ in range(50_000 * 15):
        state = (1664525 * state + 1013904223) % (2**32)
        stream.append(state * 150 // (2**32))
    return np.asarray(stream, dtype=np.uint8).reshape(50_000, 15)


def compare(indexes, windows, row, days):
    # Keep dates along axis 1 through every paired loss calculation.
    y = np.stack([w["outcome"] for w in windows])
    votes = np.stack([w["votes"] for w in windows])
    probabilities_by_name = {key:np.stack([w["probabilities"][key] for w in windows])
                             for key in windows[0]["probabilities"]}
    losses = {key:(p-y)**2 for key, p in probabilities_by_name.items()}
    check((row["n"],row["up"],row["ties"]) == (y.size,y.sum(),sum(w["ties"] for w in windows)), "Counts differ")

    def scores(obj, key, section=slice(None)):
        p, target = probabilities_by_name[key][:,section], y[:,section]
        near(obj["brier"], ((p-target)**2).mean(), "Mean squared error differs")
        check(obj["hits"] == ((p>.5)==target).sum() and obj["up"] == (p>.5).sum(), "Direction counts differ")

    def paired(obj, ref, key, multiplicity):
        paired_dates = (losses[ref]-losses[key]).mean(axis=0)
        means = sum(np.roll(paired_dates,-j) for j in range(10))/10
        samples = means[indexes].mean(axis=1)
        rank = 2500 // multiplicity
        lower = np.partition(samples, rank)[rank]
        near(obj["gain"], paired_dates.mean(), "Paired improvement differs")
        near(obj["lower"], lower, "Block lower bound differs")
        return bool(paired_dates.mean() > .01 and lower > 0)

    def omission(obj, ref):
        check(obj["changed"] == ((probabilities_by_name["joint"]>.5) !=
                                 (probabilities_by_name[ref]>.5)).sum(), "Omitted votes differ")
        return paired(obj, ref, "joint", 276)

    for recipe, key in zip(row["measures"], RECIPES, strict=True):
        check(recipe["id"] == key, "Recipe differs")
        scores(recipe,key)
        gains = []
        for control, name in zip(recipe["controls"], BASIS, strict=True):
            check(control["id"] == name, "Control differs")
            scores(control,name)
            gains.append(paired(control,name,key,60))
        check(recipe["pass"] is all(gains), "Recipe decision changed")
        p = probabilities_by_name[key]
        for idx, report in zip(range(5), recipe["bins"], strict=True):
            mask = np.minimum(4, np.floor(p*5)) == idx
            check(report["n"] == mask.sum(), "Calibration count differs")
            if mask.any():
                near(report["estimated"], p[mask].mean(), "Forecast calibration differs")
                near(report["observed"], y[mask].mean(), "Outcome calibration differs")
            else:
                check(report["estimated"] is report["observed"] is None, "Empty calibration bucket")
    for member, key in zip(row["families"], FEATURES, strict=True):
        check(member["id"] == key, "Family differs")
        scores(member,"only-"+key)
        gains = [paired(member["frequency"],"prevalence","only-"+key,276),
                 paired(member["coin"],"coin","only-"+key,276),
                 omission(member["omission"],"omit-"+key)]
        check(member["pass"] is all(gains), "Family decision changed")
    omission(row["noCftc"],"noCftc")
    majority = row["majority"]
    check(majority["hits"] == ((votes >= 8) == y).sum() and majority["up"] == (votes >= 8).sum()
          and majority["disagreed"] == ((votes >= 8) != (probabilities_by_name["joint"]>.5)).sum()
          and majority["counts"] == np.bincount(votes.ravel(),minlength=16).tolist(), "Majority differs")
    for fold, t in zip(row["folds"], STARTS, strict=True):
        check((fold["start"],fold["first"],fold["last"],fold["count"]) ==
              (t,days[t],days[t+24],25*len(windows)), "Fold dates differ")
        for measure, key in zip(fold["measures"], (*RECIPES, "macro", "prevalence"), strict=True):
            check(measure["id"] == key, "Unexpected fold measure")
            scores(measure, key, slice(t-125, t-100))


def verify():
    days, issued, frames, identity = inputs()
    packet = get(ROOT/"predictions.json")
    report = get(ROOT/"comparison.json")
    check(packet["identity"] == report["identity"] == identity, "Price or panel identity changed")
    hashes = [sha((WEB/"lib/consensus"/(name+".ts")).read_bytes()) for name in
              ("fifteen-walk", "fifteen-walk-data", "learning", "model")]
    check(hashes == packet["code"], "Estimator identity changed")
    # Strip spaces outside strings only, preserving JS number spellings.
    raw = F["private"](ROOT/"predictions.json")
    compact = re.sub(rb'"(?:[^"\\]|\\.)*"|\s+',lambda m:m[0] if m[0].startswith(b'"') else b'',raw)
    check(json.loads(compact) == packet and sha(compact) == report["forecasts"], "Unbound predictions")
    summary = report["summary"]
    check((summary["first"],summary["last"],summary["dates"],summary["folds"]) == (days[125],days[-1],150,6),
          "Unmatched score calendar")
    windows = []
    for fund, frame, recorded in zip(FUNDS, frames, packet["panel"], strict=True):
        windows.append(refit(days,issued,frame,fund,recorded))
        print(f"{fund} verified 150 out-of-window forecasts for each of 34 models.", flush=True)
    offsets = starts()
    for fund, group, row in zip((*FUNDS,"ALL"), [[f] for f in windows] + [windows], summary["rows"], strict=True):
        check(fund == row["fund"], "Wrong panel name")
        compare(offsets, group, row, days)
    print("Reconstructed 1,375 outcomes, 5,100 fits, 25,500 probabilities, 336 paired bounds and 75 fund-family tests.")
    print("Verified private file hashes", sha(F["private"](ROOT/"comparison.json")),sha(raw))


if __name__=="__main__":
    if len(sys.argv)!=1:
        raise SystemExit("Offline verification accepts no arguments")
    verify()
