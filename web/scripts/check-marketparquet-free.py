# /// script
# requires-python = ">=3.11"
# dependencies = ["duckdb==1.4.4"]
# ///
"""One 28-session registered free sample test. No price ledger or production access."""
from datetime import datetime, timezone
from decimal import Decimal
import json
import os
from pathlib import Path
import re
import runpy
import sys

SCRIPTS = Path(__file__).resolve().parent
TEST = runpy.run_path(str(SCRIPTS / "compare-marketparquet-samples.py"))
DAYS = TEST["DAYS"]


def sample_window(raw):
    if not isinstance(raw, bytes) or not 0 < len(raw) <= 128_000:
        raise ValueError("Missing account evidence")
    info = json.loads(raw)
    if info.get("plan") not in ("free", "sample"):
        raise ValueError("Requires an explicit free or sample plan")
    matches = [a for a in info["assets"] if a.get("asset_type") == "etf_daily"]
    if len(matches) != 1:
        raise ValueError("Missing daily ETF sample")
    asset = matches[0]
    if asset.get("access") in ("none", "full", "locked", "paid"):
        raise ValueError("Not a registered free sample")
    for field in ("earliest_date", "latest_date"):
        if field in asset:
            value = asset[field]
            if (datetime.strptime(value, "%Y-%m-%d").date().isoformat() != value or
                    (field == "earliest_date" and value > DAYS[0]) or
                    (field == "latest_date" and value < DAYS[-1])):
                raise ValueError("ETF sample does not cover the test")


def collect(key, api):
    if not re.fullmatch(r"bt_[A-Za-z0-9_-]+", key):
        raise ValueError("Invalid private sample key")
    sample_window(api["read"](api["ORIGIN"] + "/api/v1/assets", key))
    rows = []
    # At most 29 API calls, below the documented free allowance of 60/min.
    # Start from scratch so every control uses exactly the same collection.
    for day in DAYS:
        row = api["fetch_session"](day, key)
        if row.get("httpStatus") is not None or row.get("session") != day or row.get("download", {}).get(
                "source") != api["ORIGIN"] + "/api/v1/download/etf_daily/" + day:
            raise ValueError("Incomplete registered sample")
        rows.append({"session": day, "sha256": row["sha256"],
                     "bars": {s: {k: Decimal(str(n)) for k, n in bar.items()} for s, bar in row["bars"].items()}})
    return rows


def main():
    if len(sys.argv) != 1:
        raise SystemExit("No options accepted. Use the separate private sample key.")
    key = os.environ.get("MARKETPARQUET_SAMPLE_API_KEY")
    if not key:
        print(json.dumps({"status": "needs_registered_sample_key", "requests": 0, "paid": False, "writes": 0}))
        return 2
    # The licensed collector is reused solely as a Parquet decoder and
    # authorized transport. Never read a paid key or invoke its entry point.
    stage = "account or delivery"
    try:
        api = runpy.run_path(str(SCRIPTS / "collect-marketparquet.py"))
        rows = collect(key, api)
        stage = "independent source replay"
        results = TEST["review"](rows)
        if results["missing"] or not results["shortSessionInSample"] or results["sessions"] != 28:
            raise ValueError("Incomplete registered sample")
        print(json.dumps({"status": "checked", "paid": False, "writes": 0, "checkedAt": datetime.now(
            timezone.utc).isoformat(), "result": results}))
        return 0
    except Exception as error:
        # Transport exceptions and signed object URLs are private.
        print(json.dumps({"status": "withheld", "stage": stage, "kind": type(error).__name__,
                          "paid": False, "writes": 0}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
