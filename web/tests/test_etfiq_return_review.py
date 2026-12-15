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


if __name__=="__main__":
    unittest.main()
