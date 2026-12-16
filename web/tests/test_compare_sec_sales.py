import importlib.util
from pathlib import Path
import unittest


spec = importlib.util.spec_from_file_location(
    "compare_sec_sales", Path(__file__).resolve().parents[1] / "scripts" / "compare_sec_sales.py")
sales = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sales)


def proposal(owner="7", qty="100", title="Common Stock"):
    xml = f"""<edgarSubmission xmlns="http://www.sec.gov/edgar/ownership">
      <headerData><submissionType>144</submissionType><filerInfo><filer>
        <filerCredentials><cik>{owner}</cik></filerCredentials></filer></filerInfo></headerData>
      <formData><issuerInfo><issuerCik>42</issuerCik></issuerInfo>
        <noticeSignature><noticeDate>12/07/2026</noticeDate></noticeSignature><securitiesInformation>
          <securitiesClassTitle>{title}</securitiesClassTitle><approxSaleDate>12/07/2026</approxSaleDate>
          <noOfUnitsSold>{qty}</noOfUnitsSold><aggregateMarketValue>3600</aggregateMarketValue>
        </securitiesInformation></formData></edgarSubmission>"""
    return {"text": xml, **sales.FORM144["parse"](xml)}


def trade(quantity, code="S", day="2026-12-07", own="D", swap="0", title="Common"):
    return f"""<nonDerivativeTransaction><securityTitle><value>{title}</value></securityTitle>
        <transactionDate><value>{day}</value></transactionDate>
        <transactionCoding><transactionCode>{code}</transactionCode><transactionFormType>4</transactionFormType>
        <equitySwapInvolved>{swap}</equitySwapInvolved></transactionCoding>
        <transactionAmounts><transactionShares><value>{quantity}</value></transactionShares>
        <transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode></transactionAmounts>
        <ownershipNature><directOrIndirectOwnership><value>{own}</value></directOrIndirectOwnership></ownershipNature>
        </nonDerivativeTransaction>"""


def report(*rows, owners=("7",), cik="42"):
    people = "".join(f"""<reportingOwner><reportingOwnerId><rptOwnerCik>{owner}</rptOwnerCik>
      </reportingOwnerId></reportingOwner>""" for owner in owners)
    xml = f"""<ownershipDocument><documentType>4</documentType><periodOfReport>2026-12-06</periodOfReport>
        <issuer><issuerCik>{cik}</issuerCik></issuer>{people}
        <nonDerivativeTable>{''.join(rows)}</nonDerivativeTable></ownershipDocument>"""
    return {"text": xml, "filingDate": "2026-12-09", "reportDate": "2026-12-06"}


def compare(rows, notices=None, **override):
    return sales.compare({"cik": "0000000042", "amended": False, "from": "2026-12-01", "through": "2026-12-10",
                          "notices": notices or [proposal()], "filings": rows, **override})


class DisclosureComparison(unittest.TestCase):
    def test_combine_only_reported_direct_common_rows_on_the_proposed_day(self):
        actual = report(trade("49.50"), trade("50.5"), trade(100, own="I"), trade(100, code="F"),
                        trade(100, swap="1"), trade(100, day="2026-12-08"))
        self.assertEqual(compare([actual]), {"sameDayQuantity": 1})

    def test_no_transaction_or_other_filer_is_unknown(self):
        for rows in ([], [report(trade(100), owners=["88"])], [report(trade(5, own="I"))]):
            self.assertEqual(compare(rows), {"noComparableSale": 1})

    def test_require_same_quantity_and_unambiguous_share_class(self):
        self.assertEqual(compare([report(trade(66))]), {"quantityReview": 1})
        self.assertEqual(compare([report(trade(100, title="Class A Common Stock"))]), {"classReview": 1})
        self.assertEqual(compare([report(trade(100))], [proposal(qty="100.10")]), {"quantityReview": 1})

    def test_duplicate_notices_joint_report_and_multiple_reports_cannot_share_a_sale(self):
        f = report(trade(100))
        self.assertEqual(compare([f], [proposal(), proposal()]), {"ambiguous": 2})
        self.assertEqual(compare([f, f]), {"ambiguous": 1})
        self.assertEqual(compare([report(trade(100), owners=["7", "8"])]), {"ambiguous": 1})

    def test_issuer_amendment_and_incomplete_window_never_match(self):
        f = report(trade(100))
        self.assertEqual(compare([f], amended=True), {"amended": 1})
        self.assertEqual(compare([f], through="2026-12-05"), {"outsideWindow": 1})

    def test_invalid_xml_provenance_and_misdated_fields_fail_closed(self):
        f = report(trade(100))
        cases = [report(trade(100), cik="1000"), report(trade(100, day="2026-12-10")),
                 report(trade("NaN")), dict(f, text="<!DOCTYPE doc>" + f["text"]),
                 dict(f, reportDate="2026-12-02"), dict(f, text=f["text"].replace("<documentType>4", "<documentType>4/A"))]
        for item in cases:
            with self.assertRaises(ValueError):
                compare([item])
        with self.assertRaises(ValueError):
            compare([f], [dict(proposal(), proposals=[])])


if __name__ == "__main__":
    unittest.main()
