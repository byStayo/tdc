"""Synthetic counterexamples to early-close and price-basis assumptions."""
from decimal import Decimal as D
from importlib import import_module
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
review = import_module("check-marketparquet-short-day")
DAY = review.DAY
EARLY = D("100"), D("101")
LATE = (EARLY[0], D("101.05"))
REGULAR = ({DAY: EARLY}, {DAY: EARLY})


def compare(first=(LATE, LATE), repeat=(EARLY, EARLY), listing=(None, EARLY[1]), sample=EARLY, regular=REGULAR):
    return review.classify(sample, (EARLY[1], LATE[1]), listing,
                           tuple({DAY: row} for row in first), repeat, regular)


class ShortDay(unittest.TestCase):
    def test_hold_both_vintages_and_separate_tolerance_from_time(self):
        r = compare()
        self.assertEqual(r["changed"], [True, True])
        self.assertEqual(r["originalDifferences"], [])
        self.assertEqual(r["controls"]["first"]["matches"], ["later", "later"])
        self.assertEqual(r["controls"]["repeat"]["matches"], ["regular", "regular"])
        self.assertIsNone(r["listingOpen"])
        self.assertTrue(r["listingClose"])

    def test_equal_prints_cannot_identify_a_clock(self):
        self.assertEqual(review.mark(D(2), (D(2), D(2))), "both")
        self.assertEqual(review.mark(D(3), (D(2), D(2))), "neither")

    def test_mismatched_bases_are_kept_even_when_the_sign_is_identical(self):
        r = compare(repeat=(EARLY, LATE))
        self.assertEqual(r["repeatDifferences"], ["shareBasis"])
        self.assertEqual(r["controls"]["repeat"]["matches"], ["regular", "later"])
        self.assertFalse(r["controls"]["repeat"]["bothBasesAgree"])
        self.assertEqual(r["changed"], [True, False])

    def test_disagreement_in_either_source_fails_the_pair(self):
        other = (D("100.2"), D("101.4"))
        r = compare(regular=({DAY: other}, {DAY: other}))
        self.assertEqual(r["originalDifferences"], ["close", "open"])
        self.assertEqual(r["repeatDifferences"], ["close", "open"])
        self.assertEqual(compare(sample=(D("100.01"), D("99.99")))["repeatDifferences"], ["close", "direction"])

    def test_missing_split_comparison_is_not_a_pass(self):
        with self.assertRaises(ValueError):
            compare(first=(EARLY,))
        with self.assertRaises(ValueError):
            compare(regular=REGULAR[:1])

    def test_invalid_original_stops_the_check_before_accessing_the_sample(self):
        with patch.object(review, "verify_seal", side_effect=ValueError("altered")):
            with self.assertRaisesRegex(ValueError, "altered"):
                review.review()


if __name__ == "__main__":
    unittest.main()
