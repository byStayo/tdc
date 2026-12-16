"""Derive analyst pairs from local CC BY targets and authenticated SEC holdings.

Only the publisher's private pipe receives targets. No articles or verdicts
are required, and no issuer is selected by the direction of its revision.
"""
from collections import Counter, defaultdict
from datetime import date, timedelta
from decimal import Decimal
import csv
import importlib
import io
import json
import re
import sys
from urllib.parse import urlsplit

members = importlib.import_module("sec-news-members")
sec, check = members.sec, members.check
columns = ("firm", "ticker", "company", "rating_as_published", "target", "said_date",
           "due_date", "horizon_note", "source_name", "source_url", "status")
DEFAULT = "12-month default horizon"


def universe(cutoff):
    cohort = members.roster(None, cutoff)
    assets = members.Originals(members.BASE / cohort["lookupDate"], None, cutoff)
    content, clock = assets.load(members.DIRECTORY, 2_000_000)
    check(timedelta(0) <= cutoff-clock < timedelta(days=155), "Stale equity directory")
    names = members.candidates(content)
    exchange = [r for r in json.loads(content)["data"] if r[-1] in ("NYSE", "Nasdaq", "NYSE American")]
    classes = Counter(cik for cik, *_ in exchange)
    aliases = Counter(row[2] for row in exchange)
    unique = {cik: (ticker, members.name_key(name)) for cik, name, ticker, _ in exchange
              if classes[cik] == 1 and aliases[ticker] == 1 and re.fullmatch("[A-Z]{1,5}", ticker)}
    funds = {}
    for filing in cohort["funds"]:
        fund = filing["fund"]
        item = sec.last_cached(sec.ROOT, fund, as_of=cutoff.isoformat())
        check(fund in members.FUNDS and fund not in funds and item and
              members.sha(members.encode(item)) == filing["receipt"], "Different fund capture")
        raw = sec.protected(sec.ROOT / fund / item["accession"] / "filing.xml", 8_000_000)
        check(members.sha(raw) == item["xmlSha256"], "Different fund source")
        holdings = Counter()
        for row in sec.ET.fromstring(raw).iter(sec.NS + "invstOrSec"):
            if not all(row.findtext(sec.NS + k) == v for k, v in (
                    ("assetCat", "EC"), ("invCountry", "US"), ("curCd", "USD"), ("payoffProfile", "Long"))):
                continue
            weight = Decimal(sec.value(row, "pctVal"))
            check(weight.is_finite() and weight <= 100, "Invalid position")
            if weight <= 0:
                continue
            issuer = names.get(members.name_key(sec.value(row, "name")))
            isin = row.findall(sec.NS + "identifiers/" + sec.NS + "isin")
            if issuer in unique and len(isin) == 1 and members.class_id(sec.value(row, "cusip"), isin[0].get("value", "")):
                holdings[issuer] += 1
        listed = {unique[c][0]: unique[c][1] for c, n in holdings.items() if n == 1}
        check(0 < len(listed) <= 5000, "No qualifying SEC positions")
        funds[fund] = (filing["date"], listed)
    return cohort["proof"], funds


def targets(raw, days, cutoff):
    check(len(days) == 84 and sorted(set(days)) == days, "Need the full market calendar")
    check(all(sec.iso_day(d).weekday() < 5 for d in days), "Invalid trading date")
    stream = io.StringIO(raw, newline="")
    table = csv.reader(stream, strict=True)
    check(tuple(next(table)) == columns, "Dalsna layout changed")
    saved = io.StringIO(newline="")
    writer = csv.writer(saved, quoting=csv.QUOTE_ALL)
    writer.writerow(columns)
    rows = defaultdict(lambda: defaultdict(list))
    latest, count = "", 0
    for row in table:
        writer.writerow(row)
        firm, ticker, company, _, target, said, due, horizon, _, link, status = row
        count += 1
        check(status in ("open", "retracted", "hit", "miss") and
              horizon in (DEFAULT, "stated in the report") and 0 < len(firm) <= 180 and firm.strip() == firm and
              0 < len(company) <= 256 and re.fullmatch(r"[A-Z.\-]{1,15}", ticker), "Invalid target identity")
        check(re.fullmatch(r"[0-9]{1,9}(?:\.[0-9]{1,6})?", target) and Decimal(target) > 0 and
              sec.iso_day(said) <= cutoff.date() and sec.iso_day(said) < sec.iso_day(due), "Invalid target or dates")
        if status == "retracted":
            continue
        latest = max(said, latest)
        if not days[0] <= said <= days[-1] or horizon != DEFAULT:
            continue
        check((date.fromisoformat(due)-date.fromisoformat(said)).days in (365, 366), "Unexpected horizon")
        url = urlsplit(link)
        check(url.scheme == "https" and url.hostname and not url.username and not url.password, "Missing source")
        rows[ticker, firm][said].append((members.name_key(company), target, link))
    check(0 < count <= 50000 and latest >= days[-5] and saved.getvalue() == raw, "Stale or malformed CSV")
    return rows


def pairs(group, tickers, days):
    result = []
    for (ticker, firm), dates in sorted(group.items()):
        if ticker not in tickers or len(dates) < 2:
            continue
        a, b = sorted(dates)[-2:]
        if a not in days or b not in days:
            continue
        if any({name for name, _, _ in dates[d]} != {tickers[ticker]} for d in (a, b)):
            continue
        if any(len({Decimal(value) for _, value, _ in dates[d]}) != 1 for d in (a, b)):
            continue
        if {x[2] for x in dates[a]} & {x[2] for x in dates[b]}:
            continue
        result.append(dict(ticker=ticker, firm=firm, earlier=a, later=b, first=dates[a][0][1], last=dates[b][0][1]))
    return result


def prepare(packet):
    clock = sec.timestamp(packet["asOf"])
    check(clock <= members.now(), "Future source")
    days = packet["days"]
    group = targets(packet["csv"], days, clock.astimezone(sec.NEW_YORK))
    proof, funds = universe(clock)
    return {"proof": proof, "funds": [
        dict(fund=fund, holdings=record[0], companies=len(record[1]), pairs=pairs(group, record[1], days))
        for fund, record in funds.items()
    ]}


if __name__ == "__main__":
    check(not sys.stdin.isatty() and not sys.stdout.isatty(), "Private pipes required")
    payload = json.loads(sys.stdin.buffer.read(4_000_000))
    sys.stdout.buffer.write(members.encode(prepare(payload)))
