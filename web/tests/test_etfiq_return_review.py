"""Exercise the independent replay without access to any private price files."""
from decimal import Decimal as D
from importlib import import_module
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
review=import_module("verify-etfiq-returns")


def bar(close, cash=0):
    return ((D(100),D(120),D(80),D(close),D(1000),D(10)),D(cash))


class MonthlyReview(unittest.TestCase):
    def test_starting_distribution_does_not_accrue(self):
        self.assertEqual(review.calculate([bar(100, 8), bar(100)]), [0, 0, 0])

    def test_exit_distribution_on_previous_close(self):
        a, b, c = review.calculate([bar(100), bar(99, 1)])
        self.assertEqual((a, b, c), (0, 0, 0))
        self.assertEqual(review.calculate([bar(100), bar(99, 1)], True), [-1, -2, 2])

    def test_reset_differs_from_period_multiple(self):
        # +10%, followed by -10%. Multiplying -1% by either signed factor is wrong.
        self.assertEqual(review.calculate([bar(100), bar(110), bar(99)]), [-1, -4, -4])
        with self.assertRaises(ValueError):
            review.calculate([bar(100), bar(50)])

    def test_match_requires_strictly_less_than_half_a_hundredth_bp(self):
        report = review.compare(dict(benchmark="0.00005",long=0,inverse="0.000049"), ["start","end"],
                                [bar(100), bar(99, 1)])
        self.assertEqual(report["matched"], [False, True, True])
        self.assertTrue(report["cashChangesMatch"] and report["cashNearer"] and report["sameRounded"])
        self.assertEqual(report["exDates"],["end"])
        self.assertEqual(report["errorBp"], [0.01,0.0,0.0])

    def test_changed_overlap_stops_the_longer_month(self):
        first, later = {"a":bar(100),"b":bar(102)}, {"b":bar(102),"c":bar(105)}
        self.assertEqual(len(review.combine(first,later)),3)
        for changed in (bar(102,1),bar("102.01")):
            with self.assertRaises(ValueError):
                review.combine(first, {**later,"b":changed})


class NativePath(unittest.TestCase):
    def setUp(self):
        self.m = import_module("verify-native-returns")

    def test_fixed_month_includes_short_close_and_excludes_holiday(self):
        days = self.m.dates(self.m.close.FIRST)
        self.assertEqual(len(days), 21)
        self.assertEqual(days[0], "2026-11-13")
        self.assertNotIn("2026-11-26", days)
        self.assertIn("2026-11-27", days)

    def test_use_preceding_price_and_no_entry_distribution(self):
        self.assertEqual(self.m.exact([100, 98, 96], [30, 2, 2]), [0, 0, 0])
        self.assertEqual(self.m.exact([100, 110, 99], [0, 0, 0]), [-1, -4, -4])
        with self.assertRaises(ValueError):
            self.m.exact([100, 99], [0, 100])

    def test_no_mixed_basis_and_strict_error(self):
        values={"a":(100,100),"b":(100,100)}
        self.assertEqual(self.m.basis_conflicts(values,dict(values,b=(101,100)),["a","b"]),
                         [dict(day="b",field="open")])
        ref=dict(fund="DIA",benchmark=0.00005,long=0.0,inverse=0.0)
        tape={"a":bar(100)[0],"b":bar(99)[0]}
        result=self.m.compare(ref,list(tape),tape,{"b":1})
        self.assertEqual(result["matched"],[False,True,True])
        self.assertEqual(result["errorBp"][0],0.01)
        self.assertTrue(result["cashNearer"])


if __name__=="__main__":
    unittest.main()
