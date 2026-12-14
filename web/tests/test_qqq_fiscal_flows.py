import runpy
import sys
from pathlib import Path
import unittest


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
m = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts" / "qqq_fiscal_flows.py"))


class FiscalFlowTests(unittest.TestCase):
    def setUp(self):
        # Illustrative figures in dollars. The two reporting bases share
        # the 2025 comparison and the same opening share count.
        baseline = (4300, 4000, 300, 600, 500, 1000, 1100)
        self.half = ((7000, 6400, 600, 300, 275, 1100, 1125), baseline)
        self.year = ((16000, 14900, 1100, 700, 650, 1100, 1150), baseline)
        self.rows = [dict(symbol="QQQ", periodStart=start, periodEnd=end, accession=acc, xmlSha256=sha,
                          currency="USD", distributionReinvestmentsUsd="0", shareSalesUsd="4500",
                          redemptionsUsd="4250", netShareSalesUsd="250") for start, end, acc, sha in m["QUARTERS"]]

    def test_never_generates_daily_values_or_a_model_input(self):
        result = m["compare"](self.half, self.year, self.rows)
        self.assertEqual(result["status"], "within_rounding")
        self.assertEqual(result["netSharesIssued"], 25)
        self.assertFalse(result["approvedForModel"])
        self.assertEqual(result["dailyObservationsAdded"], 0)

    def test_check_gross_sales_separately_even_if_the_net_matches(self):
        self.rows[1].update(shareSalesUsd="5000", redemptionsUsd="4750")
        result = m["compare"](self.half, self.year, self.rows)
        self.assertEqual(result["review"], ["shareSalesUsd", "redemptionsUsd"])

    def test_dollar_rounding_applies_to_the_report_difference_only(self):
        self.rows[0].update(shareSalesUsd="4501.01", redemptionsUsd="4250.14", netShareSalesUsd="250.87")
        result = m["compare"](self.half, self.year, self.rows)
        self.assertEqual(result["review"], ["shareSalesUsd"])

    def test_do_not_derive_a_quarter_from_an_unrelated_or_partial_statement(self):
        for rows in [self.rows[1:], self.rows[::-1], self.rows + self.rows, [self.rows[0], self.rows[0]]]:
            with self.assertRaises(ValueError):
                m["compare"](self.half, self.year, rows)
        for field, changed in (("xmlSha256","0" * 64), ("distributionReinvestmentsUsd","1"),
                               ("currency","EUR"), ("netShareSalesUsd","0"), ("symbol","SPY")):
            altered = [dict(self.rows[0], **{field:changed}), self.rows[1]]
            with self.assertRaises(ValueError):
                m["compare"](self.half, self.year, altered)

    def test_scheduled_review_does_not_carry_a_verdict_to_the_next_filing(self):
        q3 = self.rows[-1]
        replay = lambda: m["compare"](self.half, self.year, self.rows)
        self.assertEqual(m["scheduled_check"](q3, replay)["status"], "within_rounding")
        for delta in [{"accession": "amended"}, {"periodEnd": "2026-12-31"}, {"symbol": "SPY"}]:
            result = m["scheduled_check"]({**q3, **delta}, lambda: self.fail("old comparison after rollover"))
            self.assertEqual(result["status"], "new_period_or_revision")
            self.assertFalse(result["approvedForModel"])

    def test_unavailable_originals_are_reported_without_affecting_other_funds(self):
        def missing():
            raise FileNotFoundError()
        row = m["scheduled_check"](self.rows[-1], missing)
        self.assertEqual(row, dict(status="originals_need_review", approvedForModel=False, dailyObservationsAdded=0))

    def test_reject_different_baseline_and_missing_statement(self):
        with self.assertRaises(ValueError):
            m["compare"](self.half, (self.year[0], (0,)*7), self.rows)
        with self.assertRaises(ValueError):
            m["statement"](b"Proceeds from shares sold 7,000 4,300", False)


    def test_interim_control_uses_a_single_rounded_statement_and_both_signed_totals(self):
        from sec_authorized_participants import PINS
        entries = []
        for name, start in zip(["qqq-nport-december", "qqq-nport-march"], ["2025-10-01", "2026-01-01"]):
            symbol, acc, form, end, index_sha, xml_sha = PINS[name]
            entries.append(dict(symbol=symbol, accession=acc, form=form, periodStart=start, periodEnd=end,
                                indexSha256=index_sha, xmlSha256=xml_sha, currency="USD",
                                distributionReinvestmentsUsd="0", shareSalesUsd="3500", redemptionsUsd="3200",
                                netShareSalesUsd="300"))
        check = lambda: m["fiscal_control"](self.half, entries, self.rows)
        self.assertEqual(check()["januaryToSeptemberSalesUsd"], "12500")
        entries[1].update(shareSalesUsd="3500.50", netShareSalesUsd="300.50")
        self.assertEqual(check()["status"], "within_rounding")
        entries[1].update(shareSalesUsd="3500.51", netShareSalesUsd="300.51")
        self.assertEqual(check()["review"], ["shareSalesUsd", "netShareSalesUsd"])
        entries.reverse()
        with self.assertRaises(ValueError):
            check()


if __name__ == "__main__":
    unittest.main()
