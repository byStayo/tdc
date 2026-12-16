"""Check a three-month measurement in the presence of a year-to-date value."""
import importlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
m = importlib.import_module("verify-issuer-margins")
NOW = m.sec.timestamp("2026-12-13T17:27:00Z")
DECLARATIONS = """
<xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:g="http://fasb.org/us-gaap/2026"
      xmlns:d="http://xbrl.sec.gov/dei/2026" xmlns:i="http://www.xbrl.org/2003/iso4217">
<unit id="u"><measure>i:USD</measure></unit>
<context id="c"><entity><identifier scheme="http://www.sec.gov/CIK">0001318605</identifier></entity>
<period><startDate>2026-07-01</startDate><endDate>2026-09-30</endDate></period></context>
<context id="y"><entity><identifier scheme="http://www.sec.gov/CIK">0001318605</identifier></entity>
<period><startDate>2026-01-01</startDate><endDate>2026-09-30</endDate></period></context>
<d:DocumentType contextRef="y">10-Q</d:DocumentType>
<d:DocumentPeriodEndDate contextRef="y">2026-09-30</d:DocumentPeriodEndDate>
<d:EntityCentralIndexKey contextRef="y">0001318605</d:EntityCentralIndexKey>
<d:DocumentFiscalYearFocus contextRef="y">2026</d:DocumentFiscalYearFocus>
<d:DocumentFiscalPeriodFocus contextRef="y">Q3</d:DocumentFiscalPeriodFocus>
<g:OperatingIncomeLoss contextRef="y" unitRef="u">230</g:OperatingIncomeLoss>
<g:OperatingIncomeLoss contextRef="c" unitRef="u">51</g:OperatingIncomeLoss>
<g:Revenues contextRef="c" unitRef="u">2000</g:Revenues>
<g:RevenueFromContractWithCustomerExcludingAssessedTax contextRef="c" unitRef="u">2000</g:RevenueFromContractWithCustomerExcludingAssessedTax>
</xbrl>
"""


def actual(raw):
    return m.margin(raw.encode(), 3, "2026-07-01", "2026-09-30")


class IssuerMarginTests(unittest.TestCase):
    def test_margin_requires_both_revenue_tags_real_entity_context_and_unchanged_period(self):
        self.assertEqual(actual(DECLARATIONS), 26)
        for before, after in [
            ("i:USD", "i:EUR"), ("0001318605", "0001318604"), ("Q3", "Q2"),
            ("2000</g:Revenues>", "2050</g:Revenues>"),
            ("2026-07-01", "2026-01-01"), ("10-Q", "10-K"),
            ("</identifier>", "</identifier><segment/>"),
            ("</xbrl>", '<g:OperatingIncomeLoss contextRef="c" unitRef="u">50</g:OperatingIncomeLoss></xbrl>'),
        ]:
            with self.subTest(before=before), self.assertRaises(ValueError):
                actual(DECLARATIONS.replace(before, after))

    def test_matching_share_class_and_an_intact_nport_position_are_both_required(self):
        row = """<invstOrSec><cusip>88160R101</cusip><identifiers><isin value="US88160R1014"/></identifiers>
        <name>Tesla, Inc.</name><assetCat>EC</assetCat><payoffProfile>Long</payoffProfile><invCountry>US</invCountry>
        <curCd>USD</curCd><units>NS</units><balance>20</balance><valUSD>1000</valUSD><pctVal>1.516</pctVal></invstOrSec>"""
        with TemporaryDirectory() as root:
            folder = Path(root) / ".consensus/private-sec-etf-flows/v1/SPY" / m.HOLDINGS["SPY"]
            folder.mkdir(parents=True)
            for directory in (folder.parent.parent.parent, folder.parent.parent, folder.parent):
                directory.chmod(0o700)

            def read(inner):
                data = ('<doc xmlns="http://www.sec.gov/edgar/nport">' + inner + "</doc>").encode()
                receipt = {"symbol": "SPY", "periodEnd": "2026-09-30", "xmlSha256": m.sha(data),
                           "verifiedAt": "2026-12-01T12:00:00Z"}
                with patch.object(m.sec, "read_receipt", return_value=receipt), patch.object(m.sec, "protected", return_value=data):
                    return m.holding(Path(root), "SPY", NOW)

            self.assertEqual(read(row)[1], 152)
            for broken in ("", row + row, row.replace("Long", "Short"), row.replace("014", "015"),
                           row.replace("88160R101</", "999999999</"), row.replace(">20<", ">0<")):
                with self.assertRaises(ValueError):
                    read(broken)

    def test_delivery_update_cannot_claim_results(self):
        release = (b"Item 2.02 Results of Operations and Financial Condition. On October 21, 2026, Tesla, Inc. released its "
                   b"financial results for the quarter ended September 30, 2026 by posting its Third Quarter 2026 Update")
        args = ("2026-09-30", "2026-10-21", "third")
        m.release(release, *args)
        for a, b in [(b"financial results", b"deliveries"), (b"September", b"June"), (b"Third", b"Second")]:
            with self.assertRaises(ValueError):
                m.release(release.replace(a,b), *args)

    def test_analyst_facts_require_original_digest_and_strict_publication_order(self):
        sample = {"method": "reviewed-tesla-operating-margin-2026-v1", "reviewedAt": "2026-12-13T17:20:12Z",
                  "facts": [{"url": m.IR.format(p[0]), "period": f"2026Q{i}", "published": p[3][:8]+"15",
                             "meanTenths": 40, "contributors": 16} for i,p in enumerate(m.PERIODS,1)]}
        def read(data,stamp=NOW):
            raw=json.dumps(data).encode()
            with patch.object(m,"REVIEW",m.sha(raw)):
                return m.forecasts(raw,stamp)
        self.assertEqual(read(sample),sample)
        with self.assertRaises(ValueError):
            m.forecasts(json.dumps(sample).encode(),NOW)
        with self.assertRaises(ValueError):
            read(sample,m.sec.timestamp("2026-12-13T17:20:11Z"))
        for key,value in [("published","2026-10-21"),("published","2026-09-30"),
                          ("period","2026"),("contributors",2),("meanTenths",True),("url",m.IR.format("first"))]:
            changed = json.loads(json.dumps(sample))
            changed["facts"][2][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                read(changed)
