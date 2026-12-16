"""Bounded, private FinLab checks. No scheduler, forecast, outcome or publication writes."""
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
from hashlib import sha256
from importlib.metadata import version
import json
import os
from pathlib import Path
import sys

from finlab_sources import (CATALOG, CITE, CLIENT, DAYS, FIELDS, GRANT, METHOD, SEC, TABLE, TERMS,
                            catalog, checked, demo, download, example_prices, fetch, filed_close,
                            grant, qualify, words)
from trading_commodity_source import ROOT, iso, private, read_file, seal

BASE = ROOT / ".consensus" / "private-finlab"
FIVE = "us-etf-prices.json"


@contextmanager
def folder(writing):
    directory = private(BASE, writing)
    fd = os.open(directory,os.O_RDONLY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, (fcntl.LOCK_EX if writing else fcntl.LOCK_SH) | fcntl.LOCK_NB)
        yield private(directory / "v1", writing)
    finally:
        os.close(fd)


def public_case(directory, online):
    # Handle sequentially so a changed grant blocks even the public example.
    status, sources = {}, {}
    for url, name, decode in ((TERMS, "terms", lambda b: grant(words(b))),
                              (CATALOG, "catalog", lambda b: (catalog(words(b)), example_prices(words(b)))),
                              (SEC, "filing", filed_close)):
        path = directory / (name + ".html")
        create = online and not path.exists()
        source = fetch(url) if create else read_file(path)
        status[name] = decode(source)
        sources[name] = sha256(source).hexdigest()
        if create:
            seal(path, source)
    through, sample = status["catalog"]
    result = demo(sample, status["filing"])
    proof = {"method": METHOD, "sources": sources, "catalogThrough": through, "publicExample":result}
    path = directory / "example.json"
    if online and not path.exists():
        seal(path,encode(proof))
    checked(read_file(path) == encode(proof), "Public example no longer agrees with its originals")
    return proof


def encode(value):
    return json.dumps(value, separators=(",",":"), ensure_ascii=False, allow_nan=False).encode()


def capture():
    # Only the foreground owner command may enter the provider's login flow.
    checked(sys.stdin.isatty() and sys.stdout.isatty() and sys.stderr.isatty(), "Use the foreground command")
    checked(version("finlab") == CLIENT, "Use the pinned FinLab package")
    grant(words(fetch(TERMS)))
    available = catalog(words(fetch(CATALOG)))
    from finlab import data
    start = iso()
    bars = download(data)
    return {"method":METHOD, "sdk":CLIENT, "table":TABLE, "fields":list(FIELDS), "terms":GRANT,
            "catalogThrough":available, "started":start, "checked":iso(), "bars":bars}


def replay(record):
    checked(set(record) == {"method","sdk","table","fields","terms","catalogThrough","started","checked","bars"}
            and record["method"] == METHOD and record["sdk"] == CLIENT and record["terms"] == GRANT
            and record["table"] == TABLE and record["fields"] == list(FIELDS), "Different dataset")
    started, checked_at = (datetime.fromisoformat(record[key]) for key in ("started","checked"))
    end = datetime.fromisoformat(DAYS[-1]+"T21:00:00+00:00")
    through = datetime.strptime(record["catalogThrough"], "%Y-%m-%d").date()
    checked(end < started <= checked_at <= datetime.now(timezone.utc)
            and (checked_at-started).total_seconds() <= 900
            and end.date() <= through <= checked_at.date(), "Invalid collection clock")
    return qualify(record["bars"])


def five(directory, collect):
    path = directory / FIVE
    if collect and not path.exists():
        record = capture()
        # Store a complete original even on a price disagreement. Do not
        # overwrite or keep trying until a comparison happens to match.
        result = replay(record)
        encoded = encode({"record":record,"sha256":sha256(encode(record)).hexdigest()})
        seal(path,encoded)
        checked(read_file(path) == encoded, "Receipt did not round-trip")
        return result
    if not path.exists():
        return None
    raw = read_file(path)
    saved = json.loads(raw)
    checked(set(saved) == {"record","sha256"} and encode(saved) == raw and
            saved["sha256"] == sha256(encode(saved["record"])).hexdigest(), "Review receipt changed")
    return replay(saved["record"])


def run(mode):
    checked(mode in ("--example", "--collect", "--replay"), "Expected --example, --collect or --replay")
    if mode == "--collect" and not (sys.stdin.isatty() and sys.stdout.isatty() and sys.stderr.isatty()):
        raise SystemExit("Run the FinLab check from Terminal with your own free account.")
    with folder(mode != "--replay") as directory:
        proof = public_case(directory, mode != "--replay")
        review = five(directory, mode == "--collect")
    print(json.dumps({"attribution": CITE, **proof, "funds": review, "privateOnly": True,
                      "approvedOutcomes": 0, "grantsVotes": False,
                      "pending": "First and last trade definitions, primary venue and linked corrections."
                      if review else "No full account sample. The six-example check cannot certify the five funds."},
                     ensure_ascii=False, indent=2))
    return 0 if review or mode == "--example" else 2


if __name__ == "__main__":
    os.umask(0o077)
    if len(sys.argv)>2:
        raise SystemExit("Use --example, --collect or no flags for an offline replay")
    try:
        sys.exit(run(sys.argv[1] if len(sys.argv)==2 else "--replay"))
    except (OSError, KeyError, TypeError, ValueError, AssertionError, ImportError) as exc:
        # Do not relay authentication responses, local paths or numeric values.
        print(f"FinLab check stopped ({type(exc).__name__}). Review the local source or account. No labels changed.",
              file=sys.stderr)
        sys.exit(1)
