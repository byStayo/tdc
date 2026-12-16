"""Acquire an exact filing calendar release and the SEC indexes it needs.

No trading data access. Originals and the retrieval log remain private.
"""
from datetime import datetime, timezone
from hashlib import sha256
import importlib
import json
import os
from pathlib import Path
import stat
import tempfile
import time
from urllib.request import urlopen, Request
from zipfile import ZipFile
from io import BytesIO

sec = importlib.import_module("collect-sec-etf-flows")
WEB = sec.ROOT.parents[2]
STORE = WEB / ".consensus/private-research/earnings-surprise-v1"
REVISION = "b8a956f4f956d1706ccf1139a81a2e8f4c899933"
ARCHIVE = "https://huggingface.co/datasets/ZipLime/earnings-calendar/resolve/" + REVISION + "/data/earnings/part-00000.parquet"
PROOF = "bfe0691c76d724f144d08c5e66a253e7581373323fc7204766d08b08f83b6f66"
QUARTERS = [(year, q) for year in range(2020, 2027) for q in range(1, 5) if (2020, 4) <= (year, q) <= (2026, 3)]


def ensure(check, message="Inconsistent earnings original"):
    if not check:
        raise ValueError(message)


def safe(path, directory=False):
    s = path.lstat()
    ensure(not s.st_mode & 0o077 and s.st_uid == os.getuid(), "Expected owner-only evidence")
    if directory:
        ensure(stat.S_ISDIR(s.st_mode))
    else:
        ensure(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and 0 < s.st_size <= 20_000_000)
        return path.read_bytes()


def seal(path, body):
    with tempfile.NamedTemporaryFile(dir=path.parent) as f:
        f.write(body)
        f.flush()
        os.fsync(f.fileno())
        os.link(f.name, path)


def url_for(year, q):
    ensure((year, q) in QUARTERS)
    return f"https://www.sec.gov/Archives/edgar/full-index/{year}/QTR{q}/master.zip"


def record(path, url, fetch):
    meta = path.with_suffix(".json")
    maximum = 16_549_486 if url == ARCHIVE else 6_000_000
    if fetch and not path.exists() and not meta.exists():
        with urlopen(Request(url, headers={"User-Agent": sec.AGENT}), timeout=50) as r:
            ensure(r.status == 200 and (url == ARCHIVE or r.geturl() == url))
            raw = r.read(maximum+1)
            ensure(0 < len(raw) <= maximum)
            if url == ARCHIVE:
                ensure(sha256(raw).hexdigest() == PROOF)
            else:
                with ZipFile(BytesIO(raw)) as z:
                    ensure(z.namelist() == ["master.idx"] and 0 < z.infolist()[0].file_size < 95_000_000)
            value = {"url": url, "sha256": sha256(raw).hexdigest(), "status": r.status, "bytes": len(raw),
                     "observedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds")}
        seal(path, raw)
        seal(meta, json.dumps(value, sort_keys=True).encode())
    raw, data = safe(path), json.loads(safe(meta))
    stamp = datetime.fromisoformat(data["observedAt"])
    ensure(stamp.tzinfo == timezone.utc and stamp <= datetime.now(timezone.utc))
    ensure(data["status"] == 200 and data["url"] == url and data["bytes"] == len(raw) <= maximum)
    ensure(data["sha256"] == sha256(raw).hexdigest())
    if url == ARCHIVE:
        ensure(data["sha256"] == PROOF)
    return data


def run(fetch=False):
    if fetch:
        STORE.mkdir(mode=0o700, exist_ok=True)
    safe(STORE, True)
    results = [record(STORE / "earnings.parquet", ARCHIVE, fetch)]
    handle = sec.collector_lock(sec.ROOT) if fetch else None
    try:
        for year, q in QUARTERS:
            path = STORE / f"{year}q{q}.zip"
            if fetch and not path.exists():
                time.sleep(0.8)
            results.append(record(path, url_for(year, q), fetch))
    finally:
        if handle is not None:
            os.close(handle)
    return results


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capture", action="store_true")
    data = run(parser.parse_args().capture)
    print(json.dumps({"files":len(data), "bytes":sum(item["bytes"] for item in data),
                      "sources":sha256("".join(item["sha256"] for item in data).encode()).hexdigest()}))
