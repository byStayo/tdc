"""Build the private disclosure-date ledger from the pinned release.

Use only the original filings. A publication date is never inferred from a
calendar event, an estimated trading session or a contemporary ticker map.
"""
from datetime import date, datetime
from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile
from zoneinfo import ZoneInfo
import argparse
import gzip
import json
import math
import re
import duckdb
from sec_earnings_files import STORE, QUARTERS, ensure, run, safe, seal

ORIGINALS = "40893f6e919935a6eef5d315754d6c2a4e56f6749f6821a9577c6fa471c1a5ad"
NY = ZoneInfo("America/New_York")
ID = re.compile(r"^[0-9]{10}-[0-9]{2}-[0-9]{6}$")
ENTRY = re.compile(rb"(\d+)\|.*\|(8-K|10-Q)\|(\d{4}-\d\d-\d\d)\|edgar/data/(\d+)/(\d{10}-\d\d-\d{6})\.txt")
LIMIT = 9_007_199_254_740_991
QUERY = """
    select cik, accession_number, epoch_ms(announced_at), announced_date_et,
           statement_accession, epoch_ms(statement_accepted_at), period_end, fiscal_year,
           fiscal_period, net_income, revenue, revenue_year_ago
    from earnings
    where form='8-K' and quarters=1 and currency='USD'
      and fiscal_period in ('Q1','Q2','Q3') and announced_date_et >= date '2020-10-01'
      and net_income is not null and revenue > 0 and figures_source='company_fundamentals'
"""


def header(archive, year, quarter):
    ensure(archive.namelist() == ["master.idx"] and 0 < archive.infolist()[0].file_size < 95_000_000)
    with archive.open("master.idx") as file:
        lines = [next(file).strip() for _ in range(11)]
        last = datetime.strptime(lines[1].decode().split(":", 1)[1].strip(), "%B %d, %Y").date()
        ensure(last.year == year and last.month == quarter * 3 and last.day >= 25 and
               lines[0].endswith(b"Master Index of EDGAR Dissemination Feed") and
               lines[9] == b"CIK|Company Name|Form Type|Date Filed|Filename" and set(lines[10]) == {45})
        for line in file:
            if b"|8-K|" not in line and b"|10-Q|" not in line:
                continue
            match = ENTRY.fullmatch(line.rstrip())
            ensure(match, "SEC filing-row shape")
            cik, form, filed, parent, acc = (s.decode() for s in match.groups())
            day = date.fromisoformat(filed)
            ensure(int(cik) == int(parent) and day.year == year and (day.month+2)//3 == quarter, "SEC filing identity")
            yield (cik.zfill(10), acc, form), filed


def filing_dates():
    dates = {}
    for year, q in QUARTERS:
        with ZipFile(BytesIO(safe(STORE / f"{year}q{q}.zip"))) as z:
            for key, filed in header(z, year, q):
                dates[key] = None if key in dates else filed
    return dates


def exact(value):
    return isinstance(value, (float, int)) and math.isfinite(value) and abs(value) <= LIMIT and value == int(value)


def qualify(row, dates):
    cik, release, a, announced, statement, b, end, fy, fp, profit, sales, prior = row
    if not (isinstance(cik, str) and re.fullmatch(r"[0-9]{10}", cik) and ID.fullmatch(release) and ID.fullmatch(statement)
            and a and b and a <= b and end and fy and fp in ("Q1","Q2","Q3")
            and all(exact(v) for v in (profit, sales, prior)) and min(sales, prior) > 0):
        return None
    first = datetime.fromtimestamp(a / 1000, NY).date()
    filed = datetime.fromtimestamp(b / 1000, NY).date()
    if (first != announced or not 0 < (first - end).days <= 90 or not 0 <= (filed - first).days <= 30 or
            dates.get((cik, release, "8-K")) != first.isoformat() or
            dates.get((cik, statement, "10-Q")) != filed.isoformat()):
        return None
    return (cik, statement, filed.isoformat(), end.isoformat(), fy, fp, int(profit), int(sales), int(prior), release, first.isoformat())


def candidates(dates):
    with duckdb.connect(config={"threads":1, "memory_limit":"110MB",
                                 "autoload_known_extensions":False, "autoinstall_known_extensions":False}) as db:
        db.from_parquet(str(STORE / "earnings.parquet")).create_view("earnings")
        counts = db.execute("""select count(*), count(distinct accession_number),
                             count(*) filter(where announced_at=knowledge_date and announced_at < statement_accepted_at),
                             count(*) filter(where announced_at is distinct from knowledge_date),
                             max(announced_date_et) from earnings""").fetchone()
        ensure(counts == (262402, 262402, 262381, 0, date(2026,9,30)), "Delivery coverage changed")
        result = db.execute(QUERY)
        while batch := result.fetchmany(512):
            for row in batch:
                qualified = qualify(row, dates)
                if qualified:
                    yield qualified


def prepare(write):
    receipts = run(False)
    fingerprint = sha256("".join(r["sha256"] for r in receipts).encode()).hexdigest()
    ensure(fingerprint == ORIGINALS, "An index differs from the reviewed quarter")
    dates = filing_dates()
    rows = sorted(candidates(dates))
    raw = json.dumps(rows, separators=(",", ":"), allow_nan=False).encode()
    path = STORE / "candidates.json.gz"
    if write and not path.exists():
        seal(path, gzip.compress(raw, compresslevel=5, mtime=0))
    ensure(gzip.decompress(safe(path)) == raw)
    return {"calendar":fingerprint, "filingKeys":len(dates), "candidates":len(rows), "sha256":sha256(raw).hexdigest()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare", action="store_true")
    print(json.dumps(prepare(parser.parse_args().prepare)))
