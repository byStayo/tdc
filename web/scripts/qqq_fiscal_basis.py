"""Compare the two reported asset bases without solving for a missing sale.

The schedules and shareholder statements report whole dollars. The monthly
data report cents. No estimate here is a price, flow, or return observation.
"""
from decimal import Decimal
import hashlib
import re
import xml.etree.ElementTree as ET


EXHIBITS = {
    "2025-12-31": ("December 31, 2025", "b32d649d304f5c62e2a58be599b874e1067d23e060d2f26ef528afdedff732ba"),
    "2026-06-30": ("June 30, 2026", "cbeee98834392bb88b518f6f20a28fef4091ce48c3f502c3d4bca89dca9dc896"),
}
CONTRACTS = ("commodity", "credit", "equity", "foreignExchg", "interestRt", "other")
INSTRUMENTS = ("forward", "future", "option", "swaption", "swap", "warrant", "other")
GAIN = ("netRealizedGain", "netUnrealizedAppr")
NUMBER = r"([1-9]\d{0,2}(?:,\d{3})+)"


def check(ok):
    if not ok:
        raise ValueError("Review the QQQ asset reconciliation against its original filing")


def dollars(n):
    return format(n.quantize(Decimal("0.01")), "f")


def amount(value):
    check(re.fullmatch(r"-?(?:0|[1-9]\d{0,14})(?:\.\d{1,8})?", value))
    d = Decimal(value)
    check(d == d.quantize(Decimal("0.01")))
    return d


def statement_balances(text, annual):
    unit = "year" if annual else "period"
    table = text.split("Statement of Changes in Net Assets For the ")
    check(len(table) == 2)
    body = table[1].split("Changes in Shares Outstanding:", 1)[0]
    pattern = (r"Net assets: Beginning of " + unit + " " + NUMBER + " " + NUMBER +
               r" End of " + unit + r" \$ " + NUMBER + r" \$ " + NUMBER + r" $")
    cells = re.findall(pattern, body)
    check(len(cells) == 1)
    opening, prior, close, comparison = [Decimal(x.replace(",", "")) for x in cells[0]]
    check(prior > 0 and opening == comparison)
    nav = re.findall(r"Total liabilities [\d,]+ Net Assets \$ " + NUMBER + " Net assets consist of:", text)
    check(len(nav) == 1 and close == Decimal(nav[0].replace(",", "")))
    def signed(label):
        value = re.findall(re.escape(label) + r" (?:\$ )?(\(?" + NUMBER + r"(?: \))?)(?= )", body)
        check(len(value) == 1)
        cell, unsigned = value[0]
        check(cell.startswith("(") == cell.endswith(")"))
        return Decimal(unsigned.replace(",", "")) * (-1 if cell.startswith("(") else 1)

    income = signed("Operations: Net investment income")
    gain = signed("Net realized gain") + signed("Change in net unrealized appreciation (depreciation)")
    paid = signed("Distributions to Shareholders from: Distributable earnings")
    sales = signed("Proceeds from shares sold") + signed("Value of shares repurchased")
    check(paid < 0 and opening + income + gain + paid + sales == close)
    return opening, close, income + paid, gain, sales


def schedule_assets(text, date):
    head = "NPORT-EX 2 edgar.htm EDGAR HTML Schedule of Investments (a) Invesco QQQ Trust SM , Series 1 (QQQ) "
    check(text.startswith(head + EXHIBITS[date][0] + " (Unaudited) "))
    nav = re.findall(r"NET ASSETS-100\.00% \$ " + NUMBER + " Investment Abbreviations:", text)
    check(len(nav) == 1)
    return Decimal(nav[0].replace(",", ""))


def gains(sec, fund):
    """B.5.c includes each breakdown. Add a derivative once, at the category level."""
    def pair(row):
        check(set(row.attrib) == set(GAIN) and len(row) == 0)
        return tuple(amount(row.get(k)) for k in GAIN)

    info = sec.one(fund, "returnInfo")
    groups = sec.one(info, "monthlyReturnCats")
    check([g.tag for g in groups] == [sec.NS + k + "Contracts" for k in CONTRACTS])
    result = []
    for group in groups:
        expected = ["mon1", "mon2", "mon3"] + [k + "Category" for k in INSTRUMENTS]
        check([r.tag for r in group] == [sec.NS + key for key in expected])
        for category in list(group)[3:]:
            check([r.tag for r in category] == [sec.NS + "instrMon" + n for n in "123"])
    for month in "123":
        result.append(pair(sec.one(info, "othMon" + month)))
        for group in groups:
            subtotal = pair(sec.one(group, "mon" + month))
            checks = [pair(sec.one(category, "instrMon" + month)) for category in list(group)[3:]]
            check(subtotal == tuple(map(sum, zip(*checks))))
            result.append(subtotal)
    return sum(x + y for x, y in result)


def read_exhibit(sec, source, row, index, reader=None):
    end = row["periodEnd"]
    check(hashlib.sha256(index).hexdigest() == row["indexSha256"])
    directory = sec.urls(sec.FUNDS["QQQ"], row["accession"])[0].rsplit("/", 1)[0]
    url = directory + "/edgar.htm"
    check(index.count(url.removeprefix("https://www.sec.gov").encode()) == 1)
    check(source["plain"](index).count(" 2 edgar.htm NPORT-EX ") == 1)
    save = source["ROOT"] / ("qqq-" + end + "-schedule.bin")
    raw = source["checked_file"](save, EXHIBITS[end][1], 500_000,
                                 (lambda: reader.get(url, 500_000)) if reader else None)
    return schedule_assets(source["plain"](raw), end)


def reconcile(sec, source, statements, rows, originals, reader=None):
    opening, march, *half = statement_balances(source["plain"](statements[False]), False)
    same, september, *annual = statement_balances(source["plain"](statements[True]), True)
    check(opening == same and len(originals) == 4 and
          [r["periodEnd"] for r in rows] == ["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"])
    reported = {"2026-03-31": march, "2026-09-30": september}
    results, quarters = [], []
    for (index, raw), row in zip(originals, rows):
        check(hashlib.sha256(raw).hexdigest() == row["xmlSha256"] and
              hashlib.sha256(index).hexdigest() == row["indexSha256"])
        fund = sec.one(ET.fromstring(raw), "formData/fundInfo")
        net = amount(sec.value(fund, "netAssets"))
        check(net > 0 and amount(sec.value(fund, "totAssets")) - amount(sec.value(fund, "totLiabs")) == net)
        end = row["periodEnd"]
        close = read_exhibit(sec, source, row, index, reader) if end in EXHIBITS else reported[end]
        difference = net - close
        # Unexplained changes also reflect income, dividends and valuation
        # timing. Inverting this identity to "repair" a sale is invalid.
        gain, sale = gains(sec, fund), Decimal(row["netShareSalesUsd"])
        remainder = close - opening - sale - gain
        quarters.append((remainder, gain, sale))
        results.append({"end": end, "sources": "NPORT-EX" if end in EXHIBITS else "shareholder statement",
                        "netAssetsDifferenceUsd": dollars(difference), "withinRounding": abs(difference) <= Decimal(".50"),
                        "remainingChangeUsd": dollars(remainder)})
        opening = close
    halves = []
    for i, reported in enumerate((half, [a - b for a, b in zip(annual, half)])):
        change, gain, sale = map(sum, zip(*quarters[i * 2:i * 2 + 2]))
        income_less_distributions, filed_gains, filed_flow = reported
        check(change + gain + sale == sum(reported))
        halves.append({"through": rows[i * 2 + 1]["periodEnd"],
                       "statementIncomeMinusDistributionsUsd": dollars(income_less_distributions),
                       "nportMinusStatementGainsUsd": dollars(gain - filed_gains),
                       "nportMinusStatementNetSalesUsd": dollars(sale - filed_flow)})
    return {"fund": "QQQ", "quarters": results, "halves": halves,
            "dailyObservationsAdded": 0, "approvedForModel": False}
