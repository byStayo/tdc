import importlib
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
m = importlib.import_module("compare-pair-filings")
sys.path.pop(0)
fund = m.sec.Fund(1174610, "811-21114", "", "S000000001", "C000000001", "")


def directory():
    keys = ("accessionNumber", "reportDate", "form", "fileNumber", "primaryDocument",
            "filingDate", "acceptanceDateTime")
    recent = {k: [] for k in keys}
    entries = {}
    for i, period in enumerate((*m.ENDS, m.ENDS[-1])):
        acc = f"0001174610-26-00000{i}"
        filed = f"2026-10-{12+i}"
        entries[acc] = filed
        data = (acc, period, "NPORT-P" if i < 4 else "NPORT-P/A", fund.file_number,
                "xslFormNPORT-P_X01/primary_doc.xml", filed, filed + "T13:20:00Z")
        for k, v in zip(keys, data):
            recent[k].append(v)
    return {"cik": fund.cik, "filings": {"recent": recent}}, entries


class ComparisonTest(unittest.TestCase):
    def test_selects_latest_amendment_within_each_period(self):
        issuer, entries = directory()
        self.assertEqual([acc for acc, _ in m.references(issuer, fund, entries)],
                         [k for i, k in enumerate(entries) if i != 3])
        old = "0001174610-24-000001"
        self.assertEqual(len(m.references(issuer, fund, {**entries, old: "2024-10-31"})), 4)
        with self.assertRaises(ValueError):
            m.references(issuer, fund, {**entries, old: "2026-10-31"})

    def test_rejects_missing_class_quarter_or_changed_inventory(self):
        issuer, entries = directory()
        with self.assertRaises(ValueError):
            m.references(issuer, fund, dict(list(entries.items())[1:]))
        for key, bad in (("form", "497K"), ("fileNumber", "999"), ("filingDate", "2026-11-01"),
                         ("primaryDocument", "not-original")):
            changed = deepcopy(issuer)
            changed["filings"]["recent"][key][0] = bad
            with self.assertRaises(ValueError):
                m.references(changed, fund, entries)

    def test_series_identity_and_lei_checksum(self):
        lei = m.sec.FUNDS["TLT"].lei
        xml = f"""<edgarSubmission xmlns="http://www.sec.gov/edgar/nport">
        <headerData><seriesClassInfo><seriesId>{fund.series}</seriesId><classId>{fund.share_class}</classId>
        </seriesClassInfo></headerData><formData><genInfo><seriesId>{fund.series}</seriesId>
        <regCik>{fund.cik:010}</regCik><seriesLei>{lei}</seriesLei></genInfo></formData></edgarSubmission>"""
        self.assertEqual(m.portfolio(xml.encode(), fund).lei, lei)
        for bad in (xml.replace(lei, lei[:-1] + "0"), xml.replace(fund.series, "S000000002"),
                    xml.replace(fund.share_class, "C000000002"), "<!DOCTYPE fake>" + xml):
            with self.assertRaises(ValueError):
                m.portfolio(bad.encode(), fund)

    def test_never_replaces_retained_ledger(self):
        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "ledger"
            m.seal(file, b"ok")
            with self.assertRaises(FileExistsError):
                m.seal(file, b"other")
            self.assertEqual(m.sec.protected(file, 2), b"ok")


if __name__ == "__main__":
    unittest.main()
