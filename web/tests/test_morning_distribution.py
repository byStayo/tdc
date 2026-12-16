from datetime import datetime, timezone
from decimal import Decimal
from hashlib import sha256
import html
from importlib import import_module
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
opening = import_module("morning-distribution")

EX = "2026-12-15"
PAY = "2026-12-18"
AT = EX + "T12:45:00.000Z"


class Clock(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 12, 15, 12, 50, tzinfo=timezone.utc).astimezone(tz)


class BeforeBellTest(unittest.TestCase):
    def setUp(self):
        workspace = TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name) / ".consensus" / "private-issuer-dates" / "morning-v1"
        self.columns = dict(exDate=[20261215, 20260915], recordDate=[20261215, 20260915],
                            payableDate=[20261218, 20260918], totalDistribution=["0.50", "0.750436"],
                            incomeAmount=["0.45", "0.750436"], longTermCapitalGain=["0.02", "0"],
                            shortTermCapitalGain=["0.03", "0"], returnOnCapital=["0", "0"])
        self.source = opening.issuer.ISSUERS["IWM"]

    def delivery(self, symbol, folder):
        private = folder / symbol
        private.mkdir(mode=0o700)
        body = {k: {"name": k, "fullName": "performance.distributions.table." + k, "value": v}
                for k, v in self.columns.items()}
        raw = html.escape(json.dumps(body, separators=(",", ":"))).encode()
        ticket = dict(url=self.source, responseUrl=self.source,
                      capturedAt=EX + "T12:42:00.000Z", sha256=sha256(raw).hexdigest())
        for name, value in (("issuer-IWM.bin", raw), ("issuer-IWM.json", json.dumps(ticket).encode())):
            (private / name).write_bytes(value)
            (private / name).chmod(0o600)

    @patch.object(opening, "datetime", Clock)
    def test_private_read_is_offline_and_only_reuses_verified_originals(self):
        with patch.object(opening.issuer, "capture_issuer", side_effect=self.delivery) as fetch:
            self.assertIsNone(opening.read(self.root, "IWM", EX, PAY, "read", AT))
            self.assertFalse(self.root.exists())
            first = opening.read(self.root, "IWM", EX, PAY, "capture", "-")
            self.assertEqual(first["gross"], "0.50")
            self.assertEqual(opening.read(self.root, "IWM", EX, PAY, "capture", "-"), first)
            self.assertEqual(opening.read(self.root, "IWM", EX, PAY, "read", AT), first)
            path = self.root / EX / "IWM" / "issuer-IWM.bin"
            path.write_bytes(path.read_bytes() + b" ")
            with self.assertRaises(ValueError):
                opening.read(self.root, "IWM", EX, PAY, "capture", "-")
            self.assertEqual(fetch.call_count, 1)

    @patch.object(opening, "datetime", Clock)
    def test_bad_components_cannot_reserve_a_receipt(self):
        with patch.object(opening.issuer, "capture_issuer", side_effect=self.delivery):
            self.columns["incomeAmount"][0] = "0.55"
            with self.assertRaises(ValueError):
                opening.read(self.root, "IWM", EX, PAY, "capture", "-")
            self.assertEqual(list((self.root / EX).iterdir()), [])
            self.columns["incomeAmount"][0] = "0.45"
            opening.read(self.root, "IWM", EX, PAY, "capture", "-")

    @patch.object(opening, "datetime", Clock)
    def test_wrong_origin_pay_date_future_stamp_and_prior_day(self):
        with patch.object(opening.issuer, "capture_issuer", side_effect=self.delivery):
            self.source = opening.issuer.ISSUERS["TLT"]
            with self.assertRaises(ValueError):
                opening.read(self.root, "IWM", EX, PAY, "capture", "-")
            self.source = opening.issuer.ISSUERS["IWM"]
            opening.read(self.root, "IWM", EX, PAY, "capture", "-")
            for pay, cutoff in (("2026-12-19", AT), (PAY, EX + "T12:41:59.000Z"),
                                (PAY, EX + "T12:50:00.001Z"), (PAY, "2026-12-14T12:45:00.000Z")):
                with self.assertRaises(ValueError):
                    opening.read(self.root, "IWM", EX, pay, "read", cutoff)
            with self.assertRaises(ValueError):
                opening.read(self.root, "IWM", "2026-12-14", PAY, "capture", "-")

    def test_verify_ex_date_uses_cash_once_and_rounds_after_dividing(self):
        replay = import_module("verify-morning-hour")
        # Previous close 100, now 98.505. Removing 1 gives -0.5%, not -1.5%.
        issuer = dict(fund="IWM", session=EX, pay=PAY, retrievedAt=AT, sha256="a" * 64)
        trial = {**issuer, "gapAfterCash": -0.5}
        def check(row):
            with patch.object(replay, "datetime", Clock):
                replay.check_ex_date(row, AT, Decimal("98.505"), Decimal("100"), {**issuer, "gross": "1.00"})
        check(trial)
        for edit in ({"gapAfterCash": -1.5}, {"pay": EX}, {"session": PAY}, {"gross": "1.00"}, {"sha256": "b"*64}):
            with self.assertRaises(ValueError):
                check({**trial, **edit})

    def test_no_post_open_cutoff(self):
        folder = opening.folders(self.root, EX, True)
        self.delivery("IWM", folder)
        with self.assertRaises(ValueError):
            opening.verify(folder / "IWM", "IWM", EX, PAY, datetime(2026, 12, 15, 14, 30, tzinfo=timezone.utc))


if __name__ == "__main__":
    unittest.main()
