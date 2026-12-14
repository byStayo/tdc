"""Owner-only suitability test. No price output, forecast, holdout or ledger writes."""
from decimal import Decimal as D
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import sys

from private_source_comparison import ARCHIVE, BASE, DAYS, FUNDS, compare, source_controls
STORE = ARCHIVE["PRIVATE"] / "private-marketparquet"
ORIGINAL = "1a82559b2ee12d8a8184f8f94dc6b9fd652abff4de62b897666d8447244fc5cf"
EXTRA = "e4cc84aee5808ff3337c64097f7c11153183cbf2020f412cdf9eb232d63409ab"


def frozen(path, expected):
    raw = ARCHIVE["owner_bytes"](path)
    if sha256(raw).hexdigest() != expected:
        raise ValueError("Sample receipt changed")
    return json.loads(raw, parse_float=D)


def existing():
    archive = STORE / "sample-history" / (ORIGINAL + ".json")
    try:
        held = frozen(archive, ORIGINAL)
    except FileNotFoundError:
        held = frozen(STORE / "sample.json", ORIGINAL)
    tail = BASE / ".editorial/nov24-dealers-payroll/nov23-independent-price-replay/new-sample-rows.json"
    more = [row for row in frozen(tail, EXTRA) if row["status"] == 200]
    if len(held["bars"]) != 17 or [r["session"] for r in more] != ["2026-11-20", "2026-11-23"]:
        raise ValueError("Wrong private sample calendar")
    # One earlier day is an expressly offered free preview. Replay the two
    # original representations independently and retain its separate scope.
    preview = runpy.run_path(str(Path(__file__).with_name("qualify-marketparquet-previews.py")))
    folder = ARCHIVE["PRIVATE"] / "private-marketparquet-exdate/originals"
    opening = frozen(folder / "2026-11-03.private.json",
                     "f2d564d30d536d5d51b79992d1fd75ba590842c6dabe3dddd85a914bbc029ef5")
    if opening != preview["table_for"](folder, DAYS[0], False):
        raise ValueError("Original CSV and preview differ")
    first = {"session": DAYS[0], "sha256": opening["csvSha256"], "kind": "preview",
             "bars": {s: {k: D(opening["funds"][s][k]) for k in ("open", "close")} for s in FUNDS}}
    return [first, *held["bars"], *more]


def parse(rows):
    result = {s: {} for s in FUNDS}
    seen = set()
    for row in rows:
        day = row["session"]
        if day not in DAYS or day in seen or set(row["bars"]) != set(FUNDS) or not re.fullmatch(
                r"[0-9a-f]{64}", row["sha256"]):
            raise ValueError("Incomplete or duplicate five-fund sample")
        seen.add(day)
        for symbol in FUNDS:
            bar = row["bars"][symbol]
            if set(bar) != {"open", "close"} or any(
                    type(n) not in (D, int) or not D(n).is_finite() or n <= 0 for n in bar.values()):
                raise ValueError("Invalid session price pair")
            result[symbol][day] = D(bar["open"]), D(bar["close"])
    if not seen:
        raise ValueError("No sample days")
    return result


def review(rows):
    samples = parse(rows)
    result = {s: compare(samples[s], tapes, cash) for s, (tapes, cash) in source_controls().items()}
    return dict(scope="private sample qualification only", settlements=0, votes=0, trained=False,
                sessions=len(rows), previews=[r["session"] for r in rows if r.get("kind") == "preview"],
                missing=[d for d in DAYS if d not in samples[FUNDS[0]]],
                shortSessionInSample=ARCHIVE["SHORT"] in samples[FUNDS[0]], byFund=result)


if __name__ == "__main__":
    if sys.argv[1:]:
        raise SystemExit("No options expected")
    print(json.dumps(review(existing()), indent=2))
