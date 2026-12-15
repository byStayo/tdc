"""Check the exact N-PORT electronic filing, option references and contract units. Stdin only."""
import base64
from datetime import timedelta
from decimal import Decimal, ROUND_HALF_UP, localcontext
from importlib import import_module
import json
import re
import sys
from types import SimpleNamespace
from xml.etree import ElementTree as ET

sec = import_module("collect-sec-etf-flows")
NS, one, value = sec.NS, sec.one, sec.value
FUNDS = {
    "EPI": (1081400, "ALLSPRING FUNDS TRUST", "811-09253", "549300XROIY0CTN7RZ24",
            "S000080418", "C000242810", "254900U9NBAX9HQY4606", "Allspring Managed Account CoreBuilder Shares Series EPI",
            ("QQQ", "IWM", "DIA"), "Written", "Call"),
    "THRV": (2071107, "Thrive Series Trust", "811-24093", "529900ODPUDT6NC61J41",
             "S000094663", "C000263198", "5299003FQ43X8A0PL038", "Prospera Income ETF",
             ("SPY", "TLT"), "Purchased", "Put"),
}
REFERENCES = {
    "SPY": ("US78462F1030", "State Street SPDR S&P 500 ETF", "State Street SPDR S&P 500 ETF Trust"),
    "QQQ": ("US46090E1038", "Invesco QQQ Trust", "Invesco QQQ Trust"),
    "IWM": ("US4642876555", "iShares Russell 2000 ETF", "iShares Russell 2000 ETF"),
    "DIA": ("US78467X1090", "State Street SPDR Dow Jones Industrial Average ETF Trust",
            "State Street SPDR Dow Jones Industrial Average ETF Trust"),
    "TLT": ("US4642874329", "iShares 20+ Year Treasury Bond", "iShares 20+ Year Treasury Bond ETF"),
}


TITLES = {
    "SPY": REFERENCES["SPY"][2], "QQQ": "INVESCO QQQ TRUST SERIES 1",
    "DIA": "STATE STREET SPDR DOW JONES IN", "IWM": "ISHARES RUSSELL 2000 ETF",
    "TLT": REFERENCES["TLT"][2],
}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def amount(parent, key):
    raw = value(parent, key)
    check(re.fullmatch(r"-?\d{1,17}(?:\.\d{1,14})?", raw), "Invalid numeric field")
    return Decimal(raw)


def read_filing(code, period, xml):
    (cik, name, number, reg_lei, series, share_class, lei, title, wanted, position, option) = FUNDS[code]
    check(0 < len(xml) <= 1500000 and not re.search(rb"<!DOCTYPE|<!ENTITY|\x00", xml, re.I), "Invalid XML")
    root = ET.fromstring(xml.decode("utf-8"))
    check(root.tag == NS+"edgarSubmission", "Wrong document")
    head = one(root, "headerData")
    info = one(root, "formData/genInfo")
    filer = one(head, "filerInfo")
    check(value(head, "submissionType") == "NPORT-P" and value(head, "isConfidential") == "false" and
          value(filer, "filer/issuerCredentials/cik") == str(cik).zfill(10) and
          value(filer, "seriesClassInfo/seriesId") == series and
          value(filer, "seriesClassInfo/classId") == share_class and
          (value(info, "regCik"), value(info, "regName"), value(info, "regFileNumber"), value(info, "regLei")) ==
          (str(cik).zfill(10), name, number, reg_lei) and
          (value(info, "seriesId"), value(info, "seriesLei"), value(info, "seriesName")) == (series, lei, title) and
          value(info, "isFinalFiling") == "N" and value(info, "repPdDate") == period,
          "Wrong fund, filing type, series or period")
    end = sec.iso_day(period)
    year_end = sec.iso_day(value(info, "repPdEnd"))
    check(period[4:] in ("-03-31", "-06-30", "-09-30", "-12-31") and
          year_end.strftime("%m-%d") == ("03-31" if code == "EPI" else "12-31") and
          0 <= (year_end-end).days < 366, "Invalid reporting period")
    assets = one(root, "formData/fundInfo")
    nav = amount(assets, "netAssets")
    total, debt = amount(assets, "totAssets"), amount(assets, "totLiabs")
    check(nav > 0 and debt >= 0 and total-debt == nav, "Unreconciled net assets")
    rows = one(root, "formData/invstOrSecs").findall(NS+"invstOrSec")
    check(0 < len(rows) <= 2000 and len(rows) == len(list(root.iter(NS+"invstOrSec"))), "Unaccounted holdings")
    by_etf = {k: {} for k in wanted}
    seen = 0
    for row in rows:
        derivative = row.find(NS+"derivativeInfo")
        if derivative is None:
            check(value(row, "assetCat") != "DE" and value(row, "units") != "NC", "Missing contract")
            continue
        check(len(one(row, "derivativeInfo")) == 1 and value(row, "assetCat") == "DE" and
              value(row, "units") == "NC" and value(row, "curCd") == "USD" and
              value(row, "invCountry") == "US" and value(row, "isRestrictedSec") == "N", "Invalid option units")
        leg = one(derivative, "optionSwaptionWarrantDeriv")
        check(leg.get("derivCat") == "OPT" and
              all(child.tag in {NS+key for key in ("counterparties", "putOrCall", "writtenOrPur", "descRefInstrmnt",
                  "shareNo", "exercisePrice", "exercisePriceCurCd", "expDt", "delta", "unrealizedAppr")} for child in leg),
              "Unreviewed derivative or exercise basis")
        seen += 1
        reference = one(leg, "descRefInstrmnt")
        check(len(reference) == 1, "Ambiguous underlying")
        if reference.find(NS+"indexBasketInfo") is not None:
            # Mini-SPX relates to the index. It is not a position in the ETF.
            check(code == "EPI" and value(reference, "indexBasketInfo/indexName") == "S&P 500 Mini Index" and
                  value(reference, "indexBasketInfo/indexIdentifier").upper() == "XSP INDEX" and
                  value(row, "title") == "S+P 500 MINI INDEX", "Unreviewed index")
            continue
        ref = one(reference, "otherRefInst")
        ids = one(ref, "identifiers")
        isin = one(ids, "isin").attrib["value"]
        ticker, = [k for k in wanted if REFERENCES[k][0] == isin]
        check(value(row, "title") == TITLES[ticker] and
              (isin, value(ref, "issuerName"), value(ref, "issueTitle")) == REFERENCES[ticker] and
              one(ids, "cusip").attrib["value"] == isin[2:11] and len(ids) in (2,3) and
              (len(ids) == 2 or one(ids, "ticker").attrib["value"] == ticker), "Underlying mismatch")
        check(value(leg, "putOrCall") == option and value(leg, "writtenOrPur") == position and
              value(leg, "exercisePriceCurCd") == "USD" and amount(leg, "shareNo") == 100,
              "Changed side, contract size or currency")
        count, strike = amount(row, "balance"), amount(leg, "exercisePrice")
        expiry = sec.iso_day(value(leg, "expDt"))
        check(count == int(count) and (count < 0 if position == "Written" else count > 0)
              and 0 < strike < 100000 and end < expiry <= end + timedelta(days=93),
              "Invalid strike, position size, side or expiry")
        legs = by_etf[ticker]
        check((expiry, strike) not in legs, "Repeated option contract")
        legs[expiry, strike] = abs(count) * 100 * strike
    check(seen == len(list(root.iter(NS+"optionSwaptionWarrantDeriv"))), "Unaccounted option")
    result = {}
    for ticker, contracts in by_etf.items():
        check(0 < len(contracts) <= 100, "No comparable ETF options")
        bps = (sum(contracts.values())*10000/nav).to_integral_value(rounding=ROUND_HALF_UP)
        result[ticker] = dict(lines=len(contracts), basisPoints=int(bps),
                              finalExpiry=max(k[0] for k in contracts).isoformat())
    return result


def unbox(data, limit):
    check(isinstance(data, str) and 0 < len(data) <= (limit+2)//3*4, "Invalid original size")
    body = base64.b64decode(data, validate=True)
    check(len(body) <= limit, "Original too large")
    return body


def inspect(batch):
    check(set(batch) == set(FUNDS), "Need both funds")
    reports = []
    for code, settings in FUNDS.items():
        fund = SimpleNamespace(cik=settings[0], series=settings[4])
        block = batch[code]
        check(set(block) == {"series", "submissions", "originals"} and len(block["originals"]) == 2,
              "Need the series, submission history and two reports")
        listing = sec.listed_series(unbox(block["series"], 300000), fund)
        submissions = json.loads(unbox(block["submissions"], 2000000))
        check(submissions["name"] == settings[1], "Wrong submissions issuer")
        latest, _ = sec.select_latest(submissions, fund, listing)
        reports_for_series = []
        table = submissions["filings"]["recent"]
        for i, acc in enumerate(table["accessionNumber"]):
            if acc in listing:
                check(table["form"][i] in sec.FORM and table["filingDate"][i] == listing[acc], "Inconsistent inventory")
                reports_for_series.append((table["reportDate"][i], acc, table["form"][i], table["acceptanceDateTime"][i]))
        ordered = sorted(reports_for_series, reverse=True)
        check(len(ordered) >= 2 and ordered[0][1] == latest and
              ordered[0][0] != ordered[1][0] and (len(ordered) == 2 or ordered[1][0] != ordered[2][0]),
              "Unsupported restatement or duplicate report")
        check(all(acc in {r[1] for r in ordered} or listing[acc] < ordered[1][0] for acc in listing),
              "Recent filing not in the submissions inventory")
        for item, (period, acc, form, accepted) in zip(block["originals"], ordered[:2]):
            check(set(item) == {"accession","index","document"} and acc == item["accession"] and form == "NPORT-P",
                  "Unexpected primary or amended document")
            header = sec.filing_header(unbox(item["index"], 300000), fund, acc)
            check(header["filed"] == listing[acc] and header["form"] == form and
                  sec.timestamp(header["acceptedAt"]) == sec.timestamp(accepted) and header["periodEnd"] == period,
                  "Index disagrees with SEC submission clocks")
            checked = read_filing(code, period, unbox(item["document"], 1500000))
            reports.append(dict(fund=code, period=period, accession=acc, accepted=accepted,
                                filed=listing[acc], positions=checked))
    return reports


if __name__ == "__main__":
    with localcontext() as ctx:
        ctx.prec = 80
        print(json.dumps(inspect(json.load(sys.stdin)), separators=(",",":")))
