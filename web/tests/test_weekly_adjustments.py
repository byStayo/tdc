"""No real quotes or accounts required."""
from datetime import datetime, timezone
from decimal import Decimal
from importlib import import_module
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
review = import_module("check-weekly-adjustments")


class WeeklyBasis(unittest.TestCase):
    def setUp(self):
        # Tuesday distribution. Monday's open is entitled, Tuesday's is not.
        self.series = {
            "2026-12-11": {"open": 100, "close": 100},
            "2026-12-14": {"open": 100, "close": 100},
            "2026-12-15": {"open": 98, "close": 98},
        }
        self.split = {
            "2026-12-06": {"open": 100, "close": 100},
            "2026-12-13": {"open": 100, "close": 98},
        }
        self.total = {
            "2026-12-06": {"open": 98, "close": 98, "day": "2026-12-11"},
            "2026-12-13": {"open": 100, "close": 98, "day": "2026-12-15"},
        }
        self.cash = {"2026-12-15": Decimal(2)}

    def result(self):
        return review.inspect_fund("IWM", self.series, self.split, self.total, self.cash)

    def test_week_wide_shift_matches_event_but_fails_monday(self):
        r = self.result()
        self.assertEqual((r["splitMatches"], r["fields"]), (4, 4))
        self.assertEqual((r["currentStepMatches"], r["sameAdjustmentAcrossExDate"]), (1, 1))
        self.assertEqual((r["contractOpens"], r["contractCloses"]), (1, 2))
        self.total["2026-12-13"]["open"] = 98
        r = self.result()
        self.assertEqual((r["contractOpens"], r["sameAdjustmentAcrossExDate"]), (2, 0))

    def test_ex_close_and_previous_close_are_distinct_even_for_a_monday(self):
        self.cash = {"2026-12-14": Decimal(2)}
        self.series["2026-12-14"]["close"] = 198
        self.total["2026-12-06"].update(open=99, close=99)
        r = self.result()
        self.assertEqual((r["currentStepMatches"], r["contractCloses"], r["exAfterFirstSession"]), (1, 1, 0))
        self.cash["2026-12-14"] = Decimal("2.01")
        self.assertEqual(self.result()["currentStepMatches"], 0)

    def test_incomplete_week_data_does_not_absorb_the_next_dividend(self):
        self.total["2026-12-13"].update(day="2026-12-14", close=100)
        with self.assertRaisesRegex(ValueError, "later than chart"):
            self.result()
        self.cash = {}
        self.total["2026-12-06"].update(open=100, close=100)
        self.assertEqual(self.result()["contractCloses"], 2)
        self.total["2026-12-13"]["close"] = 98
        with self.assertRaisesRegex(ValueError, "different scale"):
            self.result()

    def test_one_missing_distribution_cannot_hide_another_in_the_same_week(self):
        self.cash["2026-12-14"] = Decimal(1)
        with self.assertRaisesRegex(ValueError, "stacked"):
            self.result()

    def test_sunday_and_friday_map_to_same_week_across_new_year(self):
        self.assertEqual(review.week("2025-12-28"), review.week("2026-01-02"))
        self.assertNotEqual(review.week("2026-01-02"), review.week("2026-01-05"))

    def test_wrong_chart_rejected_before_decode(self):
        now = datetime.now(timezone.utc)
        with self.assertRaisesRegex(ValueError, "Unexpected chart"):
            review.load_chart("IWM", "1Y", {"path":"stocks/chart?ticker=TLT&timeframe=1Y"}, now, now, [])

    def test_first_session_of_following_week_is_not_an_exposure(self):
        self.cash = {"2026-12-14": Decimal(2)}
        self.series["2026-12-14"]["close"] = 98
        self.assertEqual(self.result()["contractOpens"], 2)
        self.split["2026-12-13"]["open"] = Decimal("99.999")
        self.assertEqual(self.result()["splitMatches"], 3)


if __name__ == "__main__":
    unittest.main()
