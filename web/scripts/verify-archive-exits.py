"""Recalculate the pending archive comparisons using decimal, forward reinvestment and the original receipts."""
from collections import Counter
from datetime import datetime, timedelta
from decimal import Decimal as D, ROUND_HALF_UP
from pathlib import Path
from hashlib import sha256
import json
import runpy

if not __debug__:
    raise RuntimeError("Assertions required")
base = runpy.run_path(str(Path(__file__).with_name("verify-archive-prices.py")))
DAYS, NY = base["DATES"], base["NY"]
packet, digest, SOURCE = base["packet"], base["digest"], base["SOURCE"]
stamp = SOURCE["stamp"]


def execution_prices(fund, pin):
    doc = packet(base["MARKET"] / f"listing-auctions-v1/{fund}-2026-11-19-2026-12-11.json")
    assert digest(doc) == pin and sha256(doc["raw"].encode()).hexdigest() == doc["sha256"]
    entries = [json.loads(row, parse_float=D) for row in doc["raw"].splitlines()]
    assert [r["day"] for r in entries] == [d for d in DAYS if d >= "2026-11-19"]
    result = {}
    for row in entries:
        d = row["day"]
        hour = "13" if d == base["SHORT"] else "16"
        close = datetime.fromisoformat(d+"T"+hour+":00").replace(tzinfo=NY)
        assert row["symbol"] == fund and row["venue"] == "Nasdaq" and row["condition"] == "closing_print"
        assert row["size"] >= 100 and row["price"] > 0
        assert close <= stamp(row["printed_at"]) < close + timedelta(minutes=15)
        result[d] = D(row["price"])
    return result


def review():
    pub = base["BASE"] / "public/consensus"
    issues = json.loads((pub/"index.json").read_bytes())[:62]
    eligible = packet(base["RESULT"] / "reviewed-identities.json")
    assert digest(issues) == "65c10c72030607d84658faeaeb72d33710273240f761271c275d417c92322f3a"
    assert digest(eligible) == "8872ba99c9718823521a65e9f67495c0ba8e44674d0164febc13782d532846ef"
    accepted = {(e["instrument"], e["snapshotId"], e["horizon"]) for e in eligible}
    original = packet(SOURCE["FOLDER"] / "report.json")
    deliveries = packet(base["MARKET"] / "free-regular-daily-v1/2026-12-11.json")["packet"]["deliveries"]
    listing = packet(SOURCE["FOLDER"] / "daily-comparison-v1.json")
    assert digest(listing) == "ebf2498eaac716783bca206f0ca1c467b563bd9e9da25ab68cadd3a30ca294c9"
    starts = [datetime.fromisoformat(d+"T09:30").replace(tzinfo=NY) for d in DAYS]
    result = []
    for fund in ("QQQ", "TLT"):
        i = base["SYMBOLS"].index(fund)
        a, b, cash = base["source_tapes"](fund, original["checked"][i]["proof"], deliveries[i],
                                          stamp("2026-12-13T03:30:48.000Z"))
        prices = execution_prices(fund, listing["checks"][i]["evidence"]["listing"])
        counts = Counter()
        for issue in issues:
            first = sum(t <= stamp(issue["issuedAt"]) for t in starts)
            for horizon, n in base["LENGTHS"].items():
                if first+n <= len(DAYS) and (fund, issue["id"], horizon) not in accepted:
                    counts[first, horizon] += 1
        for (i, horizon), editions in sorted(counts.items()):
            window = DAYS[i:i+base["LENGTHS"][horizon]]
            first, last = window[0], window[-1]
            basis = all(t[0][d] == t[1][d] for t in (a, b) for d in window)
            signs, gaps = set(), []
            for rows in (a[0], b[0]):
                listing_tape = {d: (rows[d][0], prices.get(d, rows[d][1])) for d in window}
                assert all(d in prices for d, ex in zip(window, window[1:]) if ex in cash)
                for tape in (rows, listing_tape):
                    signs.add(base["direction"](tape, window, cash))
                gaps.append(10000*abs(rows[last][1]-prices[last])/prices[last])
            result.append(dict(fund=fund, horizon=horizon, entry=first, exit=last, editions=editions,
                short=base["SHORT"] in window, cash=any(d in cash for d in window[1:]), basis=basis,
                exactEntry=a[0][first][0] == b[0][first][0], exactExit=max(gaps) == 0,
                change=len(signs) != 1, within=max(gaps) <= 15,
                maxHundredthsBp=int((100*max(gaps)).quantize(D(1), rounding=ROUND_HALF_UP))))
    assert sum(r["editions"] for r in result) == 125
    return result


if __name__ == "__main__":
    print(json.dumps(review(), separators=(",", ":")))
