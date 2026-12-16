"""Test calendar evidence checks without retaining any issuer files."""
from datetime import date
from hashlib import sha256
from importlib import import_module
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
verify = import_module("verify-dividend-checks")


def workbook(fund="QQQ", record="2026-12-21"):
    epoch = date(1899, 12, 30)
    strings = ("46090E103", fund, "Quarterly", "Record Date", "Ex-Date Date", "Payable Date")
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    cells = [f'<c r="{cell}" t="s"><v>{n}</v></c>'
             for n, cell in enumerate(("A147", "B147", "D147", "AL4", "AM4", "AN4"))]
    for column, value in (("AL", record), ("AM", "2026-12-21"), ("AN", "2027-01-11")):
        cells.append(f'<c r="{column}147"><v>{(date.fromisoformat(value) - epoch).days}</v></c>')
    buffer = BytesIO()
    with ZipFile(buffer, "w") as book:
        book.writestr("xl/sharedStrings.xml", f"<sst {ns}>" +
                      "".join(f"<si><t>{s}</t></si>" for s in strings) + "</sst>")
        book.writestr("xl/worksheets/sheet1.xml", f"<worksheet {ns}>" + "".join(cells) + "</worksheet>")
    return buffer.getvalue()


class CalendarTest(unittest.TestCase):
    def test_qqq_requires_identity_and_matching_record_date(self):
        self.assertEqual(list(verify.qqq(workbook())), [("QQQ", "2026-12-21", "2027-01-11", False)])
        for raw in (workbook(fund="QQQM"), workbook(record="2026-12-22")):
            with self.assertRaises(ValueError):
                list(verify.qqq(raw))

    def test_ishares_does_not_use_pay_day_or_assume_excise(self):
        lines = ("\nExcise Purposes\nEX-DATE/RECORD DATE: 15-Dec-26 30-Dec-26\n"
                 "PAY DATE: 18-Dec-26 05-Jan-27\n"
                 "EX-DATE/RECORD DATE: 14-Dec-27 30-Dec-27\nPAY DATE: 17-Dec-27 04-Jan-28\n"
                 "EX-DATE/RECORD DATE: 29-Dec-28\nPAY DATE: 03-Jan-29\n")
        equity = "Domestic Equity Funds" + lines + "IWM iShares "
        bonds = "Bond and Equity Funds" + lines + "TLT iShares "
        pages = ["", bonds, "", equity]
        with patch.object(verify, "pdf", return_value=pages):
            rows = list(verify.ishares(b""))
            self.assertEqual(rows[:2], [("IWM", "2026-12-15", "2026-12-18", False),
                                       ("IWM", "2026-12-30", "2027-01-05", True)])
            self.assertEqual(list(verify.ishares(b"", 2027))[:2], [
                ("IWM", "2027-12-14", "2027-12-17", False),
                ("IWM", "2027-12-30", "2028-01-04", True)])
            with self.assertRaises(ValueError):
                list(verify.ishares(b"", 2028))
            for value in ("13-Dec-27", "17-Dec-26", ""):
                pages[3] = equity.replace("17-Dec-27", value)
                with self.assertRaises(ValueError):
                    list(verify.ishares(b"", 2027))
            pages[3] = equity.replace("18-Dec-26", "")
            with self.assertRaises(ValueError):
                list(verify.ishares(b""))

    def test_spdr_date_drift_and_possible_payment(self):
        lines = ("\nDecember   12/18/2026 12/18/2026 01/11/2027\n"
                 "Potential Excise Distribution 12/31/2026 12/31/2026 01/29/2027\n")
        pages = ["(DIA)" + lines, "", "(SPY)" + lines]
        with patch.object(verify, "pdf", return_value=pages):
            self.assertEqual([r[-1] for r in verify.spdr(b"")], [False, True, False, True])
            pages[2] = pages[2].replace("12/18/2026", "12/17/2026", 1)
            with self.assertRaises(ValueError):
                list(verify.spdr(b""))

    def test_binds_body_origin_and_capture_clock(self):
        raw, url = b"calendar", "https://example.org/fund"
        digest = sha256(raw).hexdigest()
        meta = dict(issuer="Fund", url=url, bytes=len(raw), sha256=digest,
                    capturedAt="2026-01-05T07:00:10.000Z", servedAt="Mon, 05 Jan 2026 07:00:00 GMT",
                    modifiedAt="Fri, 02 Jan 2026 06:00:00 GMT")
        with TemporaryDirectory() as area, patch.object(verify, "CALENDAR", Path(area)), \
                patch.object(verify, "FILES", {"Fund": ("table", digest)}):
            path = Path(area) / "table"
            ticket = Path(area) / "table.json"
            path.write_bytes(raw)
            path.chmod(0o600)
            for changes in ({}, {"url": url + "2"}, {"capturedAt": "2026-01-05T06:59:59.000Z"},
                            {"capturedAt": "2026-01-05T07:01:00.000Z"}, {"issuer": "Elsewhere"}):
                ticket.write_text(json.dumps({**meta, **changes}))
                ticket.chmod(0o600)
                if not changes:
                    self.assertEqual(verify.source("Fund", url), raw)
                else:
                    with self.assertRaises(ValueError):
                        verify.source("Fund", url)
            ticket.write_text(json.dumps(meta))
            path.write_bytes(raw[::-1])
            with self.assertRaises(ValueError):
                verify.source("Fund", url)


if __name__ == "__main__":
    unittest.main()
