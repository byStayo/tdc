from datetime import date, datetime, timezone
from hashlib import sha256
from importlib import import_module
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
c = import_module("verify-closing-inputs")


class ClosingTest(unittest.TestCase):
    day = date(2026, 12, 14)
    at = datetime(2026, 12, 14, 22, tzinfo=timezone.utc)

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        (self.base / self.day.isoformat()).mkdir()
        self.write()
        self.write(True)

    def write(self, split=False, opening="100", symbol="TLT", stamp="2026-12-14T21:30:00.000Z"):
        text = f"12/14/2026,{opening},110,98,102.50,5000\r\n"
        row = dict(csv=text, capturedAt=stamp, sha256=sha256(text.encode()).hexdigest())
        if split:
            row.update(source="https://api.kibot.com/?action=history&interval=daily&symbol=TLT"
                              "&splitadjusted=1&startdate=12%2F14%2F2026&enddate=12%2F14%2F2026")
        else:
            row.update(source="https://www.kibot.com/api/history-request.html", unadjusted=True,
                       symbol=symbol, first=str(self.day), through=str(self.day))
        path = self.base / str(self.day) / ("TLT-kibot-split.json" if split else "TLT-kibot.json")
        path.write_text(json.dumps(row))
        path.chmod(0o600)

    def read(self):
        return c.pair(self.base, self.day, "TLT", self.at)

    def test_comparison_keeps_subcent_discrepancies(self):
        self.assertEqual(self.read()["close"], 102.5)
        self.write(True, opening="100.00000000000000001")
        with self.assertRaises(ValueError):
            self.read()

    def test_wrong_fund_and_early_response(self):
        self.write(symbol="QQQ")
        with self.assertRaises(ValueError):
            self.read()
        self.write(stamp="2026-12-14T21:00:00.000Z")
        with self.assertRaises(ValueError):
            self.read()

    def test_no_short_day_or_imaginary_preceding_session(self):
        self.assertEqual(c.prior(self.day), date(2026, 12, 11))
        self.assertEqual(c.prior(date(2026, 12, 28)), date(2026, 12, 24))
        for day in [date(2026, 12, 24), date(2026, 12, 25), date(2026, 12, 26)]:
            with self.assertRaises(ValueError):
                c.full(day)


if __name__ == "__main__":
    unittest.main()
