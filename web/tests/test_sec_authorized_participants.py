"""Exercise annual E.2 scope without storing third-party holdings or names."""
import importlib.util
from pathlib import Path
import sys
import unittest
import xml.etree.ElementTree as ET
from unittest.mock import patch

path = Path(__file__).resolve().parents[1] / "scripts" / "sec_authorized_participants.py"
spec = importlib.util.spec_from_file_location("sec_authorized_participants", path)
study = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = study
spec.loader.exec_module(study)


def participants():
    fund = ET.Element(study.NS + "exchangeTradedFund")
    group = ET.SubElement(fund, study.NS + "authorizedParticipants")
    for i, (buy, sell) in enumerate([(10, 40), (20, 20), (30, 0), (40, 0), (0, 40), (0, 0)]):
        base = f"{i + 1:018d}"
        values = {"Name": f"Test {i}", "CrdNo": f"{i+1:09d}", "FileNo": f"8-{i+1}",
                  "Lei": base + f"{98 - int(base + '00') % 97:02d}",
                  "PurchaseValue": str(buy), "RedeemValue": str(sell)}
        ET.SubElement(group, study.NS + "authorizedParticipant",
                      {"authorizedParticipant" + k: v for k, v in values.items()})
    return fund


def inventories():
    data = {}
    for cik, required in study.expected_reports().items():
        table = {key: [] for key in ("form", "accessionNumber", "reportDate", "filingDate", "acceptanceDateTime")}
        for acc, (form, end) in required.items():
            for name, value in zip(table, [form, acc, end, "2026-12-11", "2026-12-11T15:00:00.000Z"]):
                table[name].append(value)
        data[cik] = {"cik": str(cik), "filings": {"recent": table}}
    return data


class ParticipantTests(unittest.TestCase):
    def test_total_creations_redemptions_and_concentrations_are_separate(self):
        rows = study.activity(participants())
        self.assertEqual((rows["listedRows"], rows["active"]), (6, 5))
        self.assertEqual(rows["created"], {"totalUsd": "100", "firms": 4, "topThreeBp": 9000})
        self.assertEqual(rows["redeemed"], {"totalUsd": "100", "firms": 3, "topThreeBp": 10000})
        self.assertNotIn("Test", str(rows))

    def test_zero_activity_alias_never_counts(self):
        fund = participants()
        group = list(fund)[0]
        for field in ("FileNo", "Lei", "CrdNo"):
            group[-1].set("authorizedParticipant" + field, group[0].get("authorizedParticipant" + field))
        self.assertEqual(study.activity(fund)["active"], 5)
        group[-1].attrib.pop("authorizedParticipantLei")
        self.assertEqual(study.activity(fund)["active"], 5)
        group[-1].set("authorizedParticipantRedeemValue", "1")
        with self.assertRaises(ValueError):
            study.activity(fund)

    def test_duplicate_active_identity_even_with_leading_zero_formatting(self):
        for key in ["Lei", "FileNo", "CrdNo", "Name"]:
            fund = participants()
            group = list(fund)[0]
            field = "authorizedParticipant" + key
            group[1].set(field, "008-0001" if key == "FileNo" else group[0].get(field))
            with self.assertRaises(ValueError):
                study.activity(fund)

    def test_bad_digits_and_invalid_missing_negative_or_unbounded_dollars(self):
        for key, value in [("Lei", "0" * 20), ("PurchaseValue", "1e9"), ("RedeemValue", "-1"),
                           ("RedeemValue", ""), ("PurchaseValue", "NaN"), ("RedeemValue", "0.000000001")]:
            fund = participants()
            list(fund)[0][0].set("authorizedParticipant" + key, value)
            with self.assertRaises(ValueError):
                study.activity(fund)

    def test_reject_missing_side_duplicate_or_unknown_elements(self):
        fund = participants()
        for row in list(fund)[0]:
            row.set("authorizedParticipantPurchaseValue", "0")
        with self.assertRaises(ValueError):
            study.activity(fund)
        for duplicate in (True, False):
            fund = participants()
            if duplicate:
                fund.append(list(fund)[0])
            else:
                ET.SubElement(list(fund)[0], "unexpected")
            with self.assertRaises(ValueError):
                study.activity(fund)

    def test_hold_when_amendment_is_new_or_missing(self):
        observed = inventories()
        self.assertEqual(study.inventory_status(observed, {}), "verified")
        recent = observed[1100663]["filings"]["recent"]
        pos = recent["accessionNumber"].index(study.PINS["iwm-cen-amendment"][1])
        for values in recent.values():
            values.pop(pos)
        self.assertEqual(study.inventory_status(observed, {}), "new_or_missing_filing")
        for col, item in zip(recent.values(), ["N-CEN/A", "0001004726-26-099999", "2026-03-31",
                                              "2026-12-14", "2026-12-14T15:01:00.000Z"]):
            col.append(item)
        self.assertEqual(study.inventory_status(observed, {}), "new_or_missing_filing")

    def test_filing_clocks_and_inventory_alignment(self):
        data = inventories()
        acc = study.PINS["iwm-cen-amendment"][1]
        dates = {acc: {"filed": "2026-12-11", "acceptedAt": "2026-12-11T15:00:00Z"}}
        self.assertEqual(study.inventory_status(data, dates), "verified")
        dates[acc]["acceptedAt"] = "2026-12-11T15:00:01Z"
        with self.assertRaises(ValueError):
            study.inventory_status(data, dates)
        data[1100663]["filings"]["recent"]["form"].pop()
        with self.assertRaises(ValueError):
            study.inventory_status(data, {})

    def test_missing_private_sources_never_enter_consensus(self):
        with patch.object(study, "study", side_effect=FileNotFoundError()):
            result = study.scheduled_check({})
        self.assertEqual(result["funds"], {})
        self.assertFalse(result["approvedForModel"])
        self.assertEqual(result["dailyObservationsAdded"], 0)


if __name__ == "__main__":
    unittest.main()
