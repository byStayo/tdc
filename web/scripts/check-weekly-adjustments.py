"""Private, offline price-source review. Never output a price, cash value, signal or outcome."""
from base64 import b64decode
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
from importlib import import_module
import json
from pathlib import Path
from subprocess import check_output
import sys
from zoneinfo import ZoneInfo

issuer = import_module("verify-issuer-distributions")
require = issuer.require
ROOT = Path(__file__).resolve().parents[1]
SENTI = ROOT / ".consensus/private-sentisense"
FOLDER = SENTI / "cash-check-2026-12-15"
FIRST, END = "2025-12-16", "2026-12-15"
FRAMES = ("1Y", "5Y", "10Y")
PIN = "52aba9137e3b0b47142fdbef32daef023acf48aa62ba673392ea1f26fe603ed4"
NY = ZoneInfo("America/New_York")
TOLERANCE = Decimal("0.000001")


def calendar():
    js = """
    import {historicalResearchSessions} from "./lib/consensus/research-session-calendar.ts";
    import {exchangeSessions} from "./lib/consensus/exchange-calendar.ts";
    const sessions = [...historicalResearchSessions(2025).filter(s => s >= "2025-12-08"),
                      ...exchangeSessions("2026-01-01","2026-12-15")];
    console.log(JSON.stringify(sessions));
    """
    return json.loads(check_output(["node", "--experimental-strip-types", "--input-type=module", "-e", js], cwd=ROOT))


def week(s):
    d = date.fromisoformat(s)
    return (d - timedelta(days=d.isoweekday() % 7)).isoformat()


def originals(folder):
    require(not any(p.is_symlink() for p in (folder, folder.parent, folder.parent.parent)), "Invalid source folder")
    names = ["plan.json"] + [f"{f}-{frame}.json" for f in issuer.SYMBOLS for frame in FRAMES]
    require(sorted(p.name for p in folder.iterdir()) == sorted(names), "Incomplete or additional originals")
    result, h = {}, sha256()
    for name in sorted(names):
        raw = issuer.local(folder / name, 500_000)
        h.update(name.encode() + b"\0" + sha256(raw).digest())
        result[name] = json.loads(raw, object_pairs_hook=issuer.checked_object)
    require(h.hexdigest() == PIN, "Changed original")
    return result


def load_chart(fund, frame, packet, start, now, days):
    require(packet["path"] == f"stocks/chart?ticker={fund}&timeframe={frame}" and
            start <= issuer.instant(packet["retrievedAt"]) <= now, "Unexpected chart")
    payload = b64decode(packet["body"], validate=True)
    require(sha256(payload).hexdigest() == packet["sha256"], "Chart bytes changed")
    bars = json.loads(payload, object_pairs_hook=issuer.checked_object, parse_float=Decimal)
    rows, previous = {}, ""
    for r in bars:
        require(type(r["timestamp"]) is int and r["timestamp"] % 3_600_000 == 0, "Invalid timestamp")
        t = datetime.fromtimestamp(r["timestamp"] // 1000, NY)
        d = t.date().isoformat()
        require(previous < d <= END, "Out of order chart")
        previous = d
        if d < week(days[0]):
            continue
        require(r["adjusted"] is True and r["session"] is None and
                all(type(r[k]) in (int, Decimal) and r[k] > 0 for k in ("open", "close", "high", "low")) and
                r["low"] <= min(r["open"], r["close"]) <= max(r["open"], r["close"]) <= r["high"],
                "Invalid price fields")
        if frame == "5Y":
            require(week(d) == d and t.hour in (0, 21), "Unrecognized split week stamp")
        else:
            require(d in days and t.hour == 0, "Missing or invalid exchange date")
        key = d if frame == "1Y" else week(d)
        require(key not in rows, "Duplicate chart bucket")
        rows[key] = {**r, "day": d}
    expected = [d for d in days if d >= FIRST] if frame == "1Y" else sorted({week(d) for d in days})
    require(list(rows) == expected, "Unexpected chart calendar")
    if frame == "10Y":
        for w, record in rows.items():
            through = max(d for d in days if week(d) == w)
            require(record["day"] == through or (w == week(END) and record["day"] < through),
                    "Missing final session in a completed week")
    return rows


def cash_history(fund, cutoff):
    folder = issuer.ROOT / END if issuer.present(issuer.ROOT / END, fund) else issuer.SECONDARY / END / fund
    _, _, label = issuer.read_checked_copy(folder, fund, END, issuer.instant(END+"T21:00:00.000Z"),
                                          cutoff, folder.name == fund)
    raw = issuer.local(folder / f"issuer-{fund}.bin", 4_000_000)
    require(label["sha256"] == sha256(raw).hexdigest(), "Issuer history changed")
    events = list(issuer.rows(fund, raw, since=FIRST))
    issuer.reconcile(events, issuer.issuer_cash(fund, raw, FIRST)["cash"], END)
    return {ex: amount for ex, _, _, amount, _ in events if ex <= END}


def fits(observed, expected):
    return abs(observed / expected - 1) <= TOLERANCE


def inspect_fund(fund, series, split, total, cash):
    # Compare two competing conventions. The published contract uses the
    # previous close and affects only sessions strictly before the ex-date.
    days = list(series)
    through = total[week(END)]["day"]
    require(set(cash).issubset(days) and len(set(map(week, cash))) == len(cash), "Unmapped or stacked payment")
    require(all(e <= through for e in cash), "Distribution later than chart")
    factors, multiplier = {}, Decimal(1)
    for i in range(len(days)-1, -1, -1):
        d = days[i]
        factors[d] = multiplier
        if d in cash and i:
            prior_close = Decimal(series[days[i-1]]["close"])
            require(0 < cash[d] < prior_close, "Invalid distribution basis")
            multiplier *= (prior_close - cash[d]) / prior_close

    # Use closing ratios on each side of a distribution week. Do not use a
    # lagging final weekly endpoint as if it were the daily series' last close.
    ratios = {}
    for w, bar in total.items():
        close = series[bar["day"]]["close"] if bar["day"] in series else split[w]["close"]
        ratios[w] = Decimal(bar["close"]) / close
    require(ratios[week(END)] == 1, "Final close on a different scale")
    checks = []
    for d, amount in sorted(cash.items()):
        w = week(d)
        prior = (date.fromisoformat(w) - timedelta(days=7)).isoformat()
        close = Decimal(series[d]["close"])
        step = ratios[prior] / ratios[w]
        checks.append({"ex": d, "consistent": fits(step, close / (close + amount))})

    # Exclude truncated first weeks and the year boundary. Check each field
    # separately on both data series, including the latest partial week.
    opens = closes = split_matches = fields = crosses = uniform = 0
    for w, observed in total.items():
        if w < "2026-01-04":
            continue
        start = min(day for day in days if week(day) == w)
        end = max(day for day in days if week(day) == w)
        split_matches += int(split[w]["open"] == series[start]["open"])
        split_matches += int(split[w]["close"] == series[end]["close"])
        last = observed["day"]
        opens += int(fits(Decimal(observed["open"]), Decimal(series[start]["open"]) * factors[start]))
        closes += int(fits(Decimal(observed["close"]), Decimal(series[last]["close"]) * factors[last]))
        inside = any(start < ex <= last for ex in cash)
        crosses += int(inside)
        uniform += int(inside and fits(Decimal(observed["open"]) / series[start]["open"], ratios[w]))
        fields += 2
    current = [c for c in checks if c["ex"] >= "2026"]
    earlier = [c for c in checks if c["ex"] < "2026"]
    return {"fund": fund, "through": through, "fields": fields, "splitMatches": split_matches,
            "contractOpens": opens, "contractCloses": closes, "exAfterFirstSession": crosses,
            "sameAdjustmentAcrossExDate": uniform,
            "current": len(current), "earlier": len(earlier),
            "currentStepMatches": sum(c["consistent"] for c in current),
            "earlierStepMatches": sum(c["consistent"] for c in earlier)}


def review():
    source = originals(FOLDER)
    plan = source["plan.json"]
    start, cutoff = issuer.instant(plan["at"]), datetime.now(timezone.utc)
    require(plan["issue"] == END and plan["funds"] == list(issuer.SYMBOLS) and
            plan["frames"] == list(FRAMES), "Mismatched receipt plan")
    days = calendar()
    issuer.read_histories(END, issuer.instant(END+"T21:00:00.000Z"), cutoff)
    reports = []
    for fund in issuer.SYMBOLS:
        tapes = [load_chart(fund, fr, source[f"{fund}-{fr}.json"], start, cutoff, days) for fr in FRAMES]
        reports.append(inspect_fund(fund, *tapes, cash_history(fund, cutoff)))
    require(all(r["fields"] == 100 and r["earlier"] == 1 for r in reports) and
            sum(r["current"] for r in reports) == 32, "Incomplete comparison")
    return {"method": "cash-adjustment-timing-v1", "privateOnly": True, "sourceThrough": END,
            "settlesOutcomes": False, "reports": reports}


def original_hashes():
    files = list(FOLDER.iterdir())
    for fund in issuer.SYMBOLS:
        for folder in (issuer.ROOT / END, issuer.SECONDARY / END / fund):
            if issuer.present(folder, fund):
                files.extend(folder / f"issuer-{fund}.{kind}" for kind in ("json", "bin"))
    return {str(p.relative_to(ROOT / ".consensus")): sha256(issuer.local(p, 4_000_000)).hexdigest()
            for p in sorted(files)}


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["--record-board"]):
        raise SystemExit("Expected [--record-board]. Offline only.")
    pins = original_hashes()
    result = review()
    require(pins == original_hashes(), "Input changed during replay")
    if sys.argv[1:]:
        output = ROOT / ".consensus/private-research"
        require(output.is_dir() and not output.is_symlink(), "Missing research directory")
        write = import_module("qualify-marketparquet-previews").exclusive
        packet = (json.dumps({"data": result, "files": pins}, separators=(",", ":")) + "\n").encode()
        write(output / "weekly-adjustments-2026-12-15.json", packet)
    print(json.dumps(result, separators=(",", ":")))
