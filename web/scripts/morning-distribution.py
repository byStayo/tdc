"""Private ex-date evidence for the 04:00–07:00 comparison only.

The caller passes no prices or credentials. Return cash only through the
local reader's pipe. Never make an opening receipt a post-close receipt.
"""
from datetime import date, datetime, time, timezone
from importlib import import_module
import json
import os
from pathlib import Path
import stat
import sys
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo

issuer = import_module("verify-issuer-distributions")
require = issuer.require
NY = ZoneInfo("America/New_York")
BASE = issuer.SECONDARY / "morning-v1"


def folders(root, ex, create):
    path = root / ex
    for item in (root.parent.parent, root.parent, root, path):
        if create:
            item.mkdir(exist_ok=True, mode=0o700)
        meta = item.lstat()
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == os.getuid()
                and (not (meta.st_mode & 0o022) if item == root.parent.parent else
                     stat.S_IMODE(meta.st_mode) == 0o700), "Private directory required")
    return path


def verify(folder, symbol, ex, payable, cutoff):
    start = datetime.combine(date.fromisoformat(ex), time.min, NY)
    require(start < cutoff < start.replace(hour=9, minute=30), "Not before the bell")
    meta = folder.lstat()
    require(stat.S_ISDIR(meta.st_mode) and stat.S_IMODE(meta.st_mode) == 0o700
            and meta.st_uid == os.getuid(), "Private distribution folder required")
    _, totals, receipt = issuer.read_checked_copy(folder, symbol, ex, start, cutoff, True)
    require(ex in totals and totals[ex][0] == payable, "No confirmed payment for this ex-date")
    return dict(fund=symbol, session=ex, pay=payable, gross=format(totals[ex][1], "f"),
                retrievedAt=receipt["capturedAt"], sha256=receipt["sha256"])


def read(root, symbol, ex, pay, mode, at):
    require(symbol in issuer.SYMBOLS and mode in ("capture", "read"), "Invalid opening request")
    require(date.fromisoformat(ex).isoformat() == ex and date.fromisoformat(pay).isoformat() == pay
            and ex <= pay, "Invalid payment dates")
    now = datetime.now(timezone.utc)
    capture = mode == "capture"
    if capture:
        require(at == "-" and now.astimezone(NY).date().isoformat() == ex
                and now.astimezone(NY).time() < time(9, 30), "Capture outside session")
    else:
        require(issuer.instant(at) <= now, "Future cutoff")
    try:
        parent = folders(root, ex, capture)
    except FileNotFoundError:
        if not capture:
            return None
        raise
    target = parent / symbol
    if not os.path.lexists(target):
        if not capture:
            return None
        # A lagging issuer must never consume the single final receipt.
        with TemporaryDirectory(dir=parent, prefix=".pending-") as trial:
            issuer.capture_issuer(symbol, Path(trial))
            folder = Path(trial) / symbol
            verify(folder, symbol, ex, pay, datetime.now(timezone.utc))
            folder.rename(target)
    cutoff = datetime.now(timezone.utc) if capture else issuer.instant(at)
    return verify(target, symbol, ex, pay, cutoff)


if __name__ == "__main__":
    try:
        os.umask(0o077)
        require(len(sys.argv) == 6 and not sys.stdout.isatty(), "Local reader only")
        result = read(BASE, *sys.argv[1:])
        # Collection only needs confirmation. The cash value never enters
        # the collector report, a command argument or a published artifact.
        if sys.argv[4] == "capture":
            result.pop("gross")
        print(json.dumps(result, separators=(",", ":")))
    except Exception:
        sys.exit("Check the issuer dates, components and opening receipt.")
