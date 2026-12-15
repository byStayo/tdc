"""No live requests. The last test can additionally replay the ten local filings."""
import hashlib
import importlib
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
wmr = importlib.import_module("wmr-results")
flows = importlib.import_module("wmr-flows")
sec = flows.sec


def page(date="2026-12-14", count="35"):
    doc = {"@type": "Dataset", "dateModified": date, "hasPart": [{"distribution": [{"name": "other.csv"}],
           "dateModified": date, "temporalCoverage": "2026-01-01/" + date}]}
    return (f"<script type=application/ld+json>{{}}</script>"
            f"<tr><td><a class=ds-a href=/data/csv/en/other.csv download>Other</a></td>"
            f"<td>{count} · {date}</td></tr>CC BY 4.0 earnings-results.csv"
            f'<script type=application/ld+json>{json.dumps(doc, separators=(",", ":"))}</script>').encode()


def sample():
    fund = sec.FUNDS["SPY"]
    nodes = "".join(f'<mon{i}Flow sales="{10 + i}.49" redemption="2.5" reinvestment="5"/>' for i in range(1, 4))
    xml = (f'<edgarSubmission xmlns="http://www.sec.gov/edgar/nport"><formData><fundInfo>'
           f'<netAssets>75.01</netAssets>{nodes}</fundInfo></formData></edgarSubmission>').encode()
    receipt = {"accession": fund.sample, "periodEnd": "2026-01-31", "xmlSha256": hashlib.sha256(xml).hexdigest()}
    rows = [{"ticker": "SPY", "filing_url": sec.urls(fund, fund.sample)[0], "month": month,
             "report_period_end": receipt["periodEnd"], "sales_usd": str(i + 11), "redemptions_usd": "2",
             "net_flow_usd": str(i + 9), "reinvestments_usd": "5", "net_assets_usd_at_period_end": "75"}
            for i, month in enumerate(["2025-11", "2025-12", "2026-01"])]
    return receipt, xml, rows


class Directory(unittest.TestCase):
    def test_only_other_csv_counters_allowed(self):
        old, new = page(), page("2026-12-15", "1,029")
        self.assertEqual(wmr.unrelated_changes(old, new), ["other.csv"])
        for altered in [new.replace(b"CC BY", b"Personal"), new.replace(b"earnings-results", b"other"),
                        new.replace(b"other.csv", b"different.csv"), new.replace(b"12-15", b"12-45"),
                        new.replace(b"12-15", b"12-12", 1), new.replace(b"2026-01-01", b"2027-01-01"),
                        new.replace(b"1,029", b"1,02"), new.replace(b"Other", b"Changed")]:
            self.assertIsNone(wmr.unrelated_changes(old, altered))

    def test_actual_download_always_needs_review(self):
        def collect(_, key):
            return {"sha256": "0" * 64}, [{"eps_basis": "actual", "country": "CA"}]
        with patch.object(wmr, "collect", collect), patch.object(wmr, "unrelated_changes") as compare:
            result = wmr.inventory(wmr.WEB, True)
        compare.assert_not_called()
        self.assertEqual(result["status"], "review_required")
        self.assertIn("earnings", result["changed"])

    def test_flow_failure_does_not_replace_earnings(self):
        with patch.object(wmr, "inventory", return_value={"status": "matches_review"}), \
                patch.object(flows, "audit", side_effect=ValueError("difference")):
            result = wmr.run(wmr.WEB, False, True)
        self.assertEqual(result["status"], "matches_review")
        self.assertEqual(result["fundFlows"]["status"], "check_failed")

    def test_unknown_directory_stops_before_request(self):
        with patch.object(wmr, "collect") as fetch:
            result = flows.audit(wmr, wmr.WEB, {"status": "review_required", "changed": ["listing"],
                                                "versions": {"listing": "new"}}, True)
        self.assertEqual(result["status"], "directory_review_required")
        fetch.assert_not_called()


class FundFlows(unittest.TestCase):
    def test_cross_year_rounding_and_missing_assets(self):
        receipt, xml, rows = sample()
        self.assertTrue(flows.check_rows("SPY", receipt, xml, rows[::-1]))
        for row in rows:
            row["net_assets_usd_at_period_end"] = ""
        self.assertFalse(flows.check_rows("SPY", receipt, xml, rows))

    def test_reversed_slots_are_not_rescued_by_equal_totals(self):
        receipt, xml, rows = sample()
        rows[0]["month"], rows[-1]["month"] = rows[-1]["month"], rows[0]["month"]
        with self.assertRaisesRegex(ValueError, "slot"):
            flows.check_rows("SPY", receipt, xml, rows)

    def test_reject_wrong_identity_money_date_and_original(self):
        for field, value in (("ticker", "QQQ"), ("month", "2025-11"), ("net_flow_usd", "15"),
                             ("report_period_end", "2026-01-30"), ("filing_url", "https://example.org"),
                             ("redemptions_usd", "3"), ("net_assets_usd_at_period_end", "")):
            receipt, xml, rows = sample()
            rows[1][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                flows.check_rows("SPY", receipt, xml, rows)
        with self.assertRaisesRegex(ValueError, "original"):
            flows.check_rows("SPY", receipt, xml + b" ", rows)

    def test_reject_changed_table_before_any_sec_read(self):
        with patch.object(wmr, "licence"), patch.object(wmr, "original", return_value=({}, b"test")), \
             patch.object(wmr.reports, "plain", return_value="etf-flows-nport.csv WMR’s compilation is CC BY 4.0 . Columns ticker, fund_name, month,"), \
             patch.object(wmr, "collect", return_value=({"sha256": "new", "retrievedAt": "now"}, [])), \
             patch.object(flows, "compare") as verify:
            result = flows.audit(wmr, wmr.WEB, {"status": "matches_review", "versions": wmr.REVIEW}, True, True)
        self.assertEqual(result["status"], "flow_review_required")
        verify.assert_not_called()

    @unittest.skipUnless((wmr.WEB / wmr.DIR / flows.AUX / "DIA").exists(), "Local SEC evidence is optional")
    def test_private_replay(self):
        with patch.object(sec.SecReader, "get", side_effect=AssertionError("unexpected HTTP")):
            result = wmr.run(wmr.WEB, False, True)
        flow = result["fundFlows"]
        self.assertEqual(result["status"], "matches_review")
        self.assertEqual((flow["filings"], flow["months"], flow["netAssetQuarters"], flow["independentVotes"]),
                         (10, 30, 5, 0))
        self.assertEqual(set(flow["funds"]), set(sec.FUNDS))
