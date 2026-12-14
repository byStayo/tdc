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
import sys

from issuer_corporate_actions import ISSUERS, SYMBOLS, issuer_cash

ROOT = Path(__file__).resolve().parents[1] / ".consensus" / "private-firstrate" / "captures"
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


def blackrock(payload):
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
        if str(ex)[:4] < "2026":
            continue
        yield (dates(ex, "%Y%m%d"), dates(record, "%Y%m%d"), dates(pay, "%Y%m%d"),
               numeric(total, ()), [numeric(p, ()) for p in values])


def rows(symbol, payload):
    if symbol in ("TLT", "IWM"):
        yield from blackrock(payload)
        return
    source = json.loads(payload, object_pairs_hook=checked_object, parse_float=Decimal)
    if symbol == "QQQ":
        require((source["cusip"], source["currencyCode"]) == ("46090E103", "USD"), "Wrong Invesco series")
        for item in source["distributions"]:
            if item["exDate"] < MIN_DAY:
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
        if ex < MIN_DAY:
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


def review(folder, symbol, through, close, cutoff):
    file = folder / ("issuer-" + symbol)
    label = json.loads(local(file.with_suffix(".json"), 4000), object_pairs_hook=checked_object)
    raw = local(file.with_suffix(".bin"), 4_000_000)
    require(label["url"] == ISSUERS[symbol] and label["sha256"] == sha256(raw).hexdigest(), "Issuer source changed")
    require(close < instant(label["capturedAt"]) <= cutoff, "Issuer filing clock mismatch")
    posted = reconcile(rows(symbol, raw), issuer_cash(symbol, raw, MIN_DAY)["cash"], through)
    return {"fund": symbol, "dates": posted}


def main(args):
    through, end, at = args
    close, cutoff = instant(end), instant(at)
    require(through == close.date().isoformat() and close < cutoff <= datetime.now(timezone.utc), "Clock mismatch")
    folder = ROOT / through
    require(not ROOT.is_symlink() and not folder.is_symlink() and folder.is_dir(), "Missing capture")
    reports = [review(folder, s, through, close, cutoff) for s in SYMBOLS]
    print(json.dumps({"through": through, "reports": reports}, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (OSError, ValueError, IndexError, KeyError, TypeError, InvalidOperation):
        sys.exit("Recheck the five issuer histories, gross components and post-close capture times.")
