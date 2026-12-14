"""Second implementation of the private SEC screen. Offline, no operating-model calls."""
import datetime as dt
import io
import json
import runpy
import statistics
from collections import Counter
from email.utils import parsedate_to_datetime
from pathlib import Path
from zipfile import ZipFile

WEB = Path(__file__).resolve().parents[1]
reference = runpy.run_path(str(WEB / "scripts/verify-international-funds.py"))
domestic, support = reference["domestic"], reference["support"]
check, private, sha, clock, ny = (reference[k] for k in ("check", "private", "sha", "clock", "ny"))
market_close, trading, digest = (support[k] for k in ("market_close", "trading_days", "js_hash"))
ROOT = WEB / ".consensus"
FOLDER = ROOT / "private-research/sec-failures-v1"
SPEC = "80772a6aa35a0a40545718d06f1e8d7bda695cb9baf2689cde51a5ac8124f0fd"
FROZEN = "37ed9dfe895c3efdf0553dfbae3112833d47b6bda135c461ea12a594a9a2a9f0"
BASIS = "046a34e3440f8c8bb2b42d98d07dbda418f355c38d087e2fdb18964678aa3728"
IDS = dict(SPY="78462F103", QQQ="46090E103", IWM="464287655", DIA="78467X109", TLT="464287432")
ALL = trading("2021-01-01", "2026-11-02")


def read(path):
    return json.loads(private(path))


def direction(x):
    return int(x > 0) - int(x < 0)


def period(row):
    key = row["key"]
    z = private(FOLDER / (key + ".zip"))
    receipt = read(FOLDER / (key + ".zip.json"))
    check(sha(z) == row["original"] == receipt["sha256"], "Changed SEC original")
    with ZipFile(io.BytesIO(z)) as archive:
        item, = archive.infolist()
        content = archive.read(item).splitlines()
    made = dt.date(*item.date_time[:3])
    new = parsedate_to_datetime(receipt["lastModified"]).astimezone(ny).date()
    month = dt.date(int(key[:4]), int(key[4:6]), 1)
    next_month = (month + dt.timedelta(days=31)).replace(day=1)
    due = next_month + dt.timedelta(days=-1 if key[6] == "a" else 14)
    release = max(made, new, due)
    check(str(release) == row["estimate"], "Release timing differs")
    dates = set()
    by_fund = {f: {} for f in IDS}
    for line in content[1:-2]:
        when, security, name, shares, rest = line.split(b"|", 4)
        dates.add(when)
        ticker = name.decode("ascii", "replace")
        if ticker in IDS:
            check(IDS[ticker].encode() == security and when not in by_fund[ticker], "Fund identity")
            by_fund[ticker][when] = int(shares)
    levels = {f: statistics.median(table.get(d, 0) for d in dates) for f, table in by_fund.items()}
    final = dt.datetime.strptime(max(dates).decode(), "%Y%m%d").date()
    return release, levels, final


def recreate(inputs):
    timeline = [period(r) for r in inputs["sources"]]
    attempts = []
    for i in range(1, len(timeline)-1):
        now, levels, last = timeline[i]
        past, old, _ = timeline[i-1]
        target = next((d for d in ALL if d > max(now, past) and market_close(d) == 16), None)
        attempts.append((i, target))
    freq = Counter(day for _, day in attempts)
    entries = []
    for i, day in attempts:
        release, levels, last = timeline[i]
        if day is None or freq[day] != 1 or (day - last).days > 45 or min(t[0] for t in timeline[i+1:]) < day:
            continue
        prior, old, _ = timeline[i-1]
        entries.append(dict(key=inputs["sources"][i]["key"], session=str(day), prior=str(ALL[ALL.index(day)-1]),
                            release=str(max(prior, release)), movement={f: direction(old[f]-levels[f]) for f in IDS}))
    check(entries == inputs["entries"] and len(entries) == 128, "Entry filter or signal differs")
    return entries


def prices(entries, joined):
    main = ROOT / "private-technical-momentum"
    base = json.loads(private(main / "prelaunch-technical-momentum-volatility-v1.json", reference["CONTROL"]))
    want = {r[k] for r in entries for k in ("session", "prior")}
    signs = {}
    hashes = []
    conflicts = []
    dates = [d for d in ALL if d.year > 2021]
    for i, fund in enumerate(IDS):
        items = domestic(main, base["cohorts"][i], fund, dates)
        # Rebuild the union of just the registered blocks in this fund's lineage.
        blocks = {"SPY": [("private-spy-fomc-eve", "2021-01-15", "2021-12-14"),
                          (None, "2021-12-15", "2021-12-16")],
                  "TLT": [("private-tic-treasury-demand", "2021-01-20", "2021-12-16")],
                  "DIA": [("private-ft900", "2021-01-04", "2021-12-31")]}.get(fund,
                        [(None, "2021-02-16", "2021-12-16")])
        if fund != "DIA":
            blocks.append((None, "2021-12-31", "2021-12-31"))
        for parent, first, final in blocks:
            folder = ROOT / parent if parent else FOLDER
            pair = []
            for basis in ["raw", "splits"]:
                control = read(folder / f"{fund}-2021-{first}-{final}-{basis}.json")
                check(digest(control["sessions"]) == control["priceDigest"], "Changed 2021 prices")
                hashes.append(control["sha256"])
                pair.append(control["sessions"])
            for date, a, b in zip(trading(first, final), *pair, strict=True):
                check(str(date) == a["session"] == b["session"], "Wrong 2021 session")
                if a != b:
                    check(str(date) not in want, "Unmatched basis in the study")
                    conflicts.append(dict(fund=fund, session=str(date)))
                elif str(date) in want:
                    check(a["openAt"] == clock(date, 9, 30, ny) and
                          a["closeAt"] == clock(date, market_close(date), 0, ny), "Bad 2021 clock")
                    items.append(a)
        signs[fund] = {v["session"]: direction(v["close"] - v["open"]) for v in items}
    check(joined["sourceHashes"] == hashes and joined["unusedDiscrepancies"] == conflicts, "Different controls")
    rows = [dict(key=e["key"], session=e["session"], movement=e["movement"],
                 prior={f: signs[f][e["prior"]] for f in IDS},
                 outcome={f: int(signs[f][e["session"]] == 1) for f in IDS}) for e in entries]
    check(rows == joined["matched"], "Control or outcome differs")
    return rows

def blocks(n):
    x = 20261214
    for _ in range(10000):
        resample = []
        while len(resample) < n:
            x ^= (x << 13) & 0xffffffff
            x ^= x >> 17
            x ^= (x << 5) & 0xffffffff
            start = (x * n) >> 32
            resample += [(start + j) % n for j in range(4)]
        yield resample[:n]


def verify(rows, report):
    n = len(rows)
    check([r["scope"] for r in report["results"]] == [*IDS, "equal"] and
          report["labels"] == n * 5 and report["dates"] == n and report["boundIndex"] == 27 and
          report["draws"] == 10_000 and report["block"] == 4 and report["entryClock"] == "reconstructed"
          and report["training"] is False and report["reservedUsed"] == report["votes"] == 0, "Scope differs")
    resamples = list(blocks(n))
    for outcome in report["results"]:
        group = IDS if outcome["scope"] == "equal" else [outcome["scope"]]
        calls = hits = total = 0
        differences = {s: [] for s in ["coin", "up", "prior"]}
        for date in rows:
            daily = Counter()
            for f in group:
                y, signal = date["outcome"][f], date["movement"][f]
                calls += bool(signal)
                hits += bool(signal and (signal > 0) == y)
                loss = (50 + 5 * signal - 100 * y)**2
                total += loss
                for key, p in [("coin", 50), ("up", 55), ("prior", 50 + 5 * date["prior"][f])]:
                    daily[key] += (p - 100 * y)**2 - loss
            for k in differences:
                differences[k].append(daily[k])
        den = 10_000 * len(group) * n
        check((hits, calls, total/den, n * len(group)) ==
              (outcome["hits"], outcome["calls"], outcome["brier"], outcome["labels"]), "Result differs")
        passed = n >= 120
        for (name, values), col in zip(differences.items(), outcome["comparisons"], strict=True):
            low = sorted(sum(map(values.__getitem__, draw)) for draw in resamples)[27] / den
            gain = sum(values)/den
            check(col == dict(control=name, gain=gain, lower=low), "Resample differs")
            passed &= gain >= 0.005 and low > 0
        check(passed == outcome["replicate"], "Decision differs")


def run():
    inputs, joined, report = [read(FOLDER / (key + ".json")) for key in ("inputs", "matches", "report")]
    check(SPEC == sha((WEB / "docs/SEC_SETTLEMENT_STUDY.md").read_bytes()) == inputs["spec"], "Changed rules")
    check(digest(inputs) == joined["fingerprint"] == FROZEN == report["inputs"] and
          digest(joined) == BASIS == report["prices"] and
          report["unusedDiscrepancies"] == joined["unusedDiscrepancies"], "Changed private study")
    verify(prices(recreate(inputs), joined), report)
    print("Verified 139 source files, 128 entries, 640 labels, 18 paired differences and 18 bounds")


if __name__ == "__main__":
    run()
