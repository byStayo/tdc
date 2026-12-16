from decimal import Decimal
from pathlib import Path
import sys
import unittest
import xml.etree.ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import qqq_fiscal_basis as basis
from qqq_fiscal_flows import sec


def fund():
    root = ET.Element(sec.NS + "fundInfo")
    info = ET.SubElement(root, sec.NS + "returnInfo")
    groups = ET.SubElement(info, sec.NS + "monthlyReturnCats")

    def pair(parent, name, value):
        ET.SubElement(parent, sec.NS + name, netRealizedGain=str(value), netUnrealizedAppr="0.00")

    for name in basis.CONTRACTS:
        group = ET.SubElement(groups, sec.NS + name + "Contracts")
        for month in "123":
            pair(group, "mon" + month, 7)
        for kind in basis.INSTRUMENTS:
            category = ET.SubElement(group, sec.NS + kind + "Category")
            for month in "123":
                pair(category, "instrMon" + month, 1)
    for month in "123":
        pair(info, "othMon" + month, "-1.01")
    return root


class FiscalBasis(unittest.TestCase):
    def test_use_subtotals_only_and_require_complete_breakdowns(self):
        f = fund()
        self.assertEqual(basis.gains(sec, f), Decimal("122.97"))
        f[0][0][0][3][2].set("netUnrealizedAppr", "0.01")
        with self.assertRaises(ValueError):
            basis.gains(sec, f)

    def test_reject_duplicate_missing_or_changed_units(self):
        for action in ("duplicate", "missing", "precision"):
            f = fund()
            if action == "duplicate":
                f[0][0].append(f[0][0][0])
            elif action == "missing":
                del f[0][0][0][5]
            else:
                f[0][1].set("netUnrealizedAppr", "0.001")
            with self.subTest(action=action), self.assertRaises(ValueError):
                basis.gains(sec, f)

    def test_statement_and_schedule_periods_are_not_interchangeable(self):
        sample = ("NPORT-EX 2 edgar.htm EDGAR HTML Schedule of Investments (a) Invesco QQQ Trust SM , Series 1 (QQQ) "
                  "June 30, 2026 (Unaudited) Holdings NET ASSETS-100.00% $ 12,000 Investment Abbreviations:")
        self.assertEqual(basis.schedule_assets(sample, "2026-06-30"), Decimal("12000"))
        with self.assertRaises(ValueError):
            basis.schedule_assets(sample, "2025-12-31")
        with self.assertRaises(ValueError):
            basis.schedule_assets(sample * 2, "2026-06-30")

    def test_net_changes_must_explain_the_whole_statement(self):
        text = ("Total liabilities 2,000 Net Assets $ 14,000 Net assets consist of: "
                "Statement of Changes in Net Assets For the time Operations: Net investment income $ 1,100 "
                "Net realized gain 6,000 Change in net unrealized appreciation (depreciation) (2,000 ) "
                "Distributions to Shareholders from: Distributable earnings (1,100 ) "
                "Proceeds from shares sold 5,000 Value of shares repurchased (5,000 ) "
                "Net assets: Beginning of year 10,000 9,000 End of year $ 14,000 $ 10,000 Changes in Shares Outstanding:")
        self.assertEqual(basis.statement_balances(text, True), (10000, 14000, 0, 4000, 0))
        for wrong in [text.replace("(1,100 )", "1,100"), text.replace("6,000", "6,001"),
                      text.replace("14,000", "14,001", 1), text.replace("Beginning of year", "Beginning of period")]:
            with self.assertRaises(ValueError):
                basis.statement_balances(wrong, True)
