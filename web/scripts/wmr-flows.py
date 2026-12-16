"""Offline check of World Money Roadmap's ETF transcription against original N-PORTs.

A matching row corroborates an ordered B.6 slot. It cannot establish original
public availability, the issuer's slot convention or an independent vote.
"""
import hashlib
import importlib
import re
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_EVEN, localcontext
from xml.etree import ElementTree as ET

sec = importlib.import_module("collect-sec-etf-flows")
FLOW_SHA = "95d19b97e24feaa8da0e751da0b8cd138b70178f4fd0a974c6720106c60db128"
AUX = "flow-accessions"


def check_rows(symbol, receipt, xml, rows):
    if hashlib.sha256(xml).hexdigest() != receipt["xmlSha256"]:
        raise ValueError("Different N-PORT original")
    data = sec.one(ET.fromstring(xml), "formData/fundInfo")
    end = sec.iso_day(receipt["periodEnd"])
    base = end.year * 12 + end.month - 3
    ordered = sorted(rows, key=lambda r: r["month"])
    if len(ordered) != 3:
        raise ValueError("Expected three months per accession")
    assets = {row["net_assets_usd_at_period_end"] for row in ordered}
    if len(assets) != 1:
        raise ValueError("Inconsistent quarter-end assets")

    def rounded(value):
        return str(value.quantize(Decimal(1), rounding=ROUND_HALF_EVEN))

    with localcontext() as ctx:
        ctx.prec = 40
        if assets != {""} and assets != {rounded(Decimal(sec.value(data, "netAssets")))}:
            raise ValueError("Unexpected quarter-end assets")
        for slot, row in enumerate(ordered, 1):
            year, month = divmod(base + slot - 1, 12)
            if (row["ticker"] != symbol or row["report_period_end"] != receipt["periodEnd"] or
                    row["month"] != f"{year:04}-{month + 1:02}" or
                    row["filing_url"] != sec.urls(sec.FUNDS[symbol], receipt["accession"])[0]):
                raise ValueError("Fund, date or SEC reference mismatch")
            attrs = sec.one(data, f"mon{slot}Flow").attrib
            sales, redemptions, reinvested = [Decimal(attrs[k]) for k in ("sales", "redemption", "reinvestment")]
            actual = [row[k] for k in ("sales_usd", "redemptions_usd", "reinvestments_usd", "net_flow_usd")]
            # WMR excludes reinvestments and rounds each amount, including net, independently.
            if actual != list(map(rounded, (sales, redemptions, reinvested, sales - redemptions))):
                raise ValueError(f"SEC B.6 slot differs for {symbol} {slot}")
    return assets != {""}


def compare(wmr, root, rows, capture=False):
    native = root / sec.ROOT.relative_to(wmr.WEB)
    roots = (native, native.parent / "issuer-diagnostic-v1" / "quarters", root / wmr.DIR / AUX)
    by_fund = {}
    checked = []
    reader = sec.SecReader() if capture else None
    for symbol, fund in sec.FUNDS.items():
        groups = {}
        for row in rows:
            if row["ticker"] != symbol:
                continue
            ref = row["filing_url"]
            accession = ref.rsplit("/", 1)[-1].removesuffix("-index.htm")
            if not sec.ACCESSION.fullmatch(accession) or ref != sec.urls(fund, accession)[0]:
                raise ValueError("Unexpected EDGAR filing reference")
            groups.setdefault(accession, []).append(row)
        if len(groups) != 2:
            raise ValueError("Expected two quarterly filings per fund")
        periods = []
        for accession, months in groups.items():
            path = next((p / symbol / accession for p in roots if (p / symbol / accession).exists()), None)
            if path is None:
                if not reader:
                    raise FileNotFoundError("Missing SEC comparison original")
                sec.private_dir(roots[-1])
                sec.collect_filing(roots[-1], symbol, accession, reader.get, lambda: datetime.now(timezone.utc))
                path = roots[-1] / symbol / accession
            receipt = sec.read_receipt(path, symbol)
            present = check_rows(symbol, receipt, sec.protected(path / "filing.xml", 8_000_000), months)
            periods.append((receipt["periodEnd"], present))
            checked.append(sec.timestamp(receipt["verifiedAt"]))
        (first, prior_assets), (last, current_assets) = sorted(periods)
        a, b = sec.iso_day(first), sec.iso_day(last)
        if 12 * (b.year - a.year) + b.month - a.month != 3 or prior_assets or not current_assets:
            raise ValueError("Unreviewed coverage or net asset pattern")
        by_fund[symbol] = {"firstQuarterEnd": first, "lastQuarterEnd": last, "months": 6}
    return {"status": "matched_sec_slots", "funds": by_fund, "filings": len(checked),
            "months": 3 * len(checked), "netAssetQuarters": len(by_fund),
            "lastSecCheckAt": sec.utc(max(checked)), "independentVotes": 0}


def audit(wmr, root, inventory, refresh=False, capture=False):
    directory = inventory["versions"]["listing"]
    if inventory["status"] == "review_required" and "listing" in inventory["changed"]:
        return {"status": "directory_review_required"}
    cutoff = datetime.now(timezone.utc)
    _, original = wmr.original(root, "listing", directory, cutoff)
    wmr.licence(original)
    text = wmr.reports.plain(original)
    if not re.search(r"etf-flows-nport\.csv.{0,260}WMR’s compilation is CC BY 4\.0 .{0,30}Columns ticker, fund_name, month,", text):
        raise ValueError("Check the WMR N-PORT compilation attribution")
    meta, rows = (wmr.collect(root, "flows") if refresh else wmr.read(root, "flows", FLOW_SHA, cutoff))
    version = {"sha256": meta["sha256"], "retrievedAt": meta["retrievedAt"]}
    if meta["sha256"] != FLOW_SHA:
        return {**version, "status": "flow_review_required"}
    return {**version, **compare(wmr, root, rows, capture)}
