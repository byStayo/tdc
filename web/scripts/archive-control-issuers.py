"""Verify the five immutable issuer histories for private reference checks only."""
from datetime import datetime, timezone
from importlib import import_module
import json
import sys

issuers = import_module("verify-issuer-distributions")


def archive_cash(through, close_text, as_of, calendar):
    close, cutoff = issuers.instant(close_text), issuers.instant(as_of)
    issuers.require(through == close.date().isoformat() and close < cutoff <= datetime.now(timezone.utc),
                    "Invalid comparison clock")
    # No calendar argument here. This reader must never create or fetch a file.
    reports = issuers.read_histories(through, close, cutoff)
    issuers.check_schedule(reports, through, calendar)
    result = {}
    for report in reports:
        symbol = report["fund"]
        folder = issuers.ROOT / through
        standalone = not issuers.present(folder, symbol)
        if standalone:
            folder = issuers.SECONDARY / through / symbol
        checked, totals = issuers.checked_copy(folder, symbol, through, close, cutoff, standalone)
        issuers.require(checked == report, "Issuer history changed")
        result[symbol] = [{"session": day, "amount": float(totals[day][1])} for day in sorted(totals)]
    return result


if __name__ == "__main__":
    if sys.stdout.isatty() or len(sys.argv) != 5:
        sys.exit("Use the private archive comparison command.")
    try:
        payload = archive_cash(*sys.argv[1:4], json.loads(sys.argv[4]))
        print(json.dumps(payload, allow_nan=False))
    except Exception:
        sys.exit("Missing or inconsistent issuer histories.")
