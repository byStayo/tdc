import csv
from datetime import date, datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import analyst_distance as evidence

start = date(2026, 8, 14)
days = [(start + timedelta(days=i)).isoformat() for i in range(130)
        if (start + timedelta(days=i)).weekday() < 5][:84]
at = datetime(2026, 12, 15, 13, tzinfo=timezone.utc)


def example(day, target, **overrides):
    report = dict(firm="Example Research", ticker="ABC", company="Alpha & Beta Corp.", rating_as_published="",
                  target=target, said_date=day, due_date=(date.fromisoformat(day)+timedelta(days=365)).isoformat(),
                  horizon_note=evidence.DEFAULT, source_name="Test", source_url="https://example.com/"+day, status="open")
    report.update(overrides)
    return [report[k] for k in evidence.columns]


def parse(*rows):
    f = StringIO(newline="")
    writer = csv.writer(f, quoting=csv.QUOTE_ALL)
    writer.writerow(evidence.columns)
    writer.writerows(rows)
    return evidence.targets(f.getvalue(), days, at)


def matches(*rows):
    return evidence.pairs(parse(*rows), {"ABC": "ALPHAANDBETA"}, days)


class AnalystTests(unittest.TestCase):
    def setUp(self):
        self.first = example(days[1], "100")
        self.second = example(days[-3], "101")
        self.third = example(days[-1], "104")

    def test_same_house_same_issuer_latest_two_dates(self):
        items = matches(self.first, self.second, self.third)
        self.assertEqual([(i["earlier"], i["later"], i["first"], i["last"]) for i in items],
                         [(days[-3], days[-1], "101", "104")])
        for invalid in ({"ticker": "XYZ"}, {"company": "Alpha Corp."}, {"firm": "Another Bank"},
                        {"status": "retracted"}, {"horizon_note": "stated in the report"}):
            self.assertEqual(matches(self.second, example(days[-1], "90", **invalid)), [])

    def test_no_cherry_picking_around_ambiguous_or_duplicate_reports(self):
        self.assertEqual(matches(self.first, self.second, self.third, example(days[-1], "105")), [])
        repeat = example(days[-1], "104.00", source_url="https://example.com/copy")
        self.assertEqual(len(matches(self.second, self.third, repeat)), 1)
        copied_link = example(days[-1], "104", source_url="https://example.com/"+days[-3])
        self.assertEqual(matches(self.first, self.second, self.third, copied_link), [])

    def test_nontrading_second_date_blocks_the_pair(self):
        between = next((start+timedelta(days=i)).isoformat() for i in range(5,20)
                       if (start+timedelta(days=i)).weekday()==6)
        self.assertEqual(matches(self.first, example(between, "100"), self.third), [])

    def test_reject_changed_format_status_chronology_and_horizon(self):
        for bad in ({"status": "unverified"}, {"due_date": days[0]}, {"horizon_note": "18 months"},
                    {"source_url": "not a link"}, {"source_url": "http://example.com/a"},
                    {"said_date": "2027-01-01"}, {"due_date": "2029-01-01"}):
            with self.assertRaises(ValueError):
                parse(self.first, example(days[-1], "101", **bad))
        for bad in ("-1", "0.000", "1e2", "NaN"):
            with self.assertRaises(ValueError):
                parse(self.first, example(days[-1], bad))
        with self.assertRaises(ValueError):
            parse(self.first)


if __name__ == "__main__":
    unittest.main()
