import importlib
import json
import sys
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
m = importlib.import_module("sec-news-members")
sys.path.pop(0)
code = "037833100"
form = "SCHEDULE 13G"
today = date(2026, 12, 15)
clock = m.sec.timestamp("2026-12-15T10:00:00.000Z")


def catalogue(acceptances, documents=None):
    n = len(acceptances)
    recent = dict(form=[form] * n, acceptanceDateTime=acceptances, filingDate=["2026-12-14"] * n,
                  accessionNumber=[f"0000000001-26-{i:06}" for i in range(n)],
                  primaryDocument=documents or ["primary_doc.xml"] * n)
    return json.dumps(dict(cik=7, filings=dict(recent=recent))).encode()


def cover(info):
    return (f'<edgarSubmission xmlns="{m.NS[1:-1]}"><headerData><submissionType>{form}</submissionType></headerData>'
            f'<formData><coverPageHeader><issuerInfo><issuerCik>0000000007</issuerCik>{info}</issuerInfo>'
            '</coverPageHeader></formData></edgarSubmission>').encode()


class TestMembers(unittest.TestCase):
    def test_exact_us_share_class_and_checksum(self):
        self.assertTrue(m.class_id(code, "US0378331005"))
        for wrong in ("CA0378331005", "US0378331004", "US0378331015", "", "US03783310055"):
            self.assertFalse(m.class_id(code, wrong))

    def test_ambiguous_name_excludes_every_match(self):
        data = [[7, "Example Ltd", "EXAM", "NYSE"]] * 1001
        data.extend([[13, "The Example Company", "OTHER", "Nasdaq"],
                     [9, "Checked Inc.", "CHK", "NYSE American"], [10, "Away Corp", "AWAY", "OTC"]])
        body = json.dumps(dict(fields=["cik","name","ticker","exchange"],data=data)).encode()
        self.assertEqual(m.candidates(body), {"CHECKED":9})

    def test_top_thirty_unidentified_position_is_never_replaced(self):
        def item(i):
            return ("<invstOrSec><assetCat>EC</assetCat><invCountry>US</invCountry><curCd>USD</curCd>"
                    f"<payoffProfile>Long</payoffProfile><pctVal>{i/100}</pctVal><cusip>{i:09}</cusip>"
                    f"<name>Example {i}</name></invstOrSec>")
        xml = (f'<report xmlns="{m.sec.NS[1:-1]}">' + "".join(item(i) for i in range(1,32)) + "</report>").encode()
        with patch.object(m.sec, "protected", return_value=xml):
            rows = m.positions("DIA", dict(accession="top",xmlSha256=m.sha(xml)))
            self.assertEqual([int(x[1]) for x in rows],list(range(31,1,-1)))
            self.assertFalse(any(r[3] for r in rows))
            with self.assertRaises(ValueError):
                m.positions("DIA", dict(accession="top",xmlSha256="0"*64))

    def test_latest_unambiguous_schedule_only(self):
        a, b = "2026-12-14T14:01:00Z", "2026-12-14T14:02:00Z"
        pick = lambda data: m.latest(data, 7, clock, today)
        self.assertEqual(pick(catalogue([b,a]))[0],m.sec.timestamp(b))
        self.assertIsNone(pick(catalogue([a,b], ["primary_doc.xml","unknown.xml"])))
        self.assertIsNone(pick(catalogue([b,b])))
        with self.assertRaises(ValueError):
            pick(catalogue(["2026-12-15T10:00:01Z"]))
        with self.assertRaises(ValueError):
            m.latest(catalogue([b]), 8, clock, today)

    def test_schedule_requires_exact_subject_and_form(self):
        x = cover(f"<issuerCusip>{code}</issuerCusip>")
        self.assertEqual(m.identity(x,form,7), (code, False))
        self.assertEqual(m.identity(x,form,8), (None, False))
        with self.assertRaises(ValueError):
            m.identity(x, form+"/A", 7)
        with self.assertRaises(ValueError):
            m.identity(b"<!DOCTYPE test>"+x, form, 7)

    def test_blank_x02_slots_require_one_printed_class(self):
        def multiple(other):
            return cover(f"<issuerCusips><issuerCusipNumber>{code}</issuerCusipNumber>"
                         f"<issuerCusipNumber>{other}</issuerCusipNumber></issuerCusips>")
        self.assertEqual(m.identity(multiple(""), form, 7), (code,True))
        self.assertEqual(m.identity(multiple("222222222"), form, 7), (None,False))
        text = b"SCHEDULE 13G (Name of Issuer) Common Stock (Title of Class of Securities) 037833100 (CUSIP Number)"
        self.assertTrue(m.on_cover(text,code))
        for wrong in [text+text, b"<script>"+text+b"</script>", text.replace(b"Common",b"Preferred")]:
            self.assertFalse(m.on_cover(wrong,code))

    def test_private_original_replay_fails_on_future_time_or_symlink(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root/(m.sha(b"example")+".json")
            body = b"123"
            m.seal(path,dict(original="MTIz",receivedAt=clock.isoformat(),sha256=m.sha(body),url="example"))
            self.assertEqual(m.Originals(root,None,clock).load("example",500),(body,clock))
            with self.assertRaises(FileExistsError):
                m.seal(path,{})
            with self.assertRaises(ValueError):
                m.Originals(root,None,clock-m.DAY).load("example",500)
            moved = root/"moved"
            path.rename(moved)
            path.symlink_to(moved)
            with self.assertRaises(ValueError):
                m.Originals(root,None,clock).load("example",500)


if __name__ == "__main__":
    unittest.main()
