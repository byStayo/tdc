from decimal import Decimal as D
from pathlib import Path
import runpy
import sys
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
sample = runpy.run_path(str(SCRIPTS / "compare-marketparquet-samples.py"))
parse = sample["parse"]
compare = sample["compare"]


class SourceComparison(unittest.TestCase):
    def setUp(self):
        self.days = sample["DAYS"][:7]
        self.prices = {day: (D(100), D("99.50")) for day in self.days}
        self.controls = tuple((self.prices.copy(), self.prices.copy()) for _ in range(2))
        self.cash = {self.days[2]: D("0.75")}

    def results(self):
        return compare(self.prices, self.controls, self.cash, self.days)

    def test_exact_five_fund_sample_only(self):
        bars = {symbol: dict(open=10, close=D("11.5")) for symbol in sample["FUNDS"]}
        row = dict(session=self.days[0], sha256="a" * 64, bars=bars)
        self.assertEqual(parse([row])["SPY"][self.days[0]], (D(10), D("11.5")))
        with self.assertRaises(ValueError):
            parse([row, row])
        for price in (True, "3", -1, D("Infinity"), D("NaN")):
            bars["SPY"]["close"] = price
            with self.assertRaises(ValueError):
                parse([row])
        bars.pop("SPY")
        with self.assertRaises(ValueError):
            parse([row])

    def test_no_bridging_a_gap_or_approving_a_missing_ex_date(self):
        del self.prices[self.days[2]]
        result = self.results()
        self.assertEqual(result["windows"]["daily"]["complete"], 6)
        self.assertEqual(result["windows"]["weekly"]["complete"], 0)
        self.assertIsNone(result["cashChecks"][self.days[2]])

    def test_ex_date_requires_matching_previous_close_and_excludes_opening_purchase(self):
        result = self.results()
        self.assertTrue(result["cashChecks"][self.days[2]])
        self.assertEqual(result["windows"]["weekly"]["includesDistribution"], 2)
        self.assertEqual(result["windows"]["daily"]["includesDistribution"], 0)
        self.assertEqual(result["windows"]["weekly"]["checkedWithinLimits"], 3)
        self.cash[self.days[2]] = D("0.20")
        self.prices[self.days[1]] = (D(100), D("99.60"))
        result = self.results()
        self.assertFalse(result["cashChecks"][self.days[2]])
        self.assertEqual(result["windows"]["weekly"]["checkedWithinLimits"], 1)
        self.assertNotIn(self.days[1], result["differences"])

    def test_one_disagreement_with_either_control_excludes_entire_affected_window(self):
        self.controls[1][1][self.days[1]] = (D(99), D(101))
        self.controls[0][0][self.days[4]] = (D(98), D(101))
        result = self.results()
        self.assertEqual(result["differences"][self.days[1]], ["shareBasis"])
        self.assertEqual(result["differences"][self.days[4]], ["close", "direction", "open", "shareBasis"])
        self.assertEqual(result["windows"]["daily"]["directionMatches"], 6)
        self.assertEqual(result["windows"]["weekly"]["checkedWithinLimits"], 0)
        self.assertNotIn("99.50", str(result))

    def test_calendar_identity_is_mandatory(self):
        del self.controls[1][0][self.days[1]]
        with self.assertRaises(ValueError):
            self.results()


if __name__ == "__main__":
    unittest.main()
