import importlib.util
import os
import tempfile
import unittest
from http.client import IncompleteRead
from pathlib import Path
from unittest.mock import Mock, call
from urllib.error import HTTPError, URLError

spec = importlib.util.spec_from_file_location(
    "weekday_sec_flows", Path(__file__).resolve().parents[1] / "scripts" / "weekday-sec-flows.py")
weekday = importlib.util.module_from_spec(spec)
spec.loader.exec_module(weekday)


class SecWeekdayTests(unittest.TestCase):
    def setUp(self):
        self.sec = weekday.load_collector()
        self.scratch = tempfile.TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        self.sec.ROOT = Path(self.scratch.name)
        self.source = Mock()
        self.pause = Mock()
        self.reader = weekday.WeekdayReader(self.source, self.pause)

    def test_only_the_interrupted_read_retries_with_a_fresh_buffer(self):
        self.source.get.side_effect = [b"first", IncompleteRead(b"wrong"), b"right",
                                       URLError(TimeoutError()), b"last", TimeoutError()]
        self.assertEqual(self.reader.get("a", 20), b"first")
        self.assertEqual(self.reader.get("b", 30), b"right")
        self.assertEqual(self.reader.get("c", 40), b"last")
        with self.assertRaises(TimeoutError):
            self.reader.get("d", 50)
        self.assertEqual(self.source.get.call_args_list, [
            call("a", 20), call("b", 30), call("b", 30), call("c", 40), call("c", 40), call("d", 50)])
        self.assertEqual(self.pause.call_args_list, [call(2), call(2)])
        self.assertEqual((self.reader.retries, self.reader.recovered), (2, 2))

    def test_no_extra_attempt_for_http_rejections_parse_errors_or_other_failures(self):
        failures = [HTTPError("a", code, "status", {}, None) for code in (403, 429, 503)]
        for failure in failures + [ValueError(), OSError(), URLError("certificate")]:
            self.source.get.side_effect = failure
            with self.assertRaises(type(failure)):
                self.reader.get("a", 100)
        self.assertEqual(self.reader.retries, 0)
        self.pause.assert_not_called()

    def test_a_second_interruption_stops_this_fund_and_preserves_four_others(self):
        def get(symbol, _limit):
            if symbol == "IWM":
                raise ConnectionResetError("Do not disclose request contents")
            return symbol.encode()

        self.source.get.side_effect = get
        self.sec.latest_from_sec = lambda client, s, cache: (client.get(s, 5).decode() + "-latest", s)
        def filing(root, symbol, accession, client, clock, reference):
            self.assertEqual(root, self.sec.ROOT)
            self.assertEqual(reference, symbol)
            self.assertEqual(accession, symbol + "-latest")
            self.assertIsNotNone(clock().tzinfo)
            return {"symbol": symbol, "accession": accession}
        self.sec.collect_filing = filing
        report = weekday.check_latest(self.sec, self.reader)
        self.assertEqual(report["withheld"], {"IWM": "ConnectionResetError"})
        self.assertEqual(set(report["funds"]), {"SPY", "DIA", "QQQ", "TLT"})
        self.assertEqual((report["status"], report["retries"], report["recovered"]), ("incomplete", 1, 0))
        self.assertNotIn("contents", str(report))
        self.assertEqual(self.source.get.call_count, 6)
        self.source.get.side_effect = lambda symbol, limit: symbol.encode()
        self.assertEqual(weekday.check_latest(self.sec, weekday.WeekdayReader(self.source))["status"], "verified")

    def test_a_second_publisher_makes_no_reads(self):
        lock = self.sec.collector_lock(self.sec.ROOT)
        try:
            report = weekday.check_latest(self.sec, self.reader)
        finally:
            os.close(lock)
        self.assertEqual(report["status"], "incomplete")
        self.assertIn("collection", report["withheld"])
        self.source.get.assert_not_called()


if __name__ == "__main__":
    unittest.main()
