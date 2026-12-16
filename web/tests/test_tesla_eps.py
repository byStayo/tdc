"""Structural failures for EPS. Tests use synthetic tables and XBRL only."""
import importlib
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
eps = importlib.import_module("verify-tesla-eps")
head = "Q3-2025 Q4-2025 Q1-2026 Q2-2026 Q3-2026 "
gaap = eps.LABEL + "(GAAP) 0.02 0.03 0.04 0.05 (0.06) "
adjusted = eps.LABEL + "(non-GAAP) 0.05 0.06 0.03 0.02 0.01 "
text = (head + "YoY Total automotive revenues " + gaap + "- " + adjusted + "n/a " +
        head + "Net income attributable to common stockholders (GAAP) " + gaap +
        "Stock-based compensation expense, net of tax, per share 0.07 " + adjusted +
        "Shares used in EPS calculation, diluted (GAAP and non-GAAP)")
fact = '<u:EarningsPerShareDiluted contextRef="q" decimals="2" unitRef="d">-0.06</u:EarningsPerShareDiluted>'
xml = ("""<xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:u="http://fasb.org/us-gaap/2026">
<context id="q"><entity><identifier scheme="http://www.sec.gov/CIK">0001318605</identifier></entity>
<period><startDate>2026-07-01</startDate><endDate>2026-09-30</endDate></period></context>
<unit id="d"><divide><unitNumerator><measure>iso4217:USD</measure></unitNumerator>
<unitDenominator><measure>shares</measure></unitDenominator></divide></unit>""" + fact + "</xbrl>")


class Quarter(unittest.TestCase):
    def test_sign_and_basis(self):
        self.assertEqual(eps.exhibit(text, 3)[-1], (-6, 1))
        self.assertEqual(eps.quarterly_gaap(xml, "2026-07-01", "2026-09-30", 3), -6)

    def test_irregular_table(self):
        for bad in (text.replace(head, "", 1), text.replace("0.04", "0.05", 1),
                    text.replace(gaap, gaap + gaap), text.replace("0.02 0.01", "0.02 0.01 0.09"),
                    text.replace("non-GAAP", "GAAP"), text.replace("per share", "per unit")):
            with self.assertRaises(ValueError):
                eps.exhibit(bad, 3)
        with self.assertRaises(ValueError):
            eps.exhibit(text, 2)

    def test_no_segment_year_to_date_different_issuer_unit_or_duplicate(self):
        for bad in (xml.replace("07-01", "01-01"), xml.replace("0001318605", "0000000001"),
                    xml.replace("USD", "CAD"), xml.replace("shares", "pure"),
                    xml.replace(fact, fact+fact), xml.replace('decimals="2"', 'decimals="3"'),
                    xml.replace("</entity>", "<segment/></entity>"),
                    xml.replace("</context>", "<scenario/></context>")):
            with self.assertRaises(ValueError):
                eps.quarterly_gaap(bad, "2026-07-01", "2026-09-30", 3)


if __name__ == "__main__":
    unittest.main()
