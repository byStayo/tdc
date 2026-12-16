"""Private FinLab qualification. The public example works without an SDK or account."""
from datetime import datetime
from decimal import Decimal as D
from hashlib import sha256
import html
from numbers import Real
import re
from urllib.request import Request, build_opener

from private_source_comparison import ARCHIVE, DAYS, FUNDS, compare, source_controls
from trading_commodity_source import NoRedirect
from trading_commodity_files import check_plan, daily, original, rows

TERMS = "https://finlab.finance/terms"
CATALOG = "https://finlab.finance/data/us-stock-data/us-etf-price"
CITE = "財經資料來源：FinLab"
SEC = "https://www.sec.gov/Archives/edgar/data/831001/000191870426025096/form424b2.htm"
EXAMPLE = ["2026-08-19", "2026-08-20", "2026-08-21", "2026-08-24", "2026-08-25", "2026-08-26"]
CLIENT = "2.3.21"
FIELDS = ("open", "close", "adj_open", "adj_close")
TABLE = "us_fund_price"
METHOD = "finlab-us-etf-review-v1"
ORIGIN = "The Daily Consensus public research https://thedailyconsensus.com"
# Use, attribution and retention clauses of the financial-data section, in order.
GRANT = ["2e470c579a60fab4a535e7a8226735e93b618ec52b35097aaf87d35107e21c00",
         "53694691ae3e38acd3e465e05eb9e0979dbdb3704b8458839fb6b9db3c175a95",
         "e71731bd5d1ceed1801cb21bed7ca4cac2c7a321eb6cf3f1f2cfca6375d16847"]
FILED = "a1dfceda4998c5fb7929345b317e9595e9c9b237224bf637f7c1a01e9bb74ea9"
SHORT = ARCHIVE["SHORT"]


def checked(value, message):
    if not value:
        raise ValueError(message)


def fetch(url):
    checked(url in (TERMS, CATALOG, SEC), "Unknown document")
    req = Request(url, headers={"User-Agent": ORIGIN, "Accept-Encoding": "identity"})
    with build_opener(NoRedirect()).open(req, timeout=25) as response:
        checked(response.status == 200 and response.geturl() == url, "Unexpected response")
        raw = response.read(500_001)
    checked(2000 < len(raw) <= 500_000, "Source size changed")
    return raw


def words(raw):
    body = re.sub(r'<(script|style)\b[^>]*>.*?</\1>', ' ', raw.decode("utf-8"), flags=re.I | re.S)
    return ' '.join(html.unescape(re.sub('<[^>]+>', ' ', body)).split())


def grant(text):
    paragraphs = [sha256(t.strip().encode()).hexdigest() for t in text.split("。")
                  if any(s in t for s in ("財經資料可以", "財經資料來源", "財經資料可繼續"))]
    checked(paragraphs == GRANT and CITE in text, "FinLab data terms changed. Recheck before access.")


def catalog(text):
    through = re.findall(r'2016-01-04\s*～\s*(20\d\d-\d\d-\d\d)', text)
    checked(len(through) >= 1 and len(set(through)) == 1 and through[0] >= DAYS[-1] and
            all(k in text for k in ("us_fund_price:adj_close", "open/high/low/close",
                                    "adj_open/adj_high/adj_low/adj_close", "免費開放", "QQQ")),
            "Free daily ETF coverage is no longer explicit")
    return through[0]


def example_prices(text):
    pairs = re.findall(r'\b(2026-08-[0-9]{2})\s+(\d+[.]\d\d)\b', text)
    checked([day for day, _ in pairs] == EXAMPLE and 'df["QQQ"]' in text and
            'data.get("us_fund_price:adj_close")' in text, "FinLab case or dates changed")
    return {day: D(number) for day, number in pairs}


def filed_close(raw):
    checked(sha256(raw).hexdigest() == FILED, "Filing changed")
    values = re.findall(r'The closing value of the Invesco QQQ Trust SM , Series 1 on August 26, 2026 was \$(\d+\.\d\d)\b',
                        words(raw))
    checked(len(values) == 1, "Need the original pricing date and quoted QQQ close")
    return D(values[0])


def same_scale(sample, reference):
    """Each displayed penny is an interval. Their common multiplier must fit all six."""
    checked(list(sample) == EXAMPLE and list(reference) == EXAMPLE and
            all(x.is_finite() and x > 0 for s in (sample,reference) for x in s.values()), "Missing example")
    lo = max((p-D(".005"))/reference[d] for d,p in sample.items())
    hi = min((p+D(".005"))/reference[d] for d,p in sample.items())
    return lo < hi


def demo(sample, sec):
    check_plan()
    ref = {d: c for d, (_, _, _, c, volume) in rows(original("QQQ", "daily")[0], False)
           if d in EXAMPLE and volume}
    checked(list(ref) == EXAMPLE and ref[EXAMPLE[-1]] == sec, "Independent QQQ close does not match the filing")
    return {"symbol": "QQQ", "from": EXAMPLE[0], "through": EXAMPLE[-1], "sessions": len(ref),
            "exactCloses": sum(sample[d] == ref[d] for d in ref), "oneScaleToCent": same_scale(sample, ref),
            "filedDateMatchedReference": True, "opens": 0, "testedDistributions": 0}


def decimal(value):
    checked(isinstance(value, str) and re.fullmatch(r'[0-9]{1,6}(?:\.[0-9]{1,19})?', value),
            "Unexpected numeric field")
    n = D(value)
    checked(n.is_finite() and n > 0, "Prices must be positive")
    return n


def row_values(frame):
    # U.S. funds share an index with non-US mutual funds. On closed US dates
    # FinLab documents all-NA rows. Require all five cells empty to skip one.
    checked(frame.index.is_unique and frame.index.is_monotonic_increasing and
            frame.columns.is_unique and all(f in frame.columns for f in FUNDS), "Need five unique ETF columns")
    result = {}
    for at, values in frame.loc[:, list(FUNDS)].iterrows():
        checked(isinstance(at, datetime) and at.tzinfo is None and at == at.normalize(),
                "Daily matrix must use local date labels")
        day = at.date().isoformat()
        if day < DAYS[0] or day > DAYS[-1]:
            continue
        if day not in DAYS:
            checked(bool(values.isna().all()), "Unexpected trade on a closed U.S. date")
            continue
        checked(not values.isna().any(), "Missing ETF observation")
        row = {}
        for f in FUNDS:
            n = values[f]
            checked(not isinstance(n, bool) and isinstance(n, Real), "Nonnumeric price field")
            value = str(float(n))
            decimal(value)
            row[f] = value
        result[day] = row
    checked(list(result) == DAYS, "Missing daily matrix rows")
    return result


def download(data):
    data.set_market("us")
    data.set_storage(data.CacheStorage())
    data.truncate_start, data.truncate_end = DAYS[0], "2026-12-12"
    columns = {}
    for field in FIELDS:
        columns[field] = row_values(data.get(TABLE + ":" + field))
    return {f: {day: [columns[k][day][f] for k in FIELDS] for day in DAYS} for f in FUNDS}


def adjusted_failures(raw, reported, cash):
    """Match open and close at one common scale after verified ex-date adjustments."""
    checked(list(raw) == list(reported) == DAYS and set(cash) <= set(DAYS[1:]), "Need an unbroken distribution basis")
    factor = reported[DAYS[-1]][1]/raw[DAYS[-1]][1]
    failed = []
    for i in range(len(DAYS)-1, -1, -1):
        d = DAYS[i]
        if any(abs(actual/(price*factor)-1) > D("0.000001") for actual,price in zip(reported[d],raw[d])):
            failed.append(d)
        if d in cash:
            prior = raw[DAYS[i-1]][1]
            checked(0 < cash[d] < prior, "Invalid issuer amount")
            factor *= (prior-cash[d])/prior
    return failed[::-1]


def compare_fund(values, controls, cash, ref):
    checked(type(values) is dict and list(values) == list(ref) == DAYS, "Incomplete fund or dates")
    raw, adj = {}, {}
    for d, row in values.items():
        checked(isinstance(row,list) and len(row) == 4, "Need original and adjusted pairs")
        o,c,a,b = map(decimal,row)
        raw[d],adj[d] = (o,c),(a,b)
    stats = compare(raw, controls, cash)
    # An exact match or a small gap cannot establish how a feed defines its open.
    difference = [d for d in DAYS if raw[d] != ref[d]]
    report = {"sessions":len(DAYS), "sameOpen":sum(raw[d][0] == ref[d][0] for d in DAYS),
              "sameClose":sum(raw[d][1] == ref[d][1] for d in DAYS), "differentDailyPrices":difference,
              "issuerDates":sorted(cash),"adjustmentExceptions":adjusted_failures(raw,adj,cash),
              "earlyCloseRequiresExecutedCrosses":SHORT, **stats}
    return report


def qualify(bars):
    check_plan()
    checked(type(bars) is dict and list(bars) == list(FUNDS), "Need all five funds")
    reference = source_controls()
    checked(list(reference) == list(FUNDS) and len(DAYS) == 28 and SHORT in DAYS, "Reference dates changed")
    return {fund: compare_fund(bars[fund], *reference[fund], daily(original(fund, "daily")[0]))
            for fund in FUNDS}
