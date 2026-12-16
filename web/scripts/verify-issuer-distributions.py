"""Replay local issuer distributions without using or printing prices or amounts.

Independently add up the native components with decimal arithmetic. Require
the same ex-dates and totals as the price adapter. Do not infer anything
from a prospective payment or add a distribution on the payable date.
"""
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from hashlib import sha256
import html
import json
import os
from pathlib import Path
import re
from stat import S_IMODE
from tempfile import TemporaryDirectory
from importlib import import_module
import sys

from issuer_corporate_actions import ISSUERS, SYMBOLS, issuer_cash

ROOT = Path(__file__).resolve().parents[1] / ".consensus" / "private-firstrate" / "captures"
SECONDARY = ROOT.parent.parent / "private-issuer-dates"
downloader = import_module("capture-kibot-issuer")
official_response = downloader.official_response
capture_issuer = downloader.capture_issuer
MIN_DAY = "2026-01-01"


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def instant(s):
    if isinstance(s, str) and s.endswith("+00:00"):
        s = s[:-6] + "Z"
    require(isinstance(s, str) and s.endswith("Z"), "UTC capture required")
    value = datetime.fromisoformat(s[:-1] + "+00:00")
    require(value.isoformat(timespec="milliseconds").replace("+00:00", "Z") == s, "Invalid clock")
    return value


def local(path, limit):
    info = path.lstat()
    require(path.is_file() and not path.is_symlink() and info.st_uid == os.getuid()
            and S_IMODE(info.st_mode) == 0o600 and 0 < info.st_size <= limit, "Issuer receipt unavailable")
    return path.read_bytes()


def checked_object(pairs):
    require(len(pairs) == len(dict(pairs)), "Repeated issuer field")
    return dict(pairs)


def numeric(value, absent):
    if value in absent:
        return Decimal(0)
    require(type(value) in (str, Decimal, int) and re.fullmatch(r"[0-9]+(?:\.[0-9]{1,12})?", str(value)),
            "Invalid component")
    return Decimal(value)


def dates(raw, code):
    result = datetime.strptime(str(raw), code).date()
    require(result.strftime(code) == str(raw), "Invalid distribution date")
    return result.isoformat()


def blackrock(payload, since=MIN_DAY):
    data = html.unescape(payload.decode())
    names = ("exDate", "recordDate", "payableDate", "totalDistribution", "incomeAmount",
             "shortTermCapitalGain", "longTermCapitalGain", "returnOnCapital")
    parts = []
    for name in names:
        marker = f'"{name}":{{"name":"{name}","fullName":"performance.distributions.table.{name}"'
        require(data.count(marker) == 1, "Missing or ambiguous distribution column")
        start = data.index(marker) + len(name) + 3
        cell, _ = json.JSONDecoder(parse_float=Decimal, object_pairs_hook=checked_object).raw_decode(data[start:])
        require(isinstance(cell["value"], list), "Invalid issuer column")
        parts.append(cell["value"])
    require(len({len(column) for column in parts}) == 1, "Shifted distribution entries")
    for ex, record, pay, total, *values in zip(*parts):
        if str(ex)[:4] < since[:4]:
            continue
        ex_day = dates(ex, "%Y%m%d")
        if ex_day < since:
            continue
        yield (ex_day, dates(record, "%Y%m%d"), dates(pay, "%Y%m%d"),
               numeric(total, ()), [numeric(p, ()) for p in values])


def rows(symbol, payload, since=MIN_DAY):
    if symbol in ("TLT", "IWM"):
        yield from blackrock(payload, since)
        return
    source = json.loads(payload, object_pairs_hook=checked_object, parse_float=Decimal)
    if symbol == "QQQ":
        require((source["cusip"], source["currencyCode"]) == ("46090E103", "USD"), "Wrong Invesco series")
        for item in source["distributions"]:
            if item["exDate"] < since:
                continue
            keys = ("ordinaryIncomeDistribution", "shortTermCapitalGainsDistribution",
                    "longTermCapitalGainsDistribution", "returnOfCapitalDistribution", "liquidationDistribution")
            yield (dates(item["exDate"], "%Y-%m-%d"), dates(item["recordDate"], "%Y-%m-%d"),
                   dates(item["payDate"], "%Y-%m-%d"), numeric(item["distributionAmountPerUnit"], ()),
                   [numeric(item[k], (None,)) for k in keys])
        return
    require(symbol in ("DIA", "SPY"), "Unrecognized issuer")
    for item in source:
        ex = dates(item["exDate"], "%m/%d/%Y")
        if ex < since:
            continue
        split = [numeric(item[k], ("-", "", None)) for k in ("dividend", "shortTeamCapital", "longTeamCapital")]
        yield (ex, dates(item["recordDate"], "%m/%d/%Y"), dates(item["payableDate"], "%m/%d/%Y"),
               sum(split), split)


def reconcile(events, delivered, through):
    # The price adapter may convert cent fractions to binary floats. This
    # tolerance is only for conversion, well below an issuer's last decimal.
    native = {}
    for ex, record, pay, total, components in events:
        require(ex == record and pay >= ex and ex not in native, "Issuer date mismatch")
        require(total > 0 and total == sum(components), "Distribution components disagree")
        native[ex] = (pay, total)
    require(len(native) == len(delivered) > 0, "Changed distribution count")
    seen = set()
    for event in delivered:
        ex, amount = event["session"], Decimal(str(event["amount"]))
        require(ex not in seen and ex in native and amount.is_finite() and
                abs(amount - native[ex][1]) <= Decimal("0.000000000001"), "Ex-date or gross amount mismatch")
        seen.add(ex)
    return [{"ex": ex, "pay": native[ex][0]} for ex in sorted(seen) if ex <= through]


def read_checked_copy(folder, symbol, through, close, cutoff, standalone=False):
    """Return dates and exact past cash totals for a local comparison only."""
    require(folder.is_dir() and not folder.is_symlink(), "Missing issuer directory")
    file = folder / ("issuer-" + symbol)
    label = json.loads(local(file.with_suffix(".json"), 4000), object_pairs_hook=checked_object)
    raw = local(file.with_suffix(".bin"), 4_000_000)
    require(label["url"] == ISSUERS[symbol] and label["sha256"] == sha256(raw).hexdigest(), "Issuer source changed")
    require(close < instant(label["capturedAt"]) <= cutoff, "Issuer filing clock mismatch")
    if standalone or "responseUrl" in label:
        require(official_response(symbol, label["responseUrl"]), "Unexpected issuer response address")
    native = list(rows(symbol, raw))
    posted = reconcile(native, issuer_cash(symbol, raw, MIN_DAY)["cash"], through)
    return ({"fund": symbol, "dates": posted},
            {ex: (pay, amount) for ex, _, pay, amount, _ in native if ex <= through}, label)


def checked_copy(folder, symbol, through, close, cutoff, standalone=False):
    return read_checked_copy(folder, symbol, through, close, cutoff, standalone)[:2]


def review(folder, symbol, through, close, cutoff):
    return checked_copy(folder, symbol, through, close, cutoff)[0]


def present(folder, symbol):
    # Even a single half of a receipt is an existing original that must pass.
    return any(os.path.lexists(folder / f"issuer-{symbol}.{ext}") for ext in ("bin", "json"))


def read_pair(folder, secondary, symbol, through, close, cutoff):
    result = []
    if present(folder, symbol):
        result.append(checked_copy(folder, symbol, through, close, cutoff))
    if os.path.lexists(secondary / symbol):
        result.append(checked_copy(secondary / symbol, symbol, through, close, cutoff, True))
    require(result and all(check == result[0] for check in result), "Missing or conflicting issuer evidence")
    return result[0][0]


def check_schedule(reports, through, calendar):
    posted = {(r["fund"], d["ex"], d["pay"]) for r in reports for d in r["dates"] if d["ex"] >= "2026-10-01"}
    due = {(fund, ex, pay) for fund, ex, pay, optional in calendar if ex <= through and not optional}
    allowed = {(fund, ex, pay) for fund, ex, pay, _ in calendar if ex <= through}
    require(due <= posted <= allowed, "Unconfirmed ex-date or payment")


def tlt_observation(base, through, close_text, as_of, calendar):
    """Private pipe for the closing comparison only. Keep the original issuer
    clock and bytes stable when FirstRate's independent download arrives later.
    """
    close, cutoff = instant(close_text), instant(as_of)
    now = datetime.now(timezone.utc)
    require(through == close.date().isoformat() and close < cutoff <= now, "Invalid issuer window")
    folder = Path(base) / ".consensus"
    primary = folder / "private-firstrate" / "captures" / through
    secondary = folder / "private-issuer-dates" / through / "TLT"
    require(all(not p.is_symlink() for p in (folder, primary.parent.parent, primary.parent, primary,
                                             secondary.parent.parent, secondary.parent, secondary)),
            "Unexpected issuer directory")
    report, exact, label = read_checked_copy(secondary, "TLT", through, close, cutoff, True)
    check_schedule([report], through, calendar)
    if present(primary, "TLT"):
        # A later file cannot supply or revise an earlier reading. For a new
        # comparison both copies available at its cutoff must agree exactly.
        other = json.loads(local(primary / "issuer-TLT.json", 4000), object_pairs_hook=checked_object)
        at = instant(other["capturedAt"])
        require(at <= now, "Future issuer file")
        if at <= cutoff:
            require(checked_copy(primary, "TLT", through, close, cutoff) == (report, exact),
                    "Different TLT distributions")
    return {"url": label["url"], "responseUrl": label["responseUrl"],
            "capturedAt": label["capturedAt"].replace("+00:00", "Z"), "sha256": label["sha256"],
            "cash": [{"session": ex, "amount": float(exact[ex][1])} for ex in sorted(exact)]}


def read_histories(through, close, cutoff, calendar=None):
    folder, secondary = ROOT / through, SECONDARY / through
    require(all(not path.is_symlink() for path in
                (ROOT.parent.parent, ROOT.parent, ROOT, folder, SECONDARY, secondary)), "Invalid issuer directory")
    missing = [s for s in SYMBOLS if not present(folder, s)]
    if calendar is None or not missing or secondary.exists():
        return [read_pair(folder, secondary, s, through, close, cutoff) for s in SYMBOLS]
    # This separate capture cannot write to a price source, approval, or
    # settlement. Validate all existing receipts before any network request.
    for symbol in SYMBOLS:
        if symbol not in missing:
            review(folder, symbol, through, close, cutoff)
    SECONDARY.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(SECONDARY.stat().st_uid == os.getuid() and S_IMODE(SECONDARY.stat().st_mode) == 0o700,
            "Invalid issuer capture directory")
    with TemporaryDirectory(dir=SECONDARY, prefix=".issuer-") as tmp:
        stage = Path(tmp)
        for symbol in missing:
            capture_issuer(symbol, stage)
        observed = datetime.now(timezone.utc)
        reports = [read_pair(folder, stage, s, through, close, observed) for s in SYMBOLS]
        check_schedule(reports, through, calendar)
        require(not os.path.lexists(secondary), "Issuer capture changed during collection")
        stage.rename(secondary)
    return reports


def main(args):
    through, end, at, *flags = args
    close, cutoff = instant(end), instant(at)
    require(through == close.date().isoformat() and close < cutoff <= datetime.now(timezone.utc), "Clock mismatch")
    require(not flags or (len(flags) == 2 and flags[0] == "--capture-missing"), "Invalid collector arguments")
    calendar = json.loads(flags[1]) if flags else None
    reports = read_histories(through, close, cutoff, calendar)
    print(json.dumps({"through": through, "reports": reports}, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (OSError, ValueError, IndexError, KeyError, TypeError, InvalidOperation):
        sys.exit("Recheck the five issuer histories, gross components and post-close capture times.")
