# /// script
# requires-python = ">=3.11"
# dependencies = ["pyarrow==26.0.1"]
# ///
"""Measure historical X candidate coverage in the current Community Archive export.

The latest pointer is the authorization boundary. Read it again before reporting.
There is no raw export on disk, no daily timer, no retained post or user database,
and no transfer into the independent native X labelling workflow.
"""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import io
from http.client import IncompleteRead
from urllib.error import HTTPError, URLError
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
from urllib.request import HTTPRedirectHandler, Request, build_opener

import pyarrow.compute as pc
import pyarrow.parquet as pq

BASE = "https://fabxmporizzqflnftavs.supabase.co/storage/v1/object/public/community-archive-public-export/"
HEADERS = {"User-Agent": "DailyConsensusResearch/1.0 (+https://thedailyconsensus.com)", "Accept-Encoding": "identity"}
START = datetime(2006, 3, 21, tzinfo=timezone.utc)
CAP = 3_000_000_000
CITATION = "Carvalho, F. (2024). Community Archive [Data set]. https://www.community-archive.org"


class DirectOnly(HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        raise ValueError("Unexpected archive redirect")


def require(condition):
    if not condition:
        raise ValueError("Community Archive verification failed")


def now():
    return datetime.now(timezone.utc)


def read_json(url):
    with build_opener(DirectOnly).open(Request(url, headers=HEADERS), timeout=30) as response:
        require(response.status == 200 and response.geturl() == url)
        raw = response.read(1_000_001)
        require(0 < len(raw) <= 1_000_000)
        return json.loads(raw)


def eligibility(pointer, manifest, observed):
    release = pointer["export_id"]
    require(pointer["schema_version"] == manifest["schema_version"] == "1.0.0"
            and manifest["export_id"] == release and manifest["created_at"] == pointer["created_at"]
            and manifest["publication"]["status"] == "published")
    consent = manifest["consent"]
    require(consent["snapshot_at"] == pointer["consent_snapshot_at"]
            and consent["unmatched_members"] == consent["unmatched_optouts"] == 0)
    cutoff = datetime.fromisoformat(consent["snapshot_at"])
    # The export writer serializes UTC warehouse times without an offset.
    # Never silently reinterpret another offset as UTC.
    require(cutoff.utcoffset() in (None, timedelta(0)))
    cutoff = cutoff.replace(tzinfo=timezone.utc)
    created = datetime.fromisoformat(pointer["created_at"])
    require(created.strftime("%Y-%m-%dT%H-%M-%SZ") == release)
    require(created.utcoffset() == timedelta(0) and created <= cutoff <= observed < created + timedelta(days=1))
    require(isinstance(pointer["eligible_account_ids"], list))
    permitted = set(pointer["eligible_account_ids"])
    require(len(permitted) == len(pointer["eligible_account_ids"]) == consent["eligible_accounts"]
            and all(re.fullmatch(r"[0-9]{1,24}", value) for value in permitted))
    tweets = manifest["files"]["tweets"]
    require(tweets["path"] == "tweets.parquet" and set(COLUMNS) <= set(tweets["columns"])
            and re.fullmatch(r"[0-9a-f]{64}", tweets["sha256"]) and 0 < tweets["rows"] < 50_000_000
            and 65_536 < tweets["bytes"] <= CAP and 0 < tweets["distinct_accounts"] <= len(permitted))
    return permitted, cutoff


def current():
    pointer = read_json(BASE + "latest.json")
    release = pointer["export_id"]
    require(re.fullmatch(r"20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}Z", release))
    prefix = BASE + "v1/" + release + "/"
    require(pointer["manifest_url"] == prefix + "manifest.json")
    manifest = read_json(pointer["manifest_url"])
    members, cutoff = eligibility(pointer, manifest, now())
    return release, prefix + "tweets.parquet", manifest["files"]["tweets"], members, cutoff


def interval(url, total, start, end):
    require(0 <= start < end <= total and end - start <= 32_000_000)
    request = Request(url, headers={**HEADERS, "Range": f"bytes={start}-{end - 1}"})
    for attempt in range(3):
        try:
            with build_opener(DirectOnly).open(request, timeout=60) as response:
                require(response.status == 206 and response.geturl() == url)
                require(response.headers.get("Content-Range") == f"bytes {start}-{end - 1}/{total}")
                data = response.read(end - start + 1)
                if len(data) != end - start:
                    raise ConnectionResetError()
                return data
        except HTTPError as error:
            delay = error.headers.get('Retry-After', '5')
            if attempt == 2 or error.code not in (429, 502, 503, 504) or not delay.isdecimal() or int(delay) > 60:
                raise
            time.sleep(max(int(delay), 1))
        except (TimeoutError, ConnectionResetError, IncompleteRead, URLError) as error:
            reason = error.reason if isinstance(error, URLError) else error
            if attempt == 2 or not isinstance(reason, (TimeoutError, ConnectionResetError, IncompleteRead)):
                raise
            time.sleep(4 * (attempt + 1))


def read_tail(url, size):
    trailer = interval(url, size, size - 8, size)
    length = int.from_bytes(trailer[:4], "little")
    require(trailer[4:] == b"PAR1" and 0 < length <= 4_000_000)
    return interval(url, size, size - length - 8, size - 8) + trailer


class GroupReader(io.RawIOBase):
    """Present the native offsets without caching text on disk."""
    def __init__(self, length, tail):
        super().__init__()
        self.size, self.footer = length, tail
        self.start = self.pos = 0
        self.chunk = b""

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        position = (0, self.pos, self.size)[whence] + offset
        if not 0 <= position <= self.size:
            raise ValueError("Unreadable archive page")
        self.pos = position
        return self.pos

    def read(self, n=-1):
        start = self.pos
        end = self.size if n < 0 else min(start + n, self.size)
        if end == start:
            return b""
        for base, block in ((self.size - len(self.footer), self.footer), (self.start, self.chunk), (0, b"PAR1")):
            if base <= start <= end <= base + len(block):
                self.pos = end
                return block[start - base:end - base]
        raise ValueError("Incomplete archive row group")


def open_groups(source, rows):
    archive = pq.ParquetFile(source, pre_buffer=False, page_checksum_verification=True,
                             thrift_string_size_limit=16_000_000, thrift_container_size_limit=100_000)
    meta = archive.metadata
    if meta.num_rows != rows or not 0 < meta.num_row_groups < 1024:
        raise ValueError("Parquet metadata differs from manifest")
    offsets, ends = [], []
    for index in range(meta.num_row_groups):
        group = meta.row_group(index)
        if not 0 < group.total_byte_size < 64_000_000 or not 0 < group.num_rows <= 200_000:
            raise ValueError("Unexpected archive group dimensions")
        columns = [group.column(c) for c in range(group.num_columns)]
        ends.append(max((c.dictionary_page_offset or c.data_page_offset) + c.total_compressed_size for c in columns))
        offsets.append(min(min(c.data_page_offset, c.dictionary_page_offset or c.data_page_offset) for c in columns))
    offsets.append(source.size - len(source.footer))
    if offsets[0] != 4 or not all(0 < end - start < 30_000_000 and end <= nxt for start, end, nxt in zip(offsets, ends, offsets[1:])):
        raise ValueError("Unexpected archive offsets")
    return archive, list(zip(offsets, ends))


COLUMNS = ["account_id", "tweet_id", "created_at", "full_text", "archive_upload_ids", "reply_to_tweet_id",
           "reply_to_account_id", "quoted_tweet_id", "retweeted_tweet_id"]
TOPICS = (r"(?i)(?:\$(?:SPY|SPX|QQQ|NDX|IWM|RUT|DIA|DJI|TLT)\b|\bS\s*(?:&|&amp;)\s*P\s*500\b|"
          r"\bNASDAQ[\s‐‑-]*100\b|\bRUSSELL\s*2000\b|\bDOW\s+JONES\b)")


def screen(archive, group_id):
    table = archive.read_row_group(group_id, columns=COLUMNS, use_threads=False)
    if table.num_rows != archive.metadata.row_group(group_id).num_rows:
        raise ValueError("Missing rows")
    original = pc.greater(pc.list_value_length(table["archive_upload_ids"]), 0)
    for column in COLUMNS[5:]:
        original = pc.and_(original, pc.is_null(table[column]))
    original_count = pc.sum(original).as_py()
    keep = pc.and_(original, pc.match_substring_regex(table["full_text"], TOPICS))
    rows = table.select(COLUMNS[:4]).filter(keep)
    return original_count, rows.to_pylist()


def ranges(groups, size, tail):
    """Hash every byte in order, including unselected indexes between groups."""
    pos = 0
    for i, (start, end) in enumerate(groups):
        require(pos <= start < end <= size - tail and end - start <= 32_000_000)
        while start - pos > 32_000_000:
            yield pos, pos + 32_000_000, None
            pos += 32_000_000
        if end - pos > 32_000_000:
            yield pos, start, None
            pos = start
        yield pos, end, i
        pos = end
    while pos < size - tail:
        end = min(pos + 32_000_000, size - tail)
        yield pos, end, None
        pos = end


def scan(snapshot):
    _, url, file, members, cutoff = snapshot
    size = file["bytes"]
    source = GroupReader(size, read_tail(url, size))
    archive, spans = open_groups(source, file["rows"])
    require(archive.schema_arrow.names == file["columns"])
    fingerprint = hashlib.sha256()
    salt = secrets.token_bytes(32)
    hits = []
    scanned = 0
    for start, end, i in ranges(spans, size, len(source.footer)):
        source.start, source.chunk = start, interval(url, size, start, end)
        if start == 0:
            require(source.chunk[:4] == b"PAR1")
        fingerprint.update(source.chunk)
        if i is not None:
            _, matches = screen(archive, i)
            scanned += archive.metadata.row_group(i).num_rows
            for row in matches:
                author, post = row["account_id"], row["tweet_id"]
                if author not in members or not START <= row["created_at"] < cutoff:
                    continue
                require(re.fullmatch(r"[0-9]{1,24}", post))
                hits.append({"author": hmac.digest(salt, author.encode(), "sha256").hex(),
                             "id": post, "at": int(row["created_at"].timestamp() * 1000), "text": row["full_text"]})
                require(len(hits) <= 50_000)
            if (i + 1) % 50 == 0:
                print(f"Checked {i+1} of {len(spans)} groups", file=sys.stderr, flush=True)
        source.chunk = b""
        time.sleep(0.16)
    fingerprint.update(source.footer)
    require(fingerprint.hexdigest() == file["sha256"] and scanned == file["rows"])
    # Old or superseded releases may no longer reflect an author's opt-out.
    require(snapshot == current())
    packet = json.dumps({"rows": hits, "through": int(cutoff.timestamp() * 1000)}, ensure_ascii=False).encode()
    require(len(packet) <= 32_000_000)
    cmd = ["node", "--experimental-strip-types", str(Path(__file__).with_name("check-community-archive.ts")), "--private-pipe"]
    result = subprocess.run(cmd, input=packet, capture_output=True, timeout=180)
    require(result.returncode == 0 and len(result.stdout) <= 4096)
    return json.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--measure", action="store_true", help="Read the full current export once, up to 3 GB")
    args = parser.parse_args()
    os.umask(0o077)
    snapshot = current()
    release, _, file, _, cutoff = snapshot
    report = {"export": release, "citation": CITATION, "accessed": now().date().isoformat(),
              "cutoff": cutoff.isoformat(), "manifestRows": file["rows"], "bytes": file["bytes"],
              "coverage": None, "approvedForModel": False, "labelsAdded": 0}
    if args.measure:
        report["coverage"] = scan(snapshot)
        report["sha256"] = file["sha256"]
    print(json.dumps(report))


if __name__ == "__main__":
    try:
        main()
    except Exception as failure:
        # Do not print message content, account identifiers or parser excerpts.
        sys.exit(f"Archive check incomplete ({type(failure).__name__}). No sample admitted.")
