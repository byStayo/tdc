"""Private reconstruction of all dates, features, exclusions and forecasts. No network."""
import csv
import datetime as dt
import gzip
import json
import math
from pathlib import Path
import runpy
from statistics import fmean
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
C = runpy.run_path(str(HERE / "verify-confluence.py"))
WEB, DATA, MODEL, BASE, FUNDS, check, sha, support, private, close, get = (
    C[k] for k in ("WEB", "DATA", "MODEL", "SOURCE", "funds", "check", "sha", "support", "private", "close", "get"))
stamp, instant, ny, js_hash = (support[k] for k in ("stamp", "instant", "NY", "js_hash"))
ROOT = DATA / "private-research/fifteen-v1"
DATE = dt.date.fromisoformat
DAY = dt.timedelta(days=1)
MINUTE = dt.timedelta(minutes=1)
OFFSETS = ("UTC-09:00", "UTC+09:30", "UTC-08:00", "UTC+10:30")
NUMBERS = (10860, 9519, 6213, 3116, 11418)
KEYS = (*C["KEYS"], "premarket", "analysts", "social")
NAMES = ("twelve", "macro", "technicals", "prevalence", "coin")
DEFINITION = "525950c9be9dc14408ff5aca3596964062933c7ec7f06e7c8e46cd607cc35a8e"
EXTENSION = "451165151e9a56bf8e582415d18ffaad0a0708e484fbb5d3cbaa856a4640005b"
MONTHS = ["2024-12", *(f"2025-{n:02}" for n in range(1, 11)), *(f"2026-{n:02}" for n in range(1, 5))]
EARLIER = [f"2024-{n:02}" for n in range(1, 13)]


def metadata(fund, key, earlier, pin):
    filename = fund + "-" + ("earlier-" if earlier else "") + key.replace(":", "") + ".json"
    original = get(ROOT / "sources" / filename)
    check(js_hash(original) == pin and sha(original["text"].encode()) == original["sha256"], "Different original")
    h = original["headers"]
    check(h["x-feed"] == "consolidated" and h.get("x-bars-paid-remaining", "0") == "0" and
          not any(k in h for k in ("link", "x-next-cursor", "x-limit-clamped")), "Unexpected account, feed or cursor")
    url = urlsplit(original["path"])
    q = {k: v[0] for k, v in parse_qs(url.query, strict_parsing=True).items() if len(v) == 1}
    check(q["hours"] == "extended", "Regular hours in premarket")
    if key in OFFSETS:
        check(q["tz"] == key and q["adjust"] == "raw" and h["x-session"] == key + " 00:00" and
              h["x-hours"] == "extended" and url.path.endswith("/stocks/us/" + fund + "/1d"),
              "Historical daily boundary request differs")
        size = len(original["text"].splitlines())
        check(size == int(h["x-row-count"]), "Daily record count mismatch")
        if earlier:
            check(url.netloc == "getmarkethistory.com" and q["limit"] == "400" and 250 <= size <= 400 and
                  q["start"] == "2024-01-01" and q["end"] == "2024-12-31" and
                  int(h["x-bars-charged"]) == math.ceil(size/100)*100 and int(h["x-bars-remaining"]) >= 100000,
                  "Free historical range unverified")
        else:
            check(not url.netloc and q["start"] == "2024-12-15" and q["end"] == "2026-05-01" and
                  330 <= size <= 1000 and h.get("x-bars-charged", "0") == "0", "Preview scope changed")
    else:
        check(not url.netloc and url.path == "stocks/us/" + fund + "/gaps" and q["timeframe"] == "1m" and
              h.get("x-bars-charged", "0") == "0", "Different minute request")
    return original


def prices_by_time(doc, fund, offset):
    opening = offset.startswith("UTC-")
    table = {}
    for line in doc["text"].splitlines():
        b = json.loads(line)
        utc = stamp(b["timestamp"])
        check(b["symbol"] == fund and b["symbol_id"] == NUMBERS[FUNDS.index(fund)] and
              b["gap_fill_method"] == 0 and b["is_gap"] is False and b["trade_count"] > 0, "Ambiguous price edge")
        # Closing records start one whole day before the 09:30 boundary.
        key = utc if opening else utc + DAY
        check(key.strftime("%H:%M:%S") == {"UTC-09:00":"09:00:00", "UTC-08:00":"08:00:00",
              "UTC+09:30":"14:30:00", "UTC+10:30":"13:30:00"}[offset], "Wrong zone")
        check(key not in table, "Duplicate boundary")
        table[key] = b["open" if opening else "close"]
    return table


def minute_map(doc, fund):
    d = json.loads(doc["text"])
    check(d["reliable"] and d["witness"] == "iex" and d["ticker"] == fund and
          d["hours"] == "extended" and d["timeframe"] == "1m" and d["feed"] == "consolidated",
          "Incomplete minute witness")
    start, end = stamp(d["start"]), stamp(d["end"]) + MINUTE
    check(end-start == d["bars"]*MINUTE, "Invalid span")
    absent = set()
    suspect = set()
    sums = {k:0 for k in ("this_ticker", "market_wide", "venue_break", "traded")}
    for gap in d["ranges"]:
        a, b = stamp(gap["start"]), stamp(gap["end"])
        check(start <= a < b <= end and b-a == gap["bars"]*MINUTE, "Bad coverage interval")
        stamps = {a+i*MINUTE for i in range(gap["bars"])}
        check(not stamps & absent, "Overlapping minute gaps")
        absent.update(stamps)
        if gap["traded"] or gap.get("reason") == "missing_data":
            suspect.update(stamps)
        sums[gap["kind"]] += gap["bars"]
        sums["traded"] += gap["traded"]
    pause = 0
    for i in range((end.date()-start.date()).days+1):
        date = start.date()+i*DAY
        if date.weekday() == 4:
            friday = dt.datetime.combine(date, dt.time(20,0), ny)
            sunday = friday+2*DAY
            if friday < end:
                pause += int((sunday.timestamp()-friday.timestamp())/60)
    check(all(d["missing"][key] == count for key, count in sums.items()) and
          d["bars"] == d["present"] + len(absent) + pause, "Mismatch in official minute totals")
    return start, end, absent, suspect


def premarket(fund, pins, observations):
    recorder = iter(pins["stamps"])
    check(pins["fund"] == fund and len(pins["stamps"]) == 35, "Missing or mismatched premarket receipt")
    result, common = {}, []
    initial = {}
    for early, months in [(False, MONTHS), (True, EARLIER)]:
        edges = {}
        for k in OFFSETS:
            doc = metadata(fund,k,early,next(recorder))
            current = prices_by_time(doc,fund,k)
            edges[k] = current
            if not early:
                initial[k] = current
            else:
                shift = DAY if k.startswith("UTC+") else dt.timedelta(0)
                def overlap(m):
                    return {a:v for a,v in m.items() if DATE("2024-12-16") <= (a-shift).date() <= DATE("2024-12-30")}
                left, right = overlap(initial[k]), overlap(current)
                check(left == right and len(left) >= 8, "Overlap does not agree")
                common.append(len(left))
        for month in months:
            window = minute_map(metadata(fund, month, early, next(recorder)),fund)
            a,b,missing,lost = window
            for obs in observations:
                if not str(obs).startswith(month) or (obs < DATE("2024-12-17")) != early:
                    continue
                first = dt.datetime.combine(obs,dt.time(4,0),ny).astimezone(dt.timezone.utc)
                bell = first + 330*MINUTE
                check(a <= first < bell <= b and obs not in result, "Observation outside coverage map")
                times = {first+i*MINUTE for i in range(330)}
                active = sorted(times-missing)
                if lost & times or len(active)<2:
                    result[obs] = None
                    continue
                opening = edges["UTC-09:00" if first.hour==9 else "UTC-08:00"][first]
                last = edges["UTC+09:30" if bell.hour==14 else "UTC+10:30"][bell]
                result[obs] = (len(active),instant(active[0]),instant(active[-1]),math.log(last/opening))
    check(set(result) == set(observations), "Not all candidate dates checked")
    return result, common


def audience(m):
    check(m["revision"] == "f1485ca2d83e6f770ed6d28522dde60f8071bebe" and
          m["attentionHash"] == "22a8977006c800b2ff8a5984a33e8aedf1385336a25db2417cb6a79856489777",
          "Wrong aggregate revision")
    path = DATA / "private-x-attention/v1/daily_ticker_stats.csv.gz"
    private(path, "35a97748c4d89ed43c4ac1bcecc3f8cab4afbfced8060e1b6fad862316c70af5", limit=50_000_000)
    counts = {}
    with gzip.open(path, "rt", newline="") as src:
        reader = csv.DictReader(src)
        check(reader.fieldnames[:4] == ["date", "ticker", "tweets", "unique_authors"], "Unrecognized X aggregate")
        for r in reader:
            ticker = r["ticker"]
            if ticker in FUNDS:
                n, a = int(r["tweets"]), int(r["unique_authors"])
                bucket = counts.setdefault(r["date"], {})
                check(ticker not in bucket and 0 <= a <= n, "Duplicate fund or bad count")
                bucket[ticker] = [n, a]
    check(js_hash(counts) == m["attentionHash"], "Fund aggregates changed")
    result = {}
    for day, row in counts.items():
        x = [row.get(fund, (0, 0))[1] for fund in FUNDS]
        if min(x) >= 10:
            result[day] = [math.log(v/sum(x)) for v in x]
    return result


def recommendations(m):
    check(m["versions"] == ["9c152145f817e007504c67c63ed08078b578f2349faa303f1406c2ac8f636f01",
                           "1c5a22e3f473033e0c479c1e05b7cd8da32a1ab7813ce9beb405e33f0b4b77d7"],
          "Changed analyst records")
    archive = []
    for pin in m["versions"]:
        raw = get(DATA / "private-quantisnow-vintages/v1" / (pin+".json"))["text"]
        check(sha(raw.encode()) == pin, "Changed analyst original")
        closed = {}
        for entry in json.loads(raw)["months"]:
            period = entry["month"]
            if "2023-11" <= period <= "2026-03":
                check(period not in closed and not entry["monthToDate"], "Open or duplicated analyst period")
                closed[period] = entry["values"]
        archive.append(closed)
    check(archive[0] == archive[1] and len(archive[0]) == 29, "Different rating history")
    result = {}
    for month, actions in archive[0].items():
        up, down = actions["upgrades"], actions["downgrades"]
        check(min(up, down) >= 0 and up+down > 0, "No actions")
        result[month] = (up-down)/(up+down)
    return result


def option_changes(extra, digest):
    amendment = "2ccc08a52c3f37ec4c3712f83ddbd02f6b252b95b615b054768c8ccfd8cd1f78"
    check(extra["amendment"] == amendment == sha((WEB/"docs/FIFTEEN_INTEREST.md").read_bytes()) and
          extra["method"] == "historical-fifteen-options-interest-v1" and extra["cftc"] == digest and
          extra["initial"] == "d444f2e9ac194a7f36007ff220ebff1cacf554b199b57dbaf997fe45182725f9",
          "Options protocol differs")
    source = get("private-cftc-options/cftc-tff-options-history-v1.json")["source"]
    check(sha(source.encode()) == digest, "CFTC tape changed")
    grouped = {}
    for r in json.loads(source):
        key = r["cftc_contract_market_code"], DATE(r["report_date_as_yyyy_mm_dd"][:10])
        event = grouped.setdefault(key, {})
        mode = r["futonly_or_combined"]
        check(mode not in event, "Duplicate futures row")
        event[mode] = int(r["open_interest_all"]), r["contract_units"], r["market_and_exchange_names"]
    interest = {}
    for key, values in grouped.items():
        f, c = values["FutOnly"], values["Combined"]
        check(0 < f[0] <= c[0] and f[1:] == c[1:], "Options basis mismatch")
        interest[key] = c[0]-f[0], f[0], f[1:]
    result = {}
    for i, row in enumerate(extra["rows"]):
        report = DATE(row["reportDate"])
        changes = []
        for code, observed in zip(C["CODES"], row["values"], strict=True):
            now, base, current = interest[code,report]
            then, _, old = interest[code,report-7*DAY]
            check(old == current, "Contract changed")
            changes.append((now-then)/base)
            close(observed,changes[-1],"Options activity")
        check(row["day"] not in result, "Repeated date for the options values")
        result[row["day"]] = (report,changes)
    check(len(result) == 275 and all(len(set(c)) == 45 for c in
        zip(*(v[1] for v in list(result.values())[:165]))), "Wrong options coverage")
    return result


def rebuild(panel, extra):
    prior = get(C["WORK"] / "inputs.json", C["INPUTS"])
    m = panel["manifest"]
    check(m["definitions"] == DEFINITION == sha((WEB/"docs/FIFTEEN_STUDY.md").read_bytes()) and
          m["extension"] == EXTENSION == sha((WEB/"docs/FIFTEEN_EXTENSION.md").read_bytes()) and
          m["initialPanel"] == "58373b9cb47732ff53dcc765495c25250e6465fbf80a562b9fb252105d876f02" and
          m["definition12"] == js_hash(prior["manifest"]), "Study definitions differ")
    days = support["trading_days"]("2022-01-03", "2026-11-02")
    pins = prior["manifest"]["sources"]
    activity = option_changes(extra, pins["cftc"])
    directory = DATA / "private-market-history" / BASE["METHOD"]
    history = get(directory / "comparison.json", pins["international"])
    international = BASE["international"](directory, history["originals"], days)["VXUS"]
    rows = C["prepared_rows"](days, prior["rows"], pins, international)
    candidates = [(j, r) for j, r in enumerate(rows) if DATE("2024-01-04") <= days[r[0]] <= DATE("2026-05-01")]
    check(len(candidates) == 398 and candidates[-1][0] < 416 and
          js_hash([str(days[r[0]]) for j, r in candidates]) ==
          "f5709e056567f6c98437979cee93ae790c1a4cd57376be6191bc616873990882", "Candidate dates changed")
    previous = [days[r[0]-1] for j, r in candidates]
    markets = []
    for fund, record, overlaps in zip(FUNDS, m["sources"], m["edgeMatches"], strict=True):
        series, matched = premarket(fund, record, previous)
        check(matched == overlaps, "Different edge check")
        markets.append(series)
    print("Recreated 398 candidate dates and checked 175 premarket receipts.", flush=True)
    recommendations_by_month = recommendations(m)
    counts = audience(m)
    excluded, complete = [], []
    periods = [0]*5
    last_month = support["previous_period"]
    for j, (i, common, positions) in candidates:
        day, yesterday = str(days[i]), days[i-1]
        social = counts.get(str(yesterday))
        missing = [f for f, series in zip(FUNDS, markets) if not series[yesterday]]
        if missing or not social:
            excluded.append({"day":day, "premarket":missing, "social":not social})
            continue
        month = last_month(last_month(day[:7]))
        ratings = recommendations_by_month[month]
        saved = panel["rows"][len(complete)]
        check((saved["day"],saved["previous"],saved["at"],saved["index"],saved["analysts"]["month"]) ==
              (day,str(yesterday),C["clock"](days[i],8,0,ny),j,month), "Historical timing mismatch")
        close(ratings, saved["analysts"]["value"], "Analysts")
        pre = []
        for k, (raw, stored, exposure) in enumerate(zip(markets,saved["premarket"],saved["social"],strict=True)):
            active, first, last, change = raw[yesterday]
            check((active,first,last) == (stored["active"],stored["first"],stored["last"]), "Premarket time differs")
            close(change, stored["value"], "Premarket")
            close(social[k], exposure, "X attention")
            pre.append(change)
        periods[sum(str(yesterday) >= bound for bound in ("2024-06-03","2025-05-06","2025-11","2026-03"))] += 1
        report, changed = activity[day]
        original = prior["rows"][j]["positions"]
        check(positions[3][1] == 0 and all(record["reportDate"] == str(report) for record in original),
              "Original options or date mismatch")
        revised = [(position[0], x) for position, x in zip(positions,changed,strict=True)]
        complete.append((i, common, revised, pre, ratings, social))
    n = len(complete)
    check(120 <= n == len(panel["rows"]) == m["eligible"] and periods == m["periods"] and
          excluded == panel["excluded"] and js_hash(excluded) == m["excluded"] and
          js_hash([str(days[row[0]]) for row in complete]) == m["dates"] and
          len({r["analysts"]["month"] for r in panel["rows"]}) == m["analystMonths"],
          "Exclusions or dates differ")
    print(f"Matched {n} complete dates and {len(excluded)} exclusions across all 15 predictors.", flush=True)
    return days, complete


def lower(series):
    n = len(series)
    check(n >= 24, "Insufficient test dates")
    seed, draws = 20261213, []
    twice = series + series
    for _ in range(10_000):
        sample = []
        while len(sample) < n:
            seed = (1664525*seed+1013904223) % 2**32
            start = (n*seed)//2**32
            sample.extend(twice[start:start+10])
        draws.append(sum(sample[:n])/n)
    return sorted(draws)[16]


def paired(summary, differences):
    passed = True
    for name, control in zip(NAMES, summary["controls"], strict=True):
        check(name == control["control"], "Incorrect reference")
        bound, gain = lower(differences[name]), fmean(differences[name])
        close(gain, control["gain"], "Gain over "+name)
        close(bound, control["lower"], "Simultaneous lower bound")
        close(summary["brier"]+gain, control["brier"], "Benchmark Brier")
        passed &= bound > 0 and gain > .01
    check(passed == summary["pass"], "Incorrect result")


def compare(fund, pairs, fit, report):
    cut, start = len(pairs)*3//5, len(pairs)*4//5
    truth = [y for _, y in pairs[start:]]
    check(fit["fund"] == report["fund"] == fund and report["testUp"] == sum(truth) and
          len(fit["fits"]) == 20 and len(report["calibration"]) == 5, "Incorrect fund, fit or label counts")
    for features in zip(*(x for x, y in pairs[:cut])):
        check(len(set(features)) > 1 and all(map(math.isfinite, features)), "Nonvarying training feature")

    def predict(name, selected):
        idx = [KEYS.index(k) for k in selected]
        rows = [([x[i] for i in idx], y) for x, y in pairs]
        choices = []
        for ridge in C["PENALTIES"]:
            model = MODEL["fit"](rows[:cut], ridge)
            choices.append((fmean(MODEL["losses"](model, rows[cut:start])), ridge, model))
        _, penalty, model = min(choices)
        forecast = [MODEL["probability"](model, x) for x, _ in rows[start:]]
        check(penalty == fit["fits"][name]["penalty"], "Mismatched penalty for "+name)
        loss = fmean((p-y)**2 for p, y in zip(forecast, truth, strict=True))
        close(loss, fit["fits"][name]["brier"], "Fit error for "+name)
        return forecast, loss

    def hits(forecast):
        return sum((p > .5) == y for p, y in zip(forecast, truth, strict=True))

    full, score = predict("combined", KEYS)
    close(score, report["brier"], "Full Brier")
    check(hits(full) == report["hits"], "Full model hits differ")
    for actual, saved in zip(full, fit["probabilities"], strict=True):
        close(actual, saved, "Different full prediction")
    for bin_id, bucket in enumerate(report["calibration"]):
        use = [i for i, p in enumerate(full) if min(int(p*5), 4) == bin_id]
        check(len(use) == bucket["count"], "Bin count differs")
        for vals, key in [(full,"predicted"),(truth,"actual")]:
            if use:
                close(fmean(vals[i] for i in use), bucket[key], "Calibration differs")
            else:
                check(bucket[key] is None, "Empty bin must remain empty")
    controls = [predict("twelve", KEYS[:12])[0], predict("macro", KEYS[:3])[0],
                predict("technicals", ("technicals",))[0], [fmean(y for _, y in pairs[:cut])]*len(truth), [.5]*len(truth)]
    spread = {}
    for name, values, row in zip(NAMES, controls, report["controls"], strict=True):
        check(hits(values) == row["hits"], "Benchmark hits differ")
        for p, saved in zip(values,fit["predictions"][name],strict=True):
            close(p, saved, "Incorrect benchmark forecast")
        spread[name] = [(p-y)**2-(q-y)**2 for p, q, y in zip(values, full, truth, strict=True)]
    paired(report, spread)
    for name, row in zip((*KEYS, "bothCftc"), report["omissions"], strict=True):
        omitted = {"institutions", "options"} if name == "bothCftc" else {name}
        forecast, error = predict("without-"+name, [k for k in KEYS if k not in omitted])
        flips = sum((p>.5) != (q>.5) for p, q in zip(forecast, full, strict=True))
        check(row["name"] == name and row["changes"] == flips, "Incorrect side comparison")
        close(error-score, row["gain"], "Omission gain differs for "+name)
    return spread


INPUTS = "84c063345067e580f7ce0e493c41f009dda3cb3ae6a1373326d0e32970e557b1"
INTEREST = "557cd1dfcd2d8ff2ae95a75c6e142f31304c19542859097f4875942c5a1aa056"
PREDICTIONS = "85b10aab7b5a8df1fccee73fc194c2bc4890b890fe6b2c2d608b303cfc4eb0a7"
COMPARISON = "a3bd6163c05c383e24b22a37c5041fd52951b88f576eda282fe402d880885640"


def verify():
    panel = get(ROOT/"inputs.json", INPUTS)
    summary = get(ROOT/"comparison.json", COMPARISON)
    fits = get(ROOT/"predictions.json", PREDICTIONS)
    check(summary["manifest"] == panel["manifest"], "Input signature differs")
    extra = get(ROOT/"interest.json", INTEREST)
    check(summary["method"] == extra["method"] and
          summary["interest"] == "b793b81cd476d9c8b8bc30cfae30915ab335e4b9e15b9dbf3fe5f278c579ec51", "Different options method")
    days, rows = rebuild(panel, extra)
    drops = panel["excluded"]
    check(summary["exclusions"] == {"premarket":sum(bool(x["premarket"]) for x in drops),
          "social":sum(x["social"] for x in drops),
          "both":sum(x["social"] and bool(x["premarket"]) for x in drops),
          "funds":[sum(t in x["premarket"] for x in drops) for t in FUNDS]}, "Exclusion counts differ")
    n = len(rows)
    cut, start = n*3//5, n*4//5
    prices = DATA / "private-technical-momentum"
    ref = get(prices / "prelaunch-technical-momentum-volatility-v1.json", BASE["CONTROL"])
    check(ref["before"] == support["CUTOFF"], "Different public launch boundary")
    spreads = []
    results = summary["results"]
    for j, (fund, fit, report, pin) in enumerate(zip(FUNDS, fits, results, summary["prices"], strict=True)):
        bars = BASE["domestic"](prices, ref["cohorts"][j], fund, days)
        check(pin == {"fund":fund,"hash":js_hash(bars)}, "Different domestic prices")
        paired_rows, ties = [], 0
        for i, common, positions, prem, rating, attention in rows:
            prior, today = bars[i-1:i+1]
            check(today["closeAt"] < ref["before"], "Postlaunch data in held test")
            values = {**common, "technicals":math.log(prior["close"]/prior["open"]),
                      "institutions":positions[j][0], "options":positions[j][1], "premarket":prem[j],
                      "analysts":rating, "social":attention[j]}
            ties += int(today["close"] == today["open"])
            paired_rows.append(([values[k] for k in KEYS], int(today["close"] > today["open"])))
        check(report["ties"] == ties and report["split"] == {
              "train":cut, "validation":start-cut, "test":n-start, "trainEnds":bars[rows[cut-1][0]]["closeAt"],
              "testStarts":C["clock"](days[rows[start][0]],8,0,ny), "testEnds":bars[rows[-1][0]]["closeAt"]},
              "Ties or test dates differ")
        spreads.append(compare(fund, paired_rows, fit, report))
        print(f"{fund} verified {n} outcomes, 20 model fits and {n-start} held predictions.",flush=True)
    pooled = summary["aggregate"]
    paired(pooled, {name: list(map(fmean,zip(*(s[name] for s in spreads),strict=True))) for name in NAMES})
    close(fmean(r["brier"] for r in results),pooled["brier"],"Overall Brier")
    check(sum(r["hits"] for r in results) == pooled["hits"] and len(pooled["omissions"]) == 16, "Pooled counts differ")
    for i, entry in enumerate(pooled["controls"]):
        check(entry["hits"] == sum(r["controls"][i]["hits"] for r in results), "Pooled benchmark hits")
    for i, entry in enumerate(pooled["omissions"]):
        omissions = [r["omissions"][i] for r in results]
        check(all(s["name"] == entry["name"] for s in omissions) and
              sum(s["changes"] for s in omissions) == entry["changes"], "Pooled changes differ")
        close(fmean(s["gain"] for s in omissions),entry["gain"],"Pooled omission gain")
    print(f"Reproduced {n*5} outcomes, 100 models, {5*(n-start)} test predictions and all 30 bounds.", flush=True)


if __name__ == "__main__":
    verify()
