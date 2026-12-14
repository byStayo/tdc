"""Small synthetic CNS exercises. No SEC evidence or market prices."""
import datetime as dt
import hashlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile, ZipInfo
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import sec_settlements as s

KEY = "202611a"


def document(extra=b"", skip=None, altered=None, key=KEY):
    lines = []
    for j, day in enumerate(s.half(key)[0]):
        if j == skip:
            continue
        date = day.strftime("%Y%m%d").encode()
        lines.extend(date + b"|OTHER0000|OTHER|1|Other|ignored" for _ in range(1000))
        if j >= 4:
            lines.append(date + b"|464287432|TLT|5|Test A|B|unused")
    if extra:
        lines.append(extra)
    total = sum(int(row.split(b"|")[3]) for row in lines)
    return b"\r\n".join([s.HEADER, *lines, f"Trailer record count {len(lines)}".encode(),
                         f"Trailer total quantity of shares {altered or total}".encode()])


def archive(content, name="cnsfails202611a.txt", other=False):
    buf = io.BytesIO()
    with ZipFile(buf, "w") as z:
        z.writestr(ZipInfo(name, (2026, 11, 16, 0, 0, 0)), content)
        if other:
            z.writestr("editor-notes", b"")
    data = buf.getvalue()
    return data, dict(source=s.url(KEY), sha256=hashlib.sha256(data).hexdigest(),
                      sent="Mon, 14 Dec 2026 13:00:00 GMT", retrievedAt="2026-12-14T13:00:01+00:00",
                      lastModified="Mon, 30 Nov 2026 12:48:02 GMT")


class Settlements(unittest.TestCase):
    def test_missing_fund_can_be_zero_but_only_on_a_verified_settlement_date(self):
        report = s.decode(KEY, *archive(document()))
        self.assertEqual(report["funds"]["TLT"], {"median": 5, "shares": [0]*4+[5]*5})
        self.assertEqual(report["funds"]["SPY"]["median"], 0)
        self.assertNotIn("2026-11-11", report["dates"])
        self.assertNotIn("unused", str(report))
        self.assertIn(dt.date(2025, 1, 9), s.half("202501a")[0])
        self.assertEqual(s.half("202612b")[1], dt.date(2027, 1, 15))
        with self.assertRaisesRegex(ValueError, "settlement calendar"):
            s.decode(KEY, *archive(document(skip=0)))
        with self.assertRaisesRegex(ValueError, "total mismatch"):
            s.decode(KEY, *archive(document(altered=1)))

    def test_duplicate_or_wrong_fund(self):
        for row in [b"464287432|TLT|1", b"464287432|OTHER|7", b"OTHER0000|IWM|1"]:
            with self.subTest(record=row), self.assertRaises(ValueError):
                s.decode(KEY, *archive(document(b"20261113|"+row+b"|Test|")))

    def test_archive_and_vintage(self):
        for bad in [archive(document(), "../cnsfails202611a.txt"), archive(document(), other=True)]:
            with self.assertRaises(ValueError):
                s.decode(KEY, *bad)
        data, receipt = archive(document())
        with self.assertRaisesRegex(ValueError, "Unpinned"):
            s.decode(KEY, data + b"x", receipt)
        receipt["lastModified"] = "Tue, 01 Dec 2026 01:12:00 GMT"
        self.assertEqual(s.decode(KEY, data, receipt)["availableEstimate"], "2026-11-30")
        receipt["lastModified"] = "Mon, 07 Dec 2026 12:12:00 GMT"
        self.assertEqual(s.decode(KEY, data, receipt)["availableEstimate"], "2026-12-07")
        receipt["lastModified"] = "Mon, 21 Dec 2026 12:12:00 GMT"
        with self.assertRaisesRegex(ValueError, "receipt times"):
            s.decode(KEY, data, receipt)

    def test_index_and_no_replace(self):
        links = ['href="' + s.url(k).replace(s.SEC, "") + '"' for k in ["202308b", "202605a", KEY]]
        self.assertEqual(len(s.listed(" ".join(links).encode())), 3)
        with self.assertRaises(ValueError):
            s.listed((links[2]+links[2]).encode())
        with self.assertRaises(ValueError):
            s.listed(links[0].replace("_0", "").encode())
        with self.assertRaises(ValueError):
            s.url("../file")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "archive"
            s.save_once(path, b"v1")
            s.save_once(path, b"v1")
            with self.assertRaises(ValueError):
                s.save_once(path, b"v2")
            self.assertEqual(path.read_bytes(), b"v1")
            self.assertEqual(os.stat(path).st_mode & 0o077, 0)


if __name__ == "__main__":
    unittest.main()
