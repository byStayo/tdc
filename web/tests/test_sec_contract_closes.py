from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import sec_contract_closes as sec

DOC = dict(cik=19617, cusip="A1234B567", valueDate="2026-11-24", role="strike")
TERMS = ("iShares 20+ Year Treasury Bond ETF TLT UQ Equity A1234B567. "
         "Strike date: November 24, 2026 Trade date: November 27, 2026. "
         "Initial underlier level (the closing level of the underlier on the strike date): $10.02. "
         "The closing level of the underlier on November 24, 2026 was $10.02.")


class Check(unittest.TestCase):
    def test_strike_cannot_be_replaced_with_trade_date(self):
        self.assertEqual(sec.strike(DOC, TERMS), 1002)
        with self.assertRaises(ValueError):
            sec.strike(dict(DOC, valueDate='2026-11-27'), TERMS)
        for changed in [TERMS.replace("10.02", "10.03", 1), TERMS.replace("TLT", "QQQ"),
                        "This is not complete. " + TERMS, TERMS + TERMS]:
            with self.assertRaises(ValueError):
                sec.strike(DOC, changed)

    def test_the_guarantor_needs_a_matching_preliminary_definition(self):
        bank = dict(DOC, cik=1682472)
        form = ("iShares 20+ Year Treasury Bond ETF A1234B567 Pricing Date: November 24, 2026 Issue Date: later. "
                "Starting Value: NDX: 1 RTY: 1 SPX: 1 TLT: $12.34")
        earlier = ("A1234B567 iShares 20+ Year Treasury Bond ETF Pricing Date*: November 24, 2026. "
                   "With respect to the TLT, its Closing Market Price on the pricing date.")
        self.assertEqual(sec.strike(bank, form, earlier), 1234)
        for old in [None, earlier.replace("A1234B567", "A1234B568"),
                    earlier.replace("TLT", "SPX"), earlier.replace("24", "28")]:
            with self.assertRaises(ValueError):
                sec.strike(bank, form, old)

    def test_two_notes_are_one_day_and_checks_are_independent(self):
        price = {DOC["valueDate"]: {"execution": 100.15, "regular": 100}}
        second = dict(DOC, cusip="B1234B567")
        pair = [(DOC, 10015), (second, 10015)]
        rows = sec.comparison(pair, price)
        self.assertEqual(rows, [dict(session=DOC["valueDate"], contracts=2,
                                     executionAgrees=True, regularWithin15bp=True)])
        for wrong in [(DOC, 10015), (second, 10014)]:
            with self.assertRaises(ValueError):
                sec.comparison([(DOC, 10015), wrong], price)
        self.assertFalse(sec.comparison([(DOC, 10014)], price)[0]['executionAgrees'])
        self.assertFalse(sec.comparison([(DOC, 10016)], price)[0]['regularWithin15bp'])


if __name__ == "__main__":
    unittest.main()
