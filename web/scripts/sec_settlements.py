"""Validate the SEC CNS balance files without consuming any reported price."""
import calendar
import datetime as dt
import hashlib
import io
import json
import os
import re
import statistics
from collections import Counter
from email.utils import parsedate_to_datetime
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED
from zoneinfo import ZoneInfo

from manager_funds import SECURITIES, require

SEC = "https://www.sec.gov"
INDEX = SEC + "/data-research/sec-markets-data/fails-deliver-data"
HEADER = b"SETTLEMENT DATE|CUSIP|SYMBOL|QUANTITY (FAILS)|DESCRIPTION|PRICE"
IDS = {k.encode(): v[0].encode() for k, v in SECURITIES.items()}
FUNDS = tuple(IDS.values())
NY = ZoneInfo("America/New_York")
MAX_ZIP = 4_000_000
# Settlement only, independently checked against the SEC's whole-market coverage.
# See docs/SEC_SETTLEMENT_OPERATIONS.md. Jan 9 2025 was open for settlement.
CLOSED = {
    2021: "0101 0118 0215 0402 0531 0705 0906 1011 1111 1125 1224",
    2022: "0117 0221 0415 0530 0620 0704 0905 1010 1111 1124 1226",
    2023: "0102 0116 0220 0407 0529 0619 0704 0904 1009 1123 1225",
    2024: "0101 0115 0219 0329 0527 0619 0704 0902 1014 1111 1128 1225",
    2025: "0101 0120 0217 0418 0526 0619 0704 0901 1013 1111 1127 1225",
    2026: "0101 0119 0216 0403 0525 0619 0703 0907 1012 1111 1126 1225",
}


def periods(year, through):
    keys = []
    for y in range(year, int(through[:4]) + 1):
        for month in range(1, 13):
            for half in "ab":
                key = f"{y}{month:02d}{half}"
                keys.append(key)
                if key == through:
                    return keys
    raise ValueError("Invalid settlement range")


def half(key):
    require(re.fullmatch(r"20\d\d(0[1-9]|1[0-2])[ab]", key), "Invalid SEC half")
    y, m = int(key[:4]), int(key[4:6])
    require(y in CLOSED, "Review the DTC settlement calendar")
    end = dt.date(y, m, calendar.monthrange(y, m)[1])
    first = key.endswith("a")
    nominal = end if first else end + dt.timedelta(days=15)
    days = [dt.date(y, m, d) for d in (range(1, 15) if first else range(15, end.day + 1))]
    settlement = [day for day in days if day.weekday() < 5 and day.strftime("%m%d") not in CLOSED[y].split()]
    require(len(settlement) >= 7, "Too few scheduled settlement dates")
    return settlement, nominal


def url(key):
    half(key)
    # The public index has three alternate paths in the frozen prelaunch window.
    path = "other/" if key in {"202308b", "202605a", "202605b"} else ""
    suffix = "_0" if key == "202308b" else ""
    return f"{SEC}/files/data/{path}fails-deliver-data/cnsfails{key}{suffix}.zip"


def member(key, data):
    require(0 < len(data) <= MAX_ZIP and data.startswith(b"PK\x03\x04"), "Invalid archive")
    with ZipFile(io.BytesIO(data)) as z:
        entries = z.infolist()
        require(len(entries) == 1, "Expected one SEC member")
        item = entries[0]
        allowed = [f"cnsfails{key}.txt", f"cnsfails{key}"]
        if key == "202204b":
            allowed.append("SEC Failed To Deliver April 2022 second half.txt")
        require(item.orig_filename in allowed and item.compress_type in (ZIP_DEFLATED, ZIP_STORED)
                and not (item.flag_bits & 1) and 0 < item.file_size <= 16_000_000,
                f"Unexpected SEC member for {key}")
        # Never extract to disk. Reading the complete single member validates its CRC.
        return z.read(item).splitlines(), dt.date(*item.date_time[:3])


def balances(key, lines, dates):
    require(len(lines) >= 4 and lines[0] == HEADER, "Unrecognized SEC header")
    count = len(lines) - 3
    require(lines[-2] == f"Trailer record count {count}".encode(), "SEC row total mismatch")
    symbols = {fund: {} for fund in FUNDS}
    by_day = Counter()
    total = 0
    for line in lines[1:-2]:
        fields = line.split(b"|", 4)
        if len(fields) != 5 or b"|" not in fields[4] or not fields[3].isdigit() or len(fields[3]) > 14:
            raise ValueError(f"Invalid settlement row in {key}")
        # Some unrelated descriptions contain a pipe. Read only the four leading fields.
        day, identifier, fund, quantity, _ = fields
        by_day[day] += 1
        qty = int(quantity)
        total += qty
        if identifier not in IDS and fund not in symbols:
            continue
        require(IDS.get(identifier) == fund and day not in symbols[fund] and qty > 0,
                f"Unverified or duplicate fund in {key}")
        symbols[fund][day] = qty
    require(lines[-1] == f"Trailer total quantity of shares {total}".encode(), "SEC share total mismatch")
    days = [d.strftime("%Y%m%d").encode() for d in dates]
    require(sorted(by_day) == days and min(by_day.values()) >= 1000,
            f"Check complete settlement calendar for {key}")
    result = {}
    for ticker, records in symbols.items():
        # The SEC omits zero balances after 2008-09-16, only on complete settlement dates.
        series = [records.get(day, 0) for day in days]
        result[ticker.decode()] = {"shares": series, "median": statistics.median(series)}
    return result, count


def decode(key, data, stamp):
    dates, nominal = half(key)
    digest = hashlib.sha256(data).hexdigest()
    require(stamp["source"] == url(key) and digest == stamp["sha256"], f"Unpinned original for {key}")
    received = dt.datetime.fromisoformat(stamp["retrievedAt"])
    modified = parsedate_to_datetime(stamp["lastModified"])
    sent = parsedate_to_datetime(stamp["sent"])
    lines, made = member(key, data)
    require(received.tzinfo and modified.tzinfo and sent.tzinfo
            and modified <= sent <= received + dt.timedelta(minutes=2)
            and received <= dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=2),
            f"Invalid receipt times for {key}")
    changed = modified.astimezone(NY).date()
    require(dates[-1] <= min(changed, made) <= max(changed, made) <= received.astimezone(NY).date() + dt.timedelta(days=1),
            f"Inconsistent settlement vintage for {key}")
    result, count = balances(key, lines, dates)
    return {"key": key, "sha256": digest, "source": stamp["source"], "retrievedAt": received.isoformat(),
            "lastModified": modified.isoformat(), "memberDate": made.isoformat(), "nominal": nominal.isoformat(),
            "availableEstimate": max(changed, made, nominal).isoformat(), "records": count,
            "dates": [d.isoformat() for d in dates], "funds": result}


def read_original(directory: Path, key):
    half(key)
    source = directory / (key + ".zip")
    stamp = directory / (key + ".zip.json")
    for path, cap in [(source, MAX_ZIP), (stamp, 4096)]:
        require(path.is_file() and not path.is_symlink() and path.stat().st_uid == os.getuid()
                and not path.stat().st_mode & 0o077 and 0 < path.stat().st_size <= cap,
                f"Missing or unverified private SEC original for {key}")
    return decode(key, source.read_bytes(), json.loads(stamp.read_bytes()))

def listed(body):
    import urllib.parse as up
    keys = {}
    for path, key in re.findall(
        r'href="(/files/data/(?:other/)?fails-deliver-data/cnsfails(\d{6}[ab])(?:_0)?\.zip)"',
        body.decode("utf8"),
    ):
        if key < "202101a":
            continue
        require(up.urljoin(SEC, path) == url(key) and key not in keys, "Unexpected SEC link or duplicate")
        keys[key] = url(key)
    require(keys, "Missing SEC settlement index")
    return keys


def exact(link, limit):
    import time
    import urllib.request as http
    class Direct(http.HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None

    time.sleep(1)
    req = http.Request(link, headers={"User-Agent": "DailyConsensusResearch/1.0 (+https://thedailyconsensus.com)"})
    with http.build_opener(Direct).open(req, timeout=18) as response:
        body = response.read(limit + 1)
        require(response.status == 200 and response.url == link and len(body) <= limit, "Incomplete SEC response")
        header = {"source": link, "retrievedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds"),
                  "lastModified": response.headers.get("Last-Modified"), "sent": response.headers.get("Date"),
                  "sha256": hashlib.sha256(body).hexdigest()}
        return body, header


def save_once(path, data):
    from tempfile import TemporaryDirectory
    if path.exists():
        require(path.read_bytes() == data, f"Retained evidence differs for {path.name}")
        return
    with TemporaryDirectory(dir=path.parent) as tmp:
        src = Path(tmp) / "part"
        src.write_bytes(data)
        src.chmod(0o600)
        os.link(src, path)


def collect(directory, historical, online):
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if online:
        body, header = exact(INDEX, 2_000_000)
        links = listed(body)
        name = f"index-{header['sha256']}.html"
        save_once(directory / name, body)
        if not (directory / (name + ".json")).exists():
            save_once(directory / (name + ".json"), json.dumps(header).encode())
    else:
        require(historical, "Current settlement inputs require the SEC index")
        links = {}
    keys = periods(2021, "202610a" if historical else max(links))
    if not historical:
        keys = keys[-2:]
    require(not online or set(keys) <= set(links), "Incomplete SEC settlement index")
    result = []
    for key in keys:
        path = directory / (key + ".zip")
        receipt = directory / (key + ".zip.json")
        if online and not path.exists() and not receipt.exists():
            data, stamp = exact(links[key], MAX_ZIP)
            record = decode(key, data, stamp)
            save_once(path, data)
            save_once(receipt, json.dumps(stamp).encode())
        else:
            record = read_original(directory, key)
            if online and not historical:
                # Recheck the bytes of both live inputs before treating the view as current.
                data, stamp = exact(links[key], MAX_ZIP)
                other = decode(key, data, stamp)
                require(all(other[k] == record[k] for k in ("sha256", "lastModified", "availableEstimate")),
                        f"SEC revised {key}, review the new vintage separately")
        result.append(record)
    if not historical:
        today = dt.datetime.now(NY).date()
        require(len(result) == 2 and all(x["availableEstimate"] <= today.isoformat() for x in result)
                and (today - dt.date.fromisoformat(result[-1]["dates"][-1])).days <= 45,
                "Settlement comparison stale or not yet available")
    return result


if __name__ == "__main__":
    import argparse
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["offline", "collect", "latest"])
    args = parser.parse_args()
    folder = Path(__file__).resolve().parents[1] / ".consensus/private-research/sec-failures-v1"
    rows = collect(folder, args.mode != "latest", args.mode != "offline")
    print(json.dumps(rows, separators=(",", ":")))
