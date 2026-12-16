"""Owner-only check of unmodified Massive v3 stock trade responses.

No network, API keys, forecast reads or settlement writes. This checks the
two auction seconds only. Separate end-of-day corrections and source rights
remain mandatory before any production use.
"""
import hashlib
import json
import re
import stat
import sys
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from qualify_listing_auctions import NS, Print, require, select_pair

HOME = Path(__file__).resolve().parent.parent / ".consensus" / "private-listed-trades"
EVENTS = {25: "O", 16: "Q", 8: "6", 15: "M", 38: "9"}
CUTOFF = datetime(2026, 12, 11, 21, tzinfo=timezone.utc)
ORDINARY = ("2026-11-23", "2026-11-24", "2026-11-25", "2026-11-30",
            "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04",
            "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11")
SHORT = "2026-11-27"
SESSIONS = [("TLT", day) for day in sorted((*ORDINARY, SHORT))] + [("QQQ", SHORT)]


def unique(items):
    result = {}
    for key, value in items:
        require(key not in result, "Duplicate field")
        result[key] = value
    return result


def decode(raw):
    def invalid(_):
        raise ValueError("Non-finite value")
    return json.loads(raw, object_pairs_hook=unique, parse_float=Decimal, parse_constant=invalid)


def number(value):
    require(type(value) is int and value > 0, "Expected a positive integer")
    return value


def micros(value):
    require(type(value) in (int, Decimal) and 0 < value < 10**10, "Invalid numeric field")
    amount = Decimal(value)
    require(amount.as_tuple().exponent >= -12, "Excess precision")
    scaled = amount * 1_000_000
    require(scaled == int(scaled), "Price or size does not fit without rounding")
    return int(scaled)


def instant(value):
    require(type(value) is str and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", value),
            "Expected UTC milliseconds")
    return datetime.fromisoformat(value[:-1] + "+00:00")


def private_file(folder, name, limit):
    value = folder / name
    info = value.lstat()
    require(stat.S_ISREG(info.st_mode) and not info.st_mode & 0o077 and 0 < info.st_size <= limit,
            "Bounded owner-only file required")
    with value.open("rb") as f:
        raw = f.read(limit + 1)
    require(len(raw) == info.st_size, "Changed input")
    return raw


def check_rows(raw, symbol, edge, bell, venue, expected_shares):
    """Read each nanosecond directly as an integer. Never pass these numbers through JS."""
    page = decode(raw)
    require(page["status"] == "OK" and not page.get("next_url") and
            isinstance(page["request_id"], str) and page["request_id"].strip(), "Incomplete delivery")
    trades = page["results"]
    require(isinstance(trades, list) and 0 < len(trades) < 50_000, "Empty or truncated packet")
    marks, seen = [], set()
    previous = 0
    for trade in trades:
        seq = number(trade["sequence_number"])
        sip = number(trade["sip_timestamp"])
        exchange = number(trade["exchange"])
        require(bell <= sip < bell + 2 * NS and sip >= previous, "Wrong session or order")
        previous = sip
        require(trade.get("ticker", symbol) == symbol and number(trade["tape"]) == 3, "Wrong security or tape")
        require(isinstance(trade["id"], str) and trade["id"].strip(), "Missing trade identity")
        flags = trade.get("conditions", [])
        require(isinstance(flags, list) and all(type(k) is int and k >= 0 for k in flags) and
                len(flags) == len(set(flags)), "Invalid condition list")
        if exchange != venue:
            continue
        key = (exchange, trade["id"])
        require(key not in seen, "Duplicate exchange ID or later correction")
        seen.add(key)
        events = [EVENTS[k] for k in flags if k in EVENTS]
        if not events:
            continue
        valid = ("O", "Q") if edge == "open" else ("6", "M")
        require(len(events) == 1 and events[0] in valid, "Unexpected or corrected auction type")
        # Keep only the sale-condition combinations verified on the
        # primary tape. Regular sale (@) is optional in the REST array.
        allowed = {0, 9} if events[0] in ("O", "6") else {0}
        require(all(k in EVENTS or k in allowed for k in flags), "Mixed or unknown auction sale conditions")
        # The REST normal row has no correction field. A corrected original
        # can already carry the revised data at its original timestamp.
        require("correction" not in trade and "trf_id" not in trade and "trf_timestamp" not in trade,
                "Corrected or off-exchange print")
        shares = micros(trade["size"])
        require(shares >= 100_000_000 and shares % 1_000_000 == 0, "Fractional or odd-lot execution")
        if "decimal_size" in trade:
            value = trade["decimal_size"]
            require(isinstance(value, str) and re.fullmatch(r"\d{1,10}(?:\.\d{1,12})?", value)
                    and micros(Decimal(value)) == shares, "Conflicting sizes")
        participant = number(trade["participant_timestamp"])
        identifier = (*key, seq)
        marks.append(Print(symbol, "XNAS", events[0], identifier, micros(trade["price"]), shares,
                           participant, sip, hashlib.sha256(repr(identifier).encode()).hexdigest()))
    executed, mark = select_pair(marks, edge, bell, expected_shares)
    require(executed.identity[-1] < mark.identity[-1], "Reversed sequence")
    return executed


def clock(symbol, day, edge):
    require((symbol, day) in SESSIONS and edge in ("open", "close"), "Outside reviewed sessions")
    times = {"open": "14:30:00", "close": "18:00:00" if day == SHORT else "21:00:00"}
    return int(instant(day + "T" + times[edge] + ".000Z").timestamp()) * NS


def request(symbol, day, edge):
    at = clock(symbol, day, edge)
    return (f"https://api.massive.com/v3/trades/{symbol}?timestamp.gte={at}&timestamp.lte={at+2*NS-1}"
            "&order=asc&sort=timestamp&limit=50000")


def replay(folder, symbol, day, edge, expected, as_of):
    name = f"{symbol}-{day}-{edge}"
    meta = decode(private_file(folder, name + ".meta.json", 4096))
    require(set(meta) == {"source", "receivedAt", "sha256", "status", "venueSha256"} and
            meta["source"] == request(symbol, day, edge) and meta["status"] == 200, "Different request")
    require(CUTOFF <= instant(meta["receivedAt"]) <= as_of, "Capture outside the review period")
    directory = private_file(folder, "exchanges.json", 500_000)
    require(hashlib.sha256(directory).hexdigest() == meta["venueSha256"], "Changed exchange list")
    spec = decode(directory)
    require(spec["status"] == "OK" and not spec.get("next_url"), "Incomplete venue lookup")
    venues = spec["results"]
    match = [v for v in venues if v.get("mic") == "XNAS" and v.get("asset_class") == "stocks"]
    require(len(match) == 1 and match[0]["type"] == "exchange" and match[0]["locale"] == "us", "Unknown listing venue")
    venue = number(match[0]["id"])
    require(sum(v.get("id") == venue for v in venues) == 1, "Nonunique venue")
    data = private_file(folder, name + ".json", 40_000_000)
    require(hashlib.sha256(data).hexdigest() == meta["sha256"], "Trade original changed")
    return check_rows(data, symbol, edge, clock(symbol, day, edge), venue, expected)


def evaluate(folder, control, as_of):
    symbol, day = control["fund"], control["session"]
    result = {"fund": symbol, "session": day}
    if folder.exists():
        info = folder.lstat()
        require(stat.S_ISDIR(info.st_mode) and not info.st_mode & 0o077, "Private directory required")
    for edge in ("open", "close"):
        shares = control["closingShares" if edge == "close" else "openingShares"]
        if edge == "close" or day == SHORT:
            number(shares)
        try:
            row = replay(folder, symbol, day, edge, shares, as_of)
        except FileNotFoundError:
            result[edge] = "missing"
            continue
        except (KeyError, TypeError, ValueError, OverflowError, ArithmeticError, OSError):
            result[edge] = "unverified"
            continue
        regular = micros(control[edge])
        threshold = 3 if edge == "open" else 15
        if edge == "close" and row.microdollars != micros(control["listingClose"]):
            result[edge] = "listing_difference"
        elif abs(regular - row.microdollars) * 10000 > threshold * row.microdollars:
            result[edge] = "regular_difference"
        else:
            result[edge] = "matched_window"
    return result


def check_controls(controls):
    require([(r["fund"], r["session"]) for r in controls] == SESSIONS, "Changed review list")
    for row in controls:
        require(row["exDate"] is (row["fund"] == "TLT" and row["session"] == "2026-12-01"),
                "Unverified cash date")
        for field in ("open", "close", "listingClose"):
            micros(row[field])
        require(number(row["closingShares"]) >= 100, "Incomplete closing quantity")
        if row["session"] == SHORT:
            require(number(row["openingShares"]) >= 100, "Incomplete short-day opening quantity")
        else:
            require(row["openingShares"] is None, "Unexpected opening evidence")


def main():
    raw = sys.stdin.buffer.read(16385)
    require(len(raw) <= 16384, "Oversized controls")
    controls = decode(raw)
    check_controls(controls)
    now = datetime.now(timezone.utc)
    print(json.dumps([evaluate(HOME, c, now) for c in controls]))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Trade-window originals or independent controls could not be verified")
