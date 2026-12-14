"""Weekday transport for the registered five-fund SEC filing check.

Use the original SEC reader, pacing, inventory selection and immutable filing
receipts. A slow read may restart once. Never retry a source mismatch, extend
a provider's own HTTP retry loop or choose an older accession to fill a gap.
"""
import importlib.util
import json
import os
import sys
import time
from datetime import datetime, timezone
from http.client import IncompleteRead
from pathlib import Path
from urllib.error import HTTPError, URLError
from xml.etree.ElementTree import ParseError


def load_collector():
    spec = importlib.util.spec_from_file_location(
        "tdc_weekday_sec_source", Path(__file__).with_name("collect-sec-etf-flows.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


class WeekdayReader:
    """Allow two additional interrupted reads across all five funds."""

    def __init__(self, source, wait=time.sleep):
        self.source = source
        self.wait = wait
        self.retries = 0
        self.recovered = 0

    def get(self, url, limit):
        try:
            return self.source.get(url, limit)
        except (TimeoutError, ConnectionResetError, IncompleteRead, URLError) as error:
            if isinstance(error, HTTPError) or self.retries >= 2:
                raise
            if isinstance(error, URLError) and not isinstance(error.reason, (TimeoutError, ConnectionResetError)):
                raise
        self.retries += 1
        self.wait(2)
        # The first read, including any partial response, cannot enter storage.
        data = self.source.get(url, limit)
        self.recovered += 1
        return data


def check_latest(collector, reader, inventories=None):
    # A separate annual review can reuse these exact submission lists.
    if inventories is None:
        inventories = {}
    funds, held = {}, {}
    lock = None
    old_umask = os.umask(0o077)
    try:
        collector.private_dir(collector.ROOT)
        lock = collector.collector_lock(collector.ROOT)
        for symbol in collector.FUNDS:
            try:
                accession, reference = collector.latest_from_sec(reader, symbol, inventories)
                row = collector.collect_filing(collector.ROOT, symbol, accession, reader.get,
                                               lambda: datetime.now(timezone.utc), reference)
                if row["accession"] != accession or row["symbol"] != symbol:
                    raise ValueError("Wrong fund or accession")
                funds[symbol] = accession
            except (OSError, IncompleteRead, ValueError, KeyError, ParseError) as error:
                held[symbol] = type(error).__name__
    except (OSError, ValueError) as error:
        held["collection"] = type(error).__name__
    finally:
        if lock is not None:
            os.close(lock)
        os.umask(old_umask)
    complete = not held and set(funds) == {"SPY", "QQQ", "IWM", "DIA", "TLT"}
    return {"status": "verified" if complete else "incomplete", "funds": funds, "withheld": held,
            "retries": reader.retries, "recovered": reader.recovered}


if __name__ == "__main__":
    if sys.argv[1:] != ["--collect-latest", "--summary"]:
        sys.exit("Expected --collect-latest --summary")
    sec = load_collector()
    inventories = {}
    summary = check_latest(sec, WeekdayReader(sec.SecReader()), inventories)
    if summary["status"] == "verified":
        from sec_authorized_participants import scheduled_check
        summary["participants"] = scheduled_check(inventories)
    print(json.dumps(summary, sort_keys=True))
    sys.exit(int(summary["status"] != "verified"))
