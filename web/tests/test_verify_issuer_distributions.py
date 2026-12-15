import hashlib
import html
import importlib.util
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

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

    def staged_receipt(self, symbol, stage):
        folder = stage / symbol
        folder.mkdir(mode=0o700)
        payload = self.issuer() if symbol == "TLT" else json.dumps(self.nas).encode() if symbol == "QQQ" else json.dumps(self.abc).encode()
        file = folder / ("issuer-" + symbol)
        source = review.ISSUERS[symbol]
        file.with_suffix(".bin").write_bytes(payload)
        file.with_suffix(".json").write_text(json.dumps({"url": source, "sha256": hashlib.sha256(payload).hexdigest(),
            "responseUrl": source, "capturedAt": "2026-12-14T21:30:00.000Z"}))
        for item in folder.iterdir():
            item.chmod(0o600)

    def date_pair(self):
        return ("2026-12-14", review.instant("2026-12-14T21:00:00.000Z"),
                review.instant("2026-12-14T22:00:00.000Z"))

    def test_archive_controls_use_verified_past_ex_dates_and_never_capture(self):
        compare = importlib.import_module("archive-control-issuers")
        day, close, cutoff = "2026-12-14", "2026-12-14T21:00:00.000Z", "2026-12-14T22:00:00.000Z"
        calendar = [["TLT", "2026-12-01", "2026-12-04", False], ["TLT", "2026-11-02", "2026-11-05", False]]
        with TemporaryDirectory() as tmp, patch.object(compare, "issuers", review), \
                patch.object(review, "ROOT", Path(tmp)/"prices"/"captures"), \
                patch.object(review, "SECONDARY", Path(tmp)/"checks"), patch.object(review, "SYMBOLS", ("SPY","TLT","QQQ")), \
                patch.object(review, "capture_issuer", side_effect=AssertionError("No capture")) as fetch:
            stage = review.SECONDARY / day
            stage.mkdir(parents=True)
            for symbol in review.SYMBOLS:
                self.staged_receipt(symbol, stage)
            result = compare.archive_cash(day, close, cutoff, calendar)
            self.assertEqual(result["TLT"], [{"session": "2026-11-02", "amount": 0.343177},
                                             {"session": "2026-12-01", "amount": 0.325283}])
            self.assertEqual(result["QQQ"][0]["amount"], 0.75143)
            with self.assertRaises(ValueError):
                compare.archive_cash(day, close, cutoff, calendar[1:])
            (stage/"TLT"/"issuer-TLT.bin").unlink()
            with self.assertRaises((FileNotFoundError, ValueError)):
                compare.archive_cash(day, close, cutoff, calendar)
            fetch.assert_not_called()

    def test_only_absent_receipts_can_be_fetched_and_updated_native_agreement_is_required(self):
        day, close, at = self.date_pair()
        calendar = [["TLT", "2026-12-01", "2026-12-04", False], ["TLT", "2026-11-02", "2026-11-05", False]]
        with TemporaryDirectory() as tmp, patch.object(review, "ROOT", Path(tmp)/"prices"/"captures"), \
                patch.object(review, "SECONDARY", Path(tmp)/"checks"), patch.object(review, "SYMBOLS", ("SPY","TLT","QQQ")), \
                patch.object(review, "capture_issuer", side_effect=self.staged_receipt) as fetch:
            primary = review.ROOT / day
            primary.mkdir(parents=True)
            self.staged_receipt("SPY", primary)
            for path in (primary/"SPY").iterdir():
                path.rename(primary/path.name)
            with self.assertRaises(ValueError):
                review.read_histories(day, close, at)
            fetch.assert_not_called()
            fresh = review.read_histories(day, close, at, calendar)
            self.assertEqual([r["fund"] for r in fresh], ["SPY", "TLT", "QQQ"])
            self.assertEqual([args[0][0] for args in fetch.call_args_list], ["TLT", "QQQ"])
            self.assertEqual(review.read_histories(day, close, at), fresh)
            self.assertEqual(review.read_histories(day, close, at, calendar), fresh)
            self.assertEqual(fetch.call_count, 2)
            self.assertFalse((primary/"issuer-TLT.bin").exists())
            # A later primary distribution with a different exact amount
            # cannot silently supersede the independently checked filing.
            self.columns["totalDistribution"][0] = self.columns["incomeAmount"][0] = "0.325284"
            self.staged_receipt("TLT", primary)
            for path in (primary/"TLT").iterdir():
                path.rename(primary/path.name)
            with self.assertRaisesRegex(ValueError, "conflicting"):
                review.read_histories(day, close, at, calendar)
            self.assertEqual(fetch.call_count, 2)

    def test_failed_delivery_or_payment_mismatch_cannot_pin_an_incomplete_set(self):
        day, close, at = self.date_pair()
        with TemporaryDirectory() as tmp, patch.object(review, "ROOT", Path(tmp)/"prices"/"captures"), \
                patch.object(review, "SECONDARY", Path(tmp)/"checks"), patch.object(review, "SYMBOLS", ("SPY","TLT")), \
                patch.object(review, "capture_issuer", side_effect=self.staged_receipt) as fetch:
            with self.assertRaisesRegex(ValueError, "Unconfirmed"):
                review.read_histories(day, close, at, [["TLT","2026-12-01","2026-12-07",False]])
            self.assertEqual(list(review.SECONDARY.iterdir()), [])
            fetch.reset_mock()
            fetch.side_effect = OSError("unavailable")
            with self.assertRaises(OSError):
                review.read_histories(day, close, at, [])
            self.assertEqual(list(review.SECONDARY.iterdir()), [])
            fetch.reset_mock()
            primary = review.ROOT/day
            primary.mkdir(parents=True)
            (primary/"issuer-SPY.bin").write_bytes(b"partial")
            with self.assertRaises(FileNotFoundError):
                review.read_histories(day, close, at, [])
            fetch.assert_not_called()

    def test_wrong_issuer_redirect_and_late_evidence_fail_offline(self):
        day, close, at = self.date_pair()
        with TemporaryDirectory() as tmp:
            self.staged_receipt("TLT", Path(tmp))
            folder = Path(tmp)/"TLT"
            meta = folder/"issuer-TLT.json"
            label = json.loads(meta.read_text())
            self.assertTrue(review.official_response("TLT", "https://www.ishares.com/us/products/239454/fund"))
            label["responseUrl"] = review.ISSUERS["IWM"]
            meta.write_text(json.dumps(label))
            with self.assertRaisesRegex(ValueError,"address"):
                review.checked_copy(folder, "TLT", day, close, at, True)
            label["responseUrl"] = review.ISSUERS["TLT"]
            label["capturedAt"] = "2026-12-14T22:00:00.001Z"
            meta.write_text(json.dumps(label))
            with self.assertRaisesRegex(ValueError,"clock"):
                review.checked_copy(folder, "TLT", day, close, at, True)


if __name__ == "__main__":
    unittest.main()
