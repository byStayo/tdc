"""Guard the unit conversions and adjacent same-issuer fund columns."""
import gzip
from hashlib import sha256
import importlib
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
reports=importlib.import_module("verify-fund-reports")

SAMPLE=b"""iShares 10-20 Year Treasury Bond ETF iShares 20+ Year Treasury Bond ETF
Six Months Ended 08/31/26 (unaudited) Year Ended 02/28/26
Six Months Ended 08/31/26 (unaudited) Year Ended 02/28/26
OPERATIONS Net investment income $ 9,500 $ 7,700 $ 8,200 $ 25,500
Net realized loss ( 1,000 ) ( 2,200 ) ( 5,100 ) ( 2,450 )
Net change in unrealized appreciation (depreciation) ( 800 ) 20,100 ( 9,000 ) 2,400
Net increase (decrease) in net assets resulting from operations (700) 5,000 (5,900) 7,000
Decrease in net assets resulting from distributions to shareholders (7,700) (b) (15,000) (7,780) (b) (16,000)
CAPITAL SHARE TRANSACTIONS
20+ Year Treasury Bond ETF Six Months Ended 08/31/26 (unaudited) Year Ended 02/28/26 Year Ended
Net asset value, beginning of period $ 10.00
Net investment income (a) 1 .23
Net increase (decrease) from investment operations (0.50 )
Distributions from net investment income (c) (1.08 )
Net asset value, end of period $ 8.42
(a) Based on average shares outstanding.
(d) A portion may be deemed a return of capital or net realized gain
See notes to financial statements"""


class FundReports(unittest.TestCase):
    def test_all_statement_bytes_are_pinned_including_images(self):
        page = b'<div style="background-image:url(data:image/png;base64,AbG+9w==)">\n' + SAMPLE + b"</div>"
        stamp = sha256(page).hexdigest()
        result = reports.checked_statements(gzip.compress(page), stamp)
        self.assertNotIn(b"AbG+9w==", result)
        self.assertEqual(reports.fund_income(result), reports.fund_income(SAMPLE))
        for forged in [page.replace(b"AbG", b"AAG"), page.replace(b"8,200", b"8,300"), page + b" "]:
            self.assertRaises(ValueError, reports.checked_statements, gzip.compress(forged), stamp)
        large = page.replace(b"AbG+9w==", b"G"*540_000)
        self.assertEqual(reports.checked_statements(gzip.compress(large), sha256(large).hexdigest()), result)
        bad = b"<" + b"X"*2_100_000 + b">"
        self.assertRaises(ValueError, reports.checked_statements, gzip.compress(bad), sha256(bad).hexdigest())

    def test_quarter_and_units(self):
        doc=b"Third Quarter 2026 Guidance: Management expects revenues for the third quarter of 2026 to be in the range of $22.75 million to $25.6 million"
        self.assertEqual(reports.range_usd("QLYS",doc,"Third"),[22_750_000,25_600_000])
        self.assertRaises(ValueError,reports.range_usd,"QLYS",doc,"Fourth")
        self.assertRaises(ValueError,reports.range_usd,"QLYS",doc+doc,"Third")
        self.assertRaises(ValueError,reports.range_usd,"QLYS",doc.replace(b"25.6",b"20.6"),"Third")
        self.assertRaises(ValueError,reports.range_usd,"FROG",doc,"Third")

    def test_consolidated_usd_not_ytd_or_per_share(self):
        data=b"""CONDENSED CONSOLIDATED STATEMENTS OF OPERATIONS (unaudited) (in thousands, except per share data)
        Three Months Ended September 30, Nine Months Ended September 30, 2026 2025 2026 2025 Revenues $ 15,347 $ 12,345 $ 45,700"""
        reports.check_result("QLYS",data,15_347_000)
        for bad in [data.replace(b"thousands",b"millions"),data.replace(b"Three Months",b"Six Months"),data+data]:
            self.assertRaises(ValueError,reports.check_result,"QLYS",bad,15_347_000)
        self.assertRaises(ValueError,reports.check_result,"QLYS",data,45_700_000)

    def test_bond_fund_coverage_is_separate_from_return(self):
        row=reports.fund_income(SAMPLE)
        self.assertEqual((row["income"], row["paid"], row["operations"]), (8200,7780,-5900))
        self.assertEqual((row["earnedCents"],row["paidCents"],row["operationsCents"]),(123,108,-50))
        for a,b in [(b"8,200",b"8,201"),(b"8.42",b"8.41"),(b"7,780",b"8,201"),
                    (b"20+ Year",b"25+ Year"),(b"08/31/26",b"02/28/26"),(b"deemed",b"declared")]:
            self.assertRaises(ValueError,reports.fund_income,SAMPLE.replace(a,b))
        self.assertRaises(ValueError,reports.fund_income,SAMPLE+SAMPLE)


if __name__=="__main__":
    unittest.main()
