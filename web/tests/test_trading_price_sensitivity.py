from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from trading_price_sensitivity import sample

HEADER = b"date,open,high,low,close,volume\n"
DAYS = ["2024-01-03", "2024-12-10"]
ONE = b"2024-01-03,100.001,105,98,101.25,45004\n"
TWO = b"2024-12-10,110,112,107,108,55003\n"


class Selection(unittest.TestCase):
    def test_excludes_every_nontraining_row(self):
        content = HEADER + ONE + b"2024-03-15,150,150,144,147,902\n" + TWO
        content += b"later rows must never enter this calculation\n"
        self.assertEqual(sample(content, DAYS), [[DAYS[0], 100.001, 101.25], [DAYS[1], 110, 108]])

    def test_rejects_incomplete_zero_volume_or_invalid_data(self):
        for data in [ONE, TWO, ONE + ONE + TWO, ONE + TWO.replace(b"55003", b"0"),
                     ONE.replace(b"105", b"99") + TWO, TWO + ONE]:
            with self.assertRaises(ValueError):
                sample(HEADER + data, DAYS)

    def test_rejects_later_duplicate_or_unordered_request(self):
        for dates in [[], [DAYS[1], DAYS[0]], DAYS + ["2024-12-11"], DAYS + [DAYS[-1]]]:
            with self.assertRaises(ValueError):
                sample(HEADER + ONE + TWO, dates)


if __name__ == "__main__":
    unittest.main()
