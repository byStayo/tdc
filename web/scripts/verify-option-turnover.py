"""Offline reconstruction from both dated options files and native price receipts."""
from fractions import Fraction
from hashlib import sha256
import json
from pathlib import Path
import runpy

WEB = Path(__file__).resolve().parents[1]
ORIGINAL = runpy.run_path(str(WEB / "scripts/verify-fund-option-delta.py"))
BASE = ORIGINAL["REPLAY"]
check, private, clock, ny = (ORIGINAL[k] for k in ("check", "private", "clock", "ny"))
PRICE, OPTIONS = ORIGINAL["PRICE"], ORIGINAL["OPTIONS"]
FUNDS = BASE["FUNDS"]
DIRECTORY = WEB / ".consensus/private-option-turnover/v1"
PLAN = "07b54b259d7586c80eff2629895aab6de94ea6eb10821e75830573a6a27e8678"
LATEST = "0afbc98d0d8802b117f3c247b488ab6ead93d1d362f4642c13dfcf0a6397fa4b"
CALENDAR = "c647bafed0ca3d5de07c0568c5f6da0ecf532152284533c775708ff5f5e253a7"


def directions(fund, doc, checksum):
    old, = OPTIONS.glob(fund + "-20261118T??????Z.json")
    earlier = json.loads(private(old, checksum))
    check(doc["symbol"] == fund and sha256(doc["text"].encode()).hexdigest() == doc["sha256"],
          "Different December options document")
    fields = ("putVol", "callVol", "putOi", "callOi", "atmIv", "atmIv60", "atmIv90", "iv25p", "iv25c", "skew25d")

    def table(data):
        check(data["ticker"] == fund and data["window"] == "1y", "Different issuer history")
        days = [r["date"] for r in data["series"]]
        check(days == sorted(set(days)) and len(days) == 252, "Duplicated or missing date")
        return {r["date"]: tuple(r[key] for key in fields) for r in data["series"] if r["date"] <= "2026-11-02"}

    a, b = table(earlier["data"]), table(json.loads(doc["text"])["data"])
    check(len(b) == 224 and all(a.get(day) == row for day, row in b.items()), "Revised option row")
    ratios = {}
    for day, row in b.items():
        p, c, po, co = row[:4]
        check(all(type(value) is int and value > 0 for value in row[:4]), "Missing counts")
        ratios[day] = Fraction(p, p+c) - Fraction(po, po+co)
    return ratios


def sign(x):
    return (x > 0) - (x < 0)


def calendar(year, options):
    check(len(year) == 210 and len(options) == 5, "Different calendar")
    holes = [(j, str(day)) for j, source in enumerate(options) for day in year if str(day) not in source]
    check(holes == [(0, "2026-01-30")], "Unexpected missing day")
    rows = []
    for i in range(65, len(year)):
        session, previous = year[i], year[i-1]
        dates = [str(d) for d in year[i-65:i]]
        if any(BASE["market_close"](d) != 16 for d in (session, previous)) or "2026-01-30" in dates:
            continue
        bands = []
        for source in options:
            rank = sum((source[day] < source[dates[-1]]) + (source[day] == source[dates[-1]]) / 2 for day in dates[:60])
            bands.append(min(5, 1 + int(rank // 12)))
        votes = [sign(3-x) for x in bands]
        rows.append(dict(day=str(session), source=str(previous), issuedAt=clock(session, 8, 0, ny),
                         closeAt=clock(session, 16, 0, ny), bands=bands, funds=votes, market=sign(sum(votes[:4]))))
    check(len(rows) == 125 and BASE["js_hash"]([r["day"] for r in rows]) == CALENDAR, "Different chronology")
    return rows


def verify():
    saved = json.loads(private(DIRECTORY / "roster.json"))
    record = saved["record"]
    report = json.loads(private(DIRECTORY / "comparison.json"))
    check(record["method"] == report["method"] == "prior-session-put-turnover-2026-v1" and
          BASE["js_hash"](saved) == report["reservation"] and record["turnoverCalendar"] == CALENDAR and
          record["policy"] == report["policy"] == PLAN == sha256((WEB / "docs/OPTION_TURNOVER_TEST.md").read_bytes()).hexdigest(),
          "Wrong historical plan or reservation")
    packet = json.loads(private(OPTIONS / "option-windows-v1/2026-12-11.json"))
    hashes = json.loads(private(ORIGINAL["DELTA"] / "roster.json", ORIGINAL["ROSTER"]))["record"]["november"]
    check(packet["sha256"] == record["latest"] == LATEST == BASE["js_hash"](packet["packet"]) and
          [hashes[f] for f in FUNDS] == record["fingerprints"], "Option file identity changed")
    inputs = [directions(f, doc, hashes[f]) for f, doc in zip(FUNDS, packet["packet"]["originals"], strict=True)]
    days = BASE["support"]["trading_days"]("2022-01-03", "2026-11-02")
    rows = calendar([d for d in days if d.year == 2026], inputs)
    check(rows == record["rows"], "Chronology or signed inputs differ")
    index = json.loads(private(PRICE / "prelaunch-technical-momentum-volatility-v1.json", BASE["CONTROL"]))
    check(index["before"] == record["boundary"] == BASE["support"]["CUTOFF"] and len(days) == 1213, "Different launch")
    comparisons = []
    expected = dict(train=75, validation=25, test=25)
    for i, fund in enumerate(FUNDS):
        all_prices = BASE["domestic"](PRICE, index["cohorts"][i], fund, days)
        prices = {p["session"]: sign(p["close"] - p["open"]) for p in all_prices}
        for scope in (("fund",) if fund == "TLT" else ("fund", "market")):
            target = report["comparisons"][len(comparisons)]
            comparisons.append(dict(scope=scope, fund=fund))
            check(target["scope"] == scope and target["fund"] == fund and
                  target["priceHash"] == BASE["js_hash"](all_prices), "Price set changed")
            observations = [([prices[r["source"]], r["market"] if scope == "market" else r["funds"][i]],
                             int(prices[r["day"]] > 0)) for r in rows]
            count = ORIGINAL["compare"](observations, target, expected)
            active = [(x[1], y) for x, y in observations[-count:] if x[1]]
            check(count == 25 and len(active) == target["active"] and
                  sum((d > 0) == y for d, y in active) == target["correct"], "Wrong test sign counts")
            print(f"{fund} {scope} matched dates, fits, signs and three bounds", flush=True)
    check(comparisons == record["scopes"] and len(comparisons) == len(report["comparisons"]) == 9, "Wrong scope")
    print("Reproduced 1,120 shared option observations and 625 historical ETF outcomes including 125 distinct test outcomes")


if __name__ == "__main__":
    verify()
