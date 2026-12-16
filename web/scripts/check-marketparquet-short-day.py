"""Read-only qualification of the one Nov 27 vendor preview and the original and repeated controls.

The output describes matches only. Never use this preview as a price source or an outcome.
"""
import argparse
import base64
import fcntl
import os
import csv
import json
from datetime import date
from decimal import Decimal as D
from hashlib import sha256
from importlib import import_module
from io import BytesIO, StringIO
from urllib.parse import urlencode
from zipfile import ZipFile

from private_source_comparison import ARCHIVE, CHECK, FUNDS, compare, source_controls

read, body = ARCHIVE["packet"], ARCHIVE["owner_bytes"]
PRIVATE, DAY = ARCHIVE["PRIVATE"], ARCHIVE["SHORT"]
REVIEW = PRIVATE / "private-marketparquet-short-review"
FIR = PRIVATE / "private-firstrate"
MINUTES = FIR / "captures" / DAY
VOLUME = PRIVATE / f"private-nasdaq-crosses/volumes-{DAY}.json"
LISTING = FIR / f"cta-{DAY}.json"
BASES = ("raw", "splits")
EQUITY = ("SPY", "QQQ", "IWM", "DIA")
ORIGINALS = "d4ebc5a4a710fead45fe5d04f5cd5aeca57311a013ae9157e8e40dceada9b6b3"


def verify_seal():
    if not REVIEW.is_dir() or REVIEW.is_symlink() or REVIEW.stat().st_mode & 0o077:
        raise ValueError("Owner-only evidence required")
    names = [DAY+".private.json", "catalog-2026.html.source.json", "catalog-2026.html.gz"]
    names += [DAY+"."+fmt+ext for fmt in ("html", "csv") for ext in (".gz", ".source.json")]
    names += [f"hour-check-TLT-{b}.json" for b in BASES]
    names += [f"recheck-{t}-{b}.json" for t in FUNDS for b in BASES]
    files = [REVIEW / name for name in names] + [LISTING, VOLUME]
    files += [MINUTES / f"sample-{t}.{ext}" for t in EQUITY for ext in ("bin", "json")]
    manifest = {str(p.relative_to(PRIVATE)): sha256(body(p)).hexdigest() for p in sorted(files)}
    seal = ARCHIVE["digest"](manifest)
    if len(set(files)) != 29 or seal != ORIGINALS:
        raise ValueError("Short-session original changed")
    return manifest


def repeated(fund, basis):
    row = read(REVIEW / f"recheck-{fund}-{basis}.json")
    flag = "unadjusted" if basis == "raw" else "splitadjusted"
    day = date.fromisoformat(DAY)
    us = day.strftime("%m/%d/%Y")
    query = urlencode(dict(action="history", interval="daily", symbol=fund,
                           **{flag: "1"}, startdate=us, enddate=us))
    assert row["source"] == "https://api.kibot.com/?" + query
    assert sha256(row["csv"].encode()).hexdigest() == row["sha256"]
    assert CHECK["stamp"](row["capturedAt"]).date().isoformat() == "2026-12-16"
    return import_module("verify-closing-inputs").prices(row["csv"], day)


def minute_marks(fund):
    original = body(MINUTES / f"sample-{fund}.bin")
    assert read(MINUTES / f"sample-{fund}.json")["sha256"] == sha256(original).hexdigest()
    sample = import_module("collect-firstrate-inputs")
    core, = sample.read_regular_minutes(fund, original, [{"session": DAY}], {DAY})
    assert core["minutes"] == 210
    with ZipFile(BytesIO(original)) as z:
        lines = csv.DictReader(StringIO(z.read(fund+"_1min_sample.csv").decode("utf-8-sig")))
        wanted = {DAY+" "+hour+":00" for hour in ("12:59", "15:59")}
        matches = [row for row in lines if row["timestamp"] in wanted]
    assert len(matches) == 2 and {r["timestamp"] for r in matches} == wanted
    for row in matches:
        sample.read_ohlcv(fund, row)
    marks = tuple(D(r["close"]) for r in sorted(matches, key=lambda r: r["timestamp"]))
    assert D(str(core["close"])) == marks[0]
    return marks


def bond_marks(basis):
    row = read(REVIEW / f"hour-check-TLT-{basis}.json")
    h = row["headers"]
    assert row["source"] == (f"https://getmarkethistory.com/query/v1/bars/stocks/us/TLT/1h?start={DAY}&end={DAY}"
                             f"&feed=consolidated&adjust={basis}&tz=exchange&limit=5000&format=jsonl&hours=extended")
    assert row["status"] == 200 and h["x-feed"] == "consolidated" and h["x-hours"] == "extended"
    assert h["x-session"] == "exchange America/New_York 00:00" and not h.get("x-next-cursor")
    assert sha256(row["text"].encode()).hexdigest() == row["sha256"]
    rows = [json.loads(line, parse_float=D) for line in row["text"].splitlines()]
    assert len(rows) == int(h["x-row-count"]) == 13
    assert [r["timestamp"] for r in rows] == [f"{DAY}T{i:02}:00:00Z" for i in range(9, 22)]
    # Compare the hours ending at 13:00 and 16:00 Eastern, never an inferred minute.
    marks = rows[8], rows[11]
    assert all(r["symbol"] == "TLT" and r["symbol_id"] == 11418 and r["is_gap"] is False and
               r["trade_count"] > 0 and r["volume"] > 0 and 0 < r["low"] <= r["close"] <= r["high"] for r in marks)
    return tuple(D(r["close"]) for r in marks)


def listings():
    arca = read(LISTING)
    assert arca["source"] == "https://ftp.nyse.com/cts_summary_files/CTA.Summary.EODSUM.20261127.csv"
    result = {}
    for row in arca["rows"]:
        assert row["session"] == DAY and row["symbol"] not in result
        assert row["openAt"] == DAY+"T14:30:00.000Z" and row["closeAt"] == DAY+"T18:00:00.000Z"
        result[row["symbol"]] = D(str(row["open"])), D(str(row["close"]))
    assert set(result) == {"SPY", "IWM", "DIA"}
    volumes = read(VOLUME)
    data = base64.b64decode(volumes["body"], validate=True)
    assert volumes["source"] == "https://www.nasdaqtrader.com/files/crosses/CrossStats20261127.txt"
    assert sha256(data).hexdigest() == volumes["sha256"]
    rows = [[field.strip() for field in r] for r in csv.reader(data.decode().splitlines()[2:])]
    listing = read(CHECK["FOLDER"] / "daily-comparison-v1.json")
    assert ARCHIVE["digest"](listing) == "ebf2498eaac716783bca206f0ca1c467b563bd9e9da25ab68cadd3a30ca294c9"
    for fund in ("QQQ", "TLT"):
        pin = listing["checks"][FUNDS.index(fund)]["evidence"]["listing"]
        closing = import_module("verify-archive-exits").execution_prices(fund, pin)[DAY]
        packet = read(ARCHIVE["MARKET"] / f"listing-auctions-v1/{fund}-2026-11-19-2026-12-11.json")
        assert ARCHIVE["digest"](packet) == pin
        execution, = [r for r in map(json.loads, packet["raw"].splitlines()) if r["day"] == DAY]
        volume, = [r for r in rows if r[1] == fund]
        assert volume[0] == "11/27/2026" and int(volume[4]) == execution["size"]
        result[fund] = None, closing
    return result

def mark(value, marks):
    regular, later = marks
    if regular == value == later:
        return "both"
    if value == regular:
        return "regular"
    return "later" if value == later else "neither"


def classify(vendor, marks, listing, first, second, regular):
    if any(len(source) != 2 for source in (first, second, regular)):
        raise ValueError("Both raw and split-only observations required")
    controls = tuple({DAY: row} for row in second)
    first, regular = (tuple({DAY: r[DAY]} for r in ref) for ref in (first, regular))
    original = compare({DAY: vendor}, (first, regular), {}, [DAY])
    updated = compare({DAY: vendor}, (controls, regular), {}, [DAY])
    checks = {}
    for label, ref in (("first", first), ("repeat", controls), ("consolidated", regular)):
        values = [r[DAY] for r in ref]
        checks[label] = dict(matches=[mark(row[1], marks) for row in values],
                             bothBasesAgree=values[0] == values[1],
                             exactOpen=all(vendor[0] == r[0] for r in values),
                             exactClose=all(vendor[1] == r[1] for r in values))
    return dict(listingOpen=None if listing[0] is None else vendor[0] == listing[0],
                listingClose=vendor[1] == listing[1], controls=checks,
                changed=[old[DAY] != now for old, now in zip(first, second, strict=True)],
                originalDifferences=original["differences"].get(DAY, []),
                repeatDifferences=updated["differences"].get(DAY, []))


def review():
    verify_seal()
    doc = import_module("qualify-marketparquet-previews").table_for(REVIEW, DAY, False)
    assert doc == read(REVIEW / (DAY+".private.json")) and doc["rowsShown"] == 50
    assert set(doc["funds"]) == set(FUNDS)
    closing = listings()
    result = {}
    for fund, ((first, regular), cash) in source_controls().items():
        assert DAY not in cash
        if fund == "TLT":
            marks = bond_marks("raw")
            assert marks == bond_marks("splits")
        else:
            marks = minute_marks(fund)
        f = doc["funds"][fund]
        pair = D(f["open"]), D(f["close"])
        second = tuple(repeated(fund, b) for b in BASES)
        result[fund] = classify(pair, marks, closing[fund], first, second, regular)
    verify_seal()
    return dict(session=DAY, scope="private-source-qualification-only", sampleRows=doc["rowsShown"],
                dateOnIssuerExCalendar=False, evidenceSha256=ORIGINALS, checks=result,
                missingListingOpens=[f for f, r in result.items() if r["listingOpen"] is None],
                originalWithin=sum(not r["originalDifferences"] for r in result.values()),
                repeatedWithin=sum(not r["repeatDifferences"] for r in result.values()),
                changed=sum(sum(r["changed"]) for r in result.values()), outcomesAdded=0)


if __name__ == "__main__":
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument("--record-board", action="store_true", help="Save the comparison without prices")
    args = options.parse_args()
    descriptor = os.open(REVIEW, os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY)
    try:
        fcntl.flock(descriptor, (fcntl.LOCK_EX if args.record_board else fcntl.LOCK_SH) | fcntl.LOCK_NB)
        result = review()
        encoded = (json.dumps(result, separators=(",", ":")) + "\n").encode()
        if args.record_board:
            write = import_module("qualify-marketparquet-previews").exclusive
            write(REVIEW / "originals.json", json.dumps(verify_seal(), separators=(",", ":")).encode())
            write(REVIEW / "comparison.json", encoded)
            os.fsync(descriptor)
        print(json.dumps({k: v for k, v in result.items() if k != "checks"}))
    finally:
        os.close(descriptor)
