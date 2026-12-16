"""FirstRate observations between 04:00 and 09:30 Eastern, from an existing private ZIP only."""
from csv import reader
from datetime import datetime, timezone
from decimal import Decimal
from email.utils import parsedate_to_datetime
from io import BytesIO, StringIO
from pathlib import Path
import re
import runpy
from zipfile import ZipFile
from zoneinfo import ZoneInfo

FR = runpy.run_path(str(Path(__file__).with_name("collect-firstrate-inputs.py")))
NY = ZoneInfo("America/New_York")


def load_minutes(payload, interval):
    table = reader(StringIO(payload.decode("utf-8-sig")), strict=True)
    if interval not in (1, 5) or tuple(next(table, [])) != FR["HEADERS"]:
        raise ValueError("Unexpected minute columns or interval")
    prior = ""
    mornings = {}
    for row in table:
        if len(row) != 6 or row[0] <= prior or not re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d:00", row[0]):
            raise ValueError("Ambiguous minute clock")
        stamp = datetime.fromisoformat(row[0])
        prior = row[0]
        position = stamp.hour * 60 + stamp.minute
        if position % interval:
            raise ValueError("Unexpected minute alignment")
        if not 240 <= position < 570:
            continue
        if (not all(re.fullmatch(r"(?:0|[1-9]\d{0,5})(?:\.\d{1,9})?", x) for x in row[1:5]) or
                not re.fullmatch(r"[1-9]\d{0,12}", row[5])):
            raise ValueError("Malformed trade or zero volume")
        opening, high, low, close = map(Decimal, row[1:5])
        if not 0 < low <= min(opening, close) <= max(opening, close) <= high:
            raise ValueError("Impossible trade range")
        mornings.setdefault(row[0][:10], {})[position] = (opening, high, low, close, int(row[5]))
    return mornings


def verify_five(minutes, native):
    derived = {}
    for minute, value in minutes.items():
        bucket = minute - minute % 5
        first, high, low, _, volume = derived.get(bucket, (*value[:4], 0))
        derived[bucket] = (first, max(high, value[1]), min(low, value[2]), value[3], volume + value[4])
    if len(native) < 2 or native != derived:
        raise ValueError("Unreconciled five-minute premarket data")


def first_rate_sessions(root, symbol, through, close):
    """Verify the delivered dates and reconcile each morning without filling an empty minute."""
    if symbol not in FR["EQUITY_SAMPLES"] or close.astimezone(NY).date().isoformat() != through:
        raise ValueError("Unknown fund or date")
    folder = Path(root) / ".consensus/private-firstrate/captures" / through
    for path in [folder, folder.parent, folder.parent.parent]:
        if path.is_symlink() or not path.is_dir() or path.stat().st_mode & 0o077:
            raise ValueError("Unverified FirstRate directory")
    raw, meta, rows = FR["capture"](folder, "sample-" + symbol, FR["STORAGE"] + "frd_sample_etf_" + symbol + ".zip",
                                    FR["SAMPLE_SIZE"], True, through, close)
    if datetime.fromisoformat(meta["capturedAt"].replace("Z", "+00:00")) > datetime.now(timezone.utc):
        raise ValueError("Future receipt")
    with ZipFile(BytesIO(raw)) as z:
        readme = z.read("_readme_documentation.txt").decode("utf-8-sig").lower()
        if not all(s in readme for s in ("timezone is us eastern time", "times with zero volume are omitted",
                                         "timestamps run from the start of the period")):
            raise ValueError("Unknown intraday clock")
        grids = []
        for interval in [1, 5]:
            entry = z.getinfo(f"{symbol}_{interval}min_sample.csv")
            if not 0 < entry.file_size <= 3_000_000:
                raise ValueError("Unexpected archive member size")
            grids.append(load_minutes(z.read(entry), interval))
    minutes, native = grids
    calendar = [row["session"] for row in rows]
    if list(minutes) != calendar or list(native) != calendar:
        raise ValueError("Minute and daily calendars differ")
    for day in calendar:
        verify_five(minutes[day], native[day])
    return minutes, {"sha256": meta["sha256"], "retrievedAt": meta["capturedAt"],
                    "vintageAt": FR["utc"](parsedate_to_datetime(meta["lastModified"]))}


def observed(bars):
    """Keep the exact endpoints on the original path. Restrict this to a late first print."""
    from decimal import ROUND_HALF_UP
    if len(bars) < 2 or 240 in bars or 569 not in bars:
        return None
    first, last = min(bars), max(bars)
    change = 100 * (bars[last][3] / bars[first][0] - 1)
    return [float(change.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)) or 0, first, last, len(bars)]


def main(argv):
    import json
    if len(argv) != 4:
        raise ValueError("Supply one fund, a completed session and the exchange close")
    _, fund, day, bell = argv
    close = datetime.fromisoformat(bell.replace("Z", "+00:00"))
    if (not re.fullmatch(r"\d{4}-\d\d-\d\d", day) or close.tzinfo is None or
            close.astimezone(NY).strftime("%H:%M:%S") not in ("13:00:00", "16:00:00")):
        raise ValueError("Invalid exchange date or bell")
    sessions, stamp = first_rate_sessions(Path.cwd(), fund, day, close)
    values = observed(sessions[day])
    print(json.dumps({**stamp, "values": values} if values else None))


if __name__ == "__main__":
    import sys
    main(sys.argv)
