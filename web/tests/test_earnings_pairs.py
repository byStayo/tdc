"""Run with uv run --offline --with duckdb==1.4.4 python -B tests/test_earnings_pairs.py."""
from datetime import date, datetime, timezone
from importlib import import_module
from io import BytesIO
from pathlib import Path
import sys
import tempfile
import unittest
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
p = import_module("prepare-earnings-pairs")
sources = import_module("sec_earnings_files")


def millis(s):
    return int(datetime.fromisoformat(s).replace(tzinfo=timezone.utc).timestamp() * 1000)


class OriginalChecks(unittest.TestCase):
    def setUp(self):
        self.first = ("0000000011", "0000000033-26-000088", "8-K")
        self.second = ("0000000011", "0000000011-26-000056", "10-Q")
        self.index = {self.first:"2026-05-01", self.second:"2026-05-05"}
        self.link = [self.first[0], self.first[1], millis("2026-05-01T12:32"), date(2026,5,1),
                     self.second[1],millis("2026-05-05T20:10"),date(2026,3,31),2026,"Q1",-135,502,449]

    def test_statement_controls_availability_and_matches_the_right_issuer_and_form(self):
        pair = p.qualify(self.link, self.index)
        self.assertEqual(pair[2], "2026-05-05")
        self.assertEqual(pair[6], -135)
        for bad in [{}, {self.first:"2026-05-01", self.second:"2026-05-06"},
                    {self.first:"2026-05-01", self.second[:2]+("10-K",):"2026-05-05"},
                    {self.first:"2026-05-01", ("0000000033",)+self.second[1:]:"2026-05-05"}]:
            self.assertIsNone(p.qualify(self.link, bad))

    def test_late_night_is_eastern_and_unverified_periods_cannot_be_backdated(self):
        moved = self.link.copy()
        moved[5] = millis("2026-05-06T01:04")
        self.assertEqual(p.qualify(moved,self.index)[2], "2026-05-05")
        for i,value in [(5,millis("2026-05-01T12:31")),(5,millis("2026-06-01T18:32")),
                        (8,"FY"),(9,3.2),(10,0),(11,None),(9,float("nan"))]:
            r = self.link.copy()
            r[i] = value
            self.assertIsNone(p.qualify(r,self.index))

    def test_wrong_quarter_header_and_misdirected_issuer_rejected(self):
        def read(day,cik):
            data=BytesIO()
            text = "Description: Master Index of EDGAR Dissemination Feed\nLast Data Received: June 30, 2026\n" + "\n"*7
            text += "CIK|Company Name|Form Type|Date Filed|Filename\n----\n"
            text += f"11|Example|10-Q|{day}|edgar/data/{cik}/0000000011-26-000056.txt\n"
            with ZipFile(data,"w") as z:
                z.writestr("master.idx",text)
            with ZipFile(data) as z:
                return list(p.header(z,2026,2))
        self.assertEqual(read("2026-05-05",11),[(self.second,"2026-05-05")])
        self.assertRaises(ValueError,read,"2026-07-05",11)
        self.assertRaises(ValueError,read,"2026-05-05",22)

    def test_capture_preserves_evidence_and_rejects_links_or_public_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            f=Path(tmp)/"evidence"
            sources.seal(f,b"first")
            self.assertRaises(FileExistsError,sources.seal,f,b"second")
            self.assertEqual(sources.safe(f),b"first")
            q=Path(tmp)/"link"
            q.symlink_to(f)
            self.assertRaises(ValueError,sources.safe,q)
            f.chmod(0o644)
            self.assertRaises(ValueError,sources.safe,f)


if __name__ == "__main__":
    unittest.main()
