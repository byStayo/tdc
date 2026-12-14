import hashlib
import html
import importlib.util
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location("check_gross", SCRIPTS / "verify-issuer-distributions.py")
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


class IssuerDates(unittest.TestCase):
    def setUp(self):
        self.abc = [{"exDate": "09/18/2026", "recordDate": "09/18/2026", "payableDate": "10/30/2026",
                     "dividend": "1.888834", "shortTeamCapital": "-", "longTeamCapital": "-"},
                    {"exDate": "06/18/2026", "recordDate": "06/18/2026", "payableDate": "07/31/2026",
                     "dividend": "1.75", "shortTeamCapital": "-", "longTeamCapital": "0.138834"}]
        self.nas = {"cusip": "46090E103", "currencyCode": "USD", "distributions": [{
            "exDate": "2026-09-21", "recordDate": "2026-09-21", "payDate": "2026-10-08",
            "ordinaryIncomeDistribution": 0.7, "shortTermCapitalGainsDistribution": 0.01,
            "longTermCapitalGainsDistribution": 0.03143, "returnOfCapitalDistribution": 0.01,
            "liquidationDistribution": None, "distributionAmountPerUnit": 0.75143}]}
        self.columns = dict(exDate=[20261201, 20261102], recordDate=[20261201, 20261102],
                            payableDate=[20261204, 20261105], totalDistribution=["0.325283", "0.343177"],
                            incomeAmount=["0.325283", "0.343177"], longTermCapitalGain=["0", "0"],
                            shortTermCapitalGain=["0", "0"], returnOnCapital=["0", "0"])

    def issuer(self):
        payload = {k: {"name": k, "fullName": "performance.distributions.table." + k, "value": v}
                   for k, v in self.columns.items()}
        return html.escape(json.dumps(payload, separators=(",", ":"))).encode()

    def run_check(self, symbol, payload, through="2026-12-11"):
        delivered = review.issuer_cash(symbol, payload)["cash"]
        return review.reconcile(review.rows(symbol, payload), delivered, through)

    def test_capital_gains_and_return_of_capital_are_included_only_once(self):
        self.assertEqual(self.run_check("SPY", json.dumps(self.abc).encode()),
                         [{"ex": "2026-06-18", "pay": "2026-07-31"}, {"ex": "2026-09-18", "pay": "2026-10-30"}])
        self.assertEqual(self.run_check("QQQ", json.dumps(self.nas).encode()),
                         [{"ex": "2026-09-21", "pay": "2026-10-08"}])
        self.nas["distributions"][0]["returnOfCapitalDistribution"] = None
        with self.assertRaisesRegex(ValueError, "components"):
            self.run_check("QQQ", json.dumps(self.nas).encode())

    def test_an_announced_payment_after_the_cutoff_never_enters_completed_dates(self):
        result = self.run_check("TLT", self.issuer(), "2026-11-30")
        self.assertEqual(result, [{"ex": "2026-11-02", "pay": "2026-11-05"}])
        self.assertNotIn("amount", str(result))
        self.columns["recordDate"][0] = 20261204
        with self.assertRaisesRegex(ValueError, "date"):
            self.run_check("TLT", self.issuer())

    def test_shifted_columns_and_totals_are_errors(self):
        self.columns["incomeAmount"].reverse()
        with self.assertRaisesRegex(ValueError, "components"):
            self.run_check("TLT", self.issuer())
        self.columns["payableDate"].pop()
        with self.assertRaisesRegex(ValueError, "Shifted"):
            self.run_check("TLT", self.issuer())

    def test_sources_are_bound_to_symbol_file_and_capture_clock(self):
        raw = self.issuer()
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            path = base / "issuer-TLT.bin"
            meta = base / "issuer-TLT.json"
            path.write_bytes(raw)
            path.chmod(0o600)
            meta.write_text(json.dumps({"url": review.ISSUERS["TLT"], "sha256": hashlib.sha256(raw).hexdigest(),
                                        "capturedAt": "2026-12-11T21:30:00.000+00:00"}))
            meta.chmod(0o600)
            end = review.instant("2026-12-11T21:00:00.000Z")
            at = review.instant("2026-12-12T01:00:00.000Z")
            check = lambda a, b: review.review(base, "TLT", "2026-12-11", a, b)
            self.assertEqual(len(check(end, at)["dates"]), 2)
            for a, b in [(at, at), (end, end)]:
                with self.assertRaisesRegex(ValueError, "clock"):
                    check(a, b)
            path.write_bytes(raw + b" ")
            with self.assertRaisesRegex(ValueError, "source"):
                check(end, at)
            path.chmod(0o644)
            with self.assertRaisesRegex(ValueError, "unavailable"):
                check(end, at)


if __name__ == "__main__":
    unittest.main()
