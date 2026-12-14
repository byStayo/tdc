"""Weekly TDCC participant counts. Only --collect has network access.

Attribution: Taiwan Depository & Clearing Corporation, 2026, 集保戶股權分散表,
dataset 1-5 (11452), Open Government Data License 1.0. See the complete
attribution, hypothesis and scope in docs/TDCC_HOLDERS_STUDY.md.
"""
import csv
import datetime as dt
import gzip
import io
import json
import os
from pathlib import Path
import re
import runpy
from stat import S_ISDIR, S_IMODE
from tempfile import TemporaryDirectory
import time
from urllib.request import Request, urlopen

WEB = Path(__file__).resolve().parents[1]
REFERENCE = runpy.run_path(str(WEB / "scripts/verify-international-funds.py"))
SUPPORT = REFERENCE["support"]
check, private, sha = (REFERENCE[k] for k in ("check", "private", "sha"))
trade_days, market_close, NY = (SUPPORT[k] for k in ("trading_days", "market_close", "NY"))
ROOT = WEB / ".consensus/private-research/tdcc-weekly-v1"
POLICY = "e6a7b3ba938d157b76eb610975516484621a743ba61a1d72be1b799204b9a47f"
PINS = "40d7316abaf6b1951f62c099f21097b3402cf21e36aecf2f819589c30cbc348d"
OFFICIAL = "https://opendata.tdcc.com.tw/getOD.ashx?id=1-5"
MIRROR = "https://raw.githubusercontent.com/wirelessr/tdcc-opendata-archive/"
INDEX = {"00646": "SPY", "00662": "QQQ", "00668": "DIA", "00679B": "TLT"}
VERSION = "tdcc-holder-acceleration-v1"
HISTORY = "2026-11-02"
LIMIT = 4_000_000
BANDS = [0, 999, 5000, 10000, 15000, 20000, 30000, 40000, 50000, 100000, 200000,
         400000, 600000, 800000, 1000000, 10**13]
HEADER = "資料日期,證券代號,持股分級,人數,股數,占集保庫存數比例%".split(",")


def encoded(data):
    return (json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode()


def save(path, raw):
    """Exclusive creation. Replay requires identical bytes, including the capture clock."""
    if os.path.lexists(path):
        check(private(path) == raw, "The existing study input or report differs")
        return
    with TemporaryDirectory(dir=path.parent, prefix=".stage-") as stage:
        temp = Path(stage) / path.name
        with temp.open("xb") as f:
            os.fchmod(f.fileno(), 0o600)
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
        os.link(temp, path)


def registration():
    spec = WEB / "docs/TDCC_HOLDERS_STUDY.md"
    index = (WEB / "scripts/tdcc-releases.json").read_bytes()
    check(sha(spec.read_bytes()) == POLICY and sha(index) == PINS, "The registered TDCC protocol changed")
    book = json.loads(index)
    check(len(book["weeks"]) == 27 and book["anchor"][0] == "2026-12-11", "Incomplete release calendar")
    return book


def aware(text):
    check(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z", text), "Malformed UTC receipt")
    return dt.datetime.fromisoformat(text[:-1] + "+00:00")


def local_dir():
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    for d in [ROOT.parent.parent, ROOT.parent, ROOT]:
        meta = d.lstat()
        check(S_ISDIR(meta.st_mode) and meta.st_uid == os.getuid(), "Unexpected research location")
    check(S_IMODE(ROOT.lstat().st_mode) == 0o700, "The study directory must be owner-only")


def source(entry, live=False, official=False):
    day, stamp, commit = entry
    url = OFFICIAL if official else MIRROR + commit + "/snapshots/2026/" + day + ".csv"
    name = ("official-" if official else "") + day
    path, metadata = ROOT / (name + ".csv.gz"), ROOT / (name + ".json")
    if live and not os.path.lexists(path):
        # Restore only identical historical bytes. Never backdate changed
        # data or substitute the current weekly report for a past anchor.
        frozen = json.loads(private(ROOT / "inputs.json", INPUT_DIGEST))
        rows = [s["source"] for s in frozen["sources"]] + list(frozen["anchor"].values())
        record, = [r for r in rows if r["url"] == url]
        if os.path.lexists(metadata):
            check(json.loads(private(metadata, limit=2000)) == record, "Different TDCC metadata")
        time.sleep(0.8)
        with urlopen(Request(url, headers={"User-Agent": "DailyConsensus/1.0 (public data verification)",
                                           "Accept-Encoding": "identity"}), timeout=20) as response:
            check(response.status == 200 and response.url == url and not response.headers.get("Content-Range") and
                  response.headers.get_content_type() in ("text/csv", "text/plain"), "Missing TDCC source")
            raw = response.read(LIMIT + 1)
            check(0 < len(raw) <= LIMIT and int(response.headers.get("Content-Length", len(raw))) == len(raw) and
                  raw.decode("utf-8-sig").splitlines()[0].split(",") == HEADER and
                  raw.decode("utf-8-sig").splitlines()[1].startswith(day.replace("-", "") + ","),
                  "TDCC file size, date or format changed")
        check(sha(raw) == record["sha256"], "Restore the original TDCC copy from private storage")
        save(path, gzip.compress(raw, compresslevel=4, mtime=0))
        if not os.path.lexists(metadata):
            save(metadata, encoded(record))
    record = json.loads(private(metadata, limit=2000))
    with gzip.GzipFile(fileobj=io.BytesIO(private(path))) as packed:
        raw = packed.read(LIMIT + 1)
    check(0 < len(raw) <= LIMIT and set(record) == {"url", "receivedAt", "sha256"} and
          record["url"] == url and record["sha256"] == sha(raw) and
          aware(stamp) <= aware(record["receivedAt"]) <= dt.datetime.now(dt.timezone.utc),
          "Private TDCC evidence changed")
    return raw, record


def integer(text):
    check(re.fullmatch(r"0|[1-9][0-9]{0,13}", text), "Invalid TDCC count")
    return int(text)


def read_bands(rows, day):
    groups = {code: {} for code in INDEX}
    for row in rows:
        check(len(row) == 6 and row[0] == day.replace("-", ""), "Mixed date or shifted columns")
        code = row[1].rstrip(" ")
        if code not in groups:
            continue
        category, count, units = map(integer, row[2:5])
        check(category not in groups[code] and 1 <= category <= 17 and
              re.fullmatch(r"\d{1,3}\.\d\d", row[5]), "Duplicate or invalid TDCC tier")
        if category <= 15:
            check((BANDS[category - 1] + 1) * count <= units <= BANDS[category] * count, "Impossible holding tier")
        groups[code][category] = count, units, int(row[5].replace(".", ""))
    results = {}
    for code, tiers in groups.items():
        check(len(tiers) == 17, "Missing listing or tier")
        holders, shares, percent = tiers[17]
        check(holders > 0 and shares > 0 and percent == 10000 and
              sum(tiers[j][0] for j in range(1, 16)) == holders and
              sum(tiers[j][1] for j in range(1, 16)) - tiers[16][1] == shares,
              "Unreconciled TDCC holder or share count")
        check(all(tiers[j][2] <= 10000 and abs(tiers[j][1] * 10000 - tiers[j][2] * shares) <= shares
                  for j in range(1, 17)),
              "Reported inventory share differs")
        results[INDEX[code]] = holders
    return results


def holdings(raw, day):
    reader = csv.reader(io.StringIO(raw.decode("utf-8-sig")), strict=True)
    check(next(reader, None) == HEADER, "Changed TDCC header")
    return read_bands(reader, day)


def validated_sources(live=False):
    index = registration()
    local_dir()
    original, origin = source(index["anchor"], live, True)
    snapshot, copy = source(index["anchor"], live)
    check(original == snapshot, "TDCC archive differs from the official December file")
    holdings(original, index["anchor"][0])
    releases = []
    for entry in index["weeks"]:
        day, published, _ = entry
        try:
            raw, record = source(entry, live)
            counts = holdings(raw, day)
        except Exception as error:
            raise ValueError("Unverified TDCC file for " + day + " (" + type(error).__name__ + ")") from error
        releases.append({"day": day, "archivedAt": published, "source": record, "holders": counts})
    return {"official": origin, "copy": copy}, releases


def sign(x):
    return (x > 0) - (x < 0)


def date_plan(weeks):
    days = trade_days("2026-04-01", HISTORY)
    features, skipped, entered = [], [], set()
    fridays = []
    for i, release in enumerate(weeks):
        end = dt.date.fromisoformat(release["day"])
        posted = aware(release["archivedAt"])
        fri = end + dt.timedelta(days=4 - end.weekday())
        check(end.weekday() <= 4 and end <= posted.astimezone(dt.timezone(dt.timedelta(hours=8))).date()
              and (not i or (fri - fridays[-1]).days == 7), "Reports are missing or out of order")
        fridays.append(fri)
        if i < 2:
            continue
        triple = weeks[i-2:i+1]
        available = max([fri, *(aware(w["archivedAt"]).astimezone(NY).date() for w in triple)])
        idx = next((j for j, d in enumerate(days) if d > available), None)
        if idx is None:
            reason = "after window"
        elif not 3 <= (days[idx] - fri).days <= 7:
            reason = "outside next week"
        elif not idx or {market_close(days[idx]), market_close(days[idx-1])} != {16}:
            reason = "short session"
        else:
            check(days[idx] not in entered, "Overlapping entry dates")
            entered.add(days[idx])
            calls = {}
            for ticker in INDEX.values():
                a, b, c = [r["holders"][ticker] for r in triple]
                check(min(a, b, c) > 0, "Missing ETF holder count")
                calls[ticker] = sign(a * c - b * b)
            features.append({"week": str(end), "availableAfter": str(available),
                             "session": str(days[idx]), "prior": str(days[idx-1]), "directions": calls})
            continue
        skipped.append({"week": str(end), "reason": reason})
    return features, skipped


def sealed_inputs(collect=False):
    provenance, all_weeks = validated_sources(collect)
    points, skips = date_plan(all_weeks)
    panel = {"version": VERSION, "spec": POLICY, "pins": PINS, "anchor": provenance, "sources": all_weeks,
             "entries": points, "excluded": skips}
    data = encoded(panel)
    path = ROOT / "inputs.json"
    check(private(path) == data and sha(data) == INPUT_DIGEST, "The original holder study no longer reproduces")
    return panel, sha(data)


def inspect_inputs(collect=False):
    panel, pin = sealed_inputs(collect)
    dates = [p["session"] for p in panel["entries"]]
    return {"sourceWeeks": len(panel["sources"]), "funds": len(INDEX), "inputs": pin, "dates": len(dates),
            "start": min(dates), "last": max(dates), "excluded": panel["excluded"]}


# The collector sealed the entire input panel before opening any price file.
INPUT_DIGEST = "3696d0ae579f8a5ec2111369082dea025edc22ee6b1b0ab2d7166925ac7da3f4"
FUNDS = tuple(INDEX.values())
CONTROLS = ("even", "up", "previous")
DRAWS = 10_000
BOUND = DRAWS // (20 * 15)


def directions():
    """Revalidate both native bases for all prelaunch years. Export only the sign."""
    base = WEB / ".consensus/private-technical-momentum"
    controls = json.loads(private(base / "prelaunch-technical-momentum-volatility-v1.json", REFERENCE["CONTROL"]))
    calendar = trade_days("2022-01-03", HISTORY)
    check(controls["before"] == SUPPORT["CUTOFF"] and len(calendar) == 1213, "Changed research period")
    prices = {}
    for fund in FUNDS:
        witness, = [row for row in controls["cohorts"] if row["instrument"] == fund]
        verified = REFERENCE["domestic"](base, witness, fund, calendar)
        prices[fund] = {row["session"]: sign(row["close"] - row["open"]) for row in verified}
    return prices


def errors(actual, call, prior):
    # Scale by 400 to keep exact integer losses through resampling.
    outcome = 20 * (actual > 0)
    loss = (10 + call - outcome) ** 2
    return [(10 + forecast - outcome) ** 2 - loss for forecast in (0, 1, prior)]


def resample(n):
    state = 20261214
    for _ in range(DRAWS):
        draw = []
        while len(draw) < n:
            state ^= (state << 13) & 0xffffffff
            state ^= state >> 17
            state ^= (state << 5) & 0xffffffff
            start = state * n >> 32
            draw.extend((start + x) % n for x in range(4))
        yield draw[:n]


def estimate(entries, prices):
    n = len(entries)
    check(n > 0 and all(row["prior"] < row["session"] <= HISTORY for row in entries) and
          len({row["session"] for row in entries}) == n, "Invalid entry dates")
    panel = []
    hits, calls, up = [0] * 4, [0] * 4, [0] * 4
    for row in entries:
        losses = []
        for i, fund in enumerate(FUNDS):
            outcome, previous = (prices[fund][row[k]] for k in ("session", "prior"))
            guess = row["directions"][fund]
            check({outcome, previous, guess} <= {-1, 0, 1}, "Unexpected direction")
            losses.extend(errors(outcome, guess, previous))
            up[i] += outcome > 0
            if guess:
                calls[i] += 1
                hits[i] += (guess > 0) == (outcome > 0)
        panel.append(losses + [sum(losses[j::3]) for j in range(3)])
    # One joint draw per replicate, preserving ETF dependence on the same date.
    distributions = [[] for _ in range(15)]
    columns = list(zip(*panel))
    for draw in resample(n):
        for j, column in enumerate(columns):
            distributions[j].append(sum(column[i] for i in draw))
    report = []
    for i, fund in enumerate((*FUNDS, "combined")):
        denom = 400 * n * (4 if i == 4 else 1)
        cells = {}
        for k, control in enumerate(CONTROLS):
            j = 3 * i + k
            gain, bound = sum(columns[j]), sorted(distributions[j])[BOUND]
            cells[control] = {"gain": gain / denom, "lower": bound / denom}
        lead = n >= 20 and all(x["gain"] > 0.01 and x["lower"] > 0 for x in cells.values())
        def total(series):
            return sum(series) if i == 4 else series[i]
        report.append({"fund": fund, "hits": total(hits), "calls": total(calls), "up": total(up),
                       "tests": cells, "replicationLead": lead})
    return report


def report(record=False):
    panel, pin = sealed_inputs()
    outcomes = directions()
    entries = panel["entries"]
    result = {"version": VERSION, "inputs": pin, "spec": POLICY, "prices": REFERENCE["CONTROL"],
              "directionsSha256": sha(encoded(outcomes)), "weeks": len(panel["sources"]), "dates": len(entries),
              "first": entries[0]["session"], "last": entries[-1]["session"], "excluded": panel["excluded"],
              "results": estimate(entries, outcomes), "productionCredit": 0}
    path, body = ROOT / "comparison.json", encoded(result)
    if record:
        save(path, body)
    check(private(path) == body, "The saved historical comparison does not reproduce")
    return result


def main():
    import argparse
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--collect", action="store_true", help="Restore missing CSVs against the sealed inputs only.")
    mode.add_argument("--inputs", action="store_true", help="Replay the original dates offline, without outcomes.")
    mode.add_argument("--record", action="store_true", help="Save the confirmed comparison once, offline.")
    args = cli.parse_args()
    if args.collect or args.inputs:
        output = inspect_inputs(args.collect)
    else:
        output = report(args.record)
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
