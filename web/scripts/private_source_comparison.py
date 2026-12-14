"""Private price-source checks for a full or partial issuer-confirmed calendar. No forecast data."""
from pathlib import Path
import runpy

ARCHIVE = runpy.run_path(str(Path(__file__).with_name("verify-archive-prices.py")))
CHECK = ARCHIVE["SOURCE"]
BASE, DAYS, FUNDS = ARCHIVE["BASE"], ARCHIVE["DATES"], ARCHIVE["SYMBOLS"]


def compare(sample, controls, cash, dates=DAYS):
    """The same window must pass both controls. Never choose the closer vendor."""
    if any(list(t) != dates for pair in controls for t in pair) or len(controls) != 2:
        raise ValueError("Both independent raw/split pairs must cover the calendar")
    checks, boundaries = {}, {}
    for i, day in enumerate(dates):
        if day not in sample:
            continue
        o, c = sample[day]
        problems = set()
        for raw, split in controls:
            x, y = raw[day]
            if raw[day] != split[day]:
                problems.add("shareBasis")
            if 10_000 * abs(o - x) > 3 * x:
                problems.add("open")
            if 10_000 * abs(c - y) > 15 * y:
                problems.add("close")
            if CHECK["sign"](c-o) != CHECK["sign"](y-x):
                problems.add("direction")
        checks[day] = sorted(problems)
        if day in cash and i:
            previous = dates[i-1]
            boundaries[day] = (previous in checks and not checks[previous] and previous != ARCHIVE["SHORT"]
                               and 0 < cash[day] < sample[previous][1]
                               and all(2*abs(sample[previous][1] - raw[previous][1]) < cash[day]
                                       for raw, _ in controls))
    windows = {}
    for horizon, size in ARCHIVE["LENGTHS"].items():
        seen = agree = within = with_cash = 0
        for i in range(len(dates) - size + 1):
            days = dates[i:i + size]
            if any(d not in checks for d in days):
                continue
            seen += 1
            # Never credit an opening purchase with that day's distribution.
            ex = [d for d in days[1:] if d in cash]
            with_cash += bool(ex)
            signal = CHECK["window_sign"](sample, days, cash)
            same = all(signal == ARCHIVE["direction"](raw, days, cash) for raw, _ in controls)
            agree += same
            within += same and not any(checks[d] for d in days) and all(boundaries.get(d) for d in ex)
        windows[horizon] = dict(complete=seen, directionMatches=agree, checkedWithinLimits=within,
                                includesDistribution=with_cash)
    return dict(windows=windows, differences={k: v for k, v in checks.items() if v},
                cashChecks={d: boundaries.get(d) for d in cash})


def source_controls():
    verification = CHECK["verify"]()
    report = ARCHIVE["packet"](CHECK["FOLDER"] / "report.json")
    if ARCHIVE["digest"](report) != verification["sha256"]:
        raise ValueError("Source changed during replay")
    receipts = ARCHIVE["packet"](ARCHIVE["MARKET"] / f"free-regular-daily-v1/{ARCHIVE['END']}.json")
    delivery = receipts["packet"]["deliveries"]
    chosen = CHECK["stamp"]("2026-12-13T03:30:48.000Z")
    result = {}
    for i, fund in enumerate(FUNDS):
        proof = report["checked"][i]["proof"]
        if delivery[i]["fund"] != fund or proof["canonical"] != ARCHIVE["digest"](receipts["packet"]):
            raise ValueError("Reference source changed during replay")
        a, b, cash = ARCHIVE["source_tapes"](fund, proof, delivery[i], chosen)
        result[fund] = ((a, b), cash)
    return result
