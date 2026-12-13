import datetime as dt
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZIP_DEFLATED, ZipFile

from scripts import hrtf_605 as report


def buckets():
    for symbol in report.FUNDS:
        for i,size in enumerate(sorted(report.BUCKETS)):
            row = ["0"] * 55
            row[:8] = ["T","HRTF","202610",symbol,("FRACT","ODD","ROUND")[i%3],size,"MXXNN","2"]
            row[9:13] = ["10","1","6.000001","2.999998"]
            row[13:15] = ["2.000001","6.999998"]
            row[36],row[39],row[41] = "1","2","5.999999"
            yield row


def check(rows):
    return report.market_orders(("|".join(r).encode() + b"\r\n" for r in rows), "202610")


class ExecutionFiles(unittest.TestCase):
    def test_only_ordinary_market_orders_contribute(self):
        rows = list(buckets())
        extra = rows[0].copy()
        extra[6],extra[11] = "LXXNN","900"
        totals,size = check(rows+[extra])
        self.assertEqual(size,40)
        for s in report.FUNDS:
            self.assertEqual(totals[s],[8*6000001,8*8999999])

    def test_out_of_scope_files_and_invalid_subtotals_fail(self):
        for column,value in [(0,"B"),(1,"ELSE"),(2,"202609"),(3,"ZZZZ"),(4,"other"),(5,"2500"),
                             (6,"MXXNY"),(7,"0"),(9,"9"),(10,"-1"),(11,"6.0"),(12,"2.9e0"),
                             (13,"2"),(20,"0.01"),(36,"1.01"),(39,"1.99"),(41,"6")]:
            with self.subTest(column=column):
                rows = list(buckets())
                rows[0][column] = value
                with self.assertRaises(ValueError):
                    check(rows)
        rows = list(buckets())
        for bad in (rows[:-8],rows[:-1],rows+[rows[0]],rows+[rows[0][:-1]],[]):
            with self.assertRaises(ValueError):
                check(bad)

    def test_delivery_time_and_source_bytes_are_bound(self):
        with TemporaryDirectory() as d:
            folder = Path(d)
            manifest = {}
            cutoff = "2026-12-03T15:00:10.000Z"
            for kind in ("zip","csv"):
                file = folder/("report."+kind)
                file.write_bytes(b"sample")
                file.chmod(0o600)
                manifest[kind] = dict(url=report.source("202610",kind),size=6,servedAt="2026-12-03T15:00:00.000Z",
                    lastModified="2026-11-30T21:00:00.000Z",retrievedAt=cutoff,sha256=hashlib.sha256(b"sample").hexdigest())
            dest = folder/"delivery.json"
            dest.write_text(json.dumps(manifest))
            dest.chmod(0o600)
            self.assertEqual(report.check_manifest(folder,"202610",cutoff),manifest)
            with self.assertRaises(ValueError):
                report.check_manifest(folder,"202610","2026-12-03T15:00:09.000Z")
            for field,value in (("lastModified","2026-11-01T01:00:00.000Z"),("servedAt","2026-11-30T22:00:00.000Z"),
                                ("url",report.source("202609","csv")),("size",1),("sha256","0"*64)):
                altered = {**manifest,"csv":{**manifest["csv"],field:value}}
                dest.write_text(json.dumps(altered))
                with self.assertRaises(ValueError):
                    report.check_manifest(folder,"202610",cutoff)
            dest.write_text(json.dumps(manifest))
            (folder/"report.csv").write_bytes(b"sampLe")
            with self.assertRaisesRegex(ValueError,"hash"):
                report.check_manifest(folder,"202610",cutoff)

    def test_archive_shape_and_header(self):
        with TemporaryDirectory() as d,patch.object(report,"check_manifest"),patch.object(report,"check_summary"):
            folder = Path(d)/"202610"
            folder.mkdir()
            for name,count in (("../other",1),("HRTF202609.txt",1),("HRTF202610.txt",2),("HRTF202610.txt",1)):
                with ZipFile(folder/"report.zip","w",ZIP_DEFLATED) as z:
                    z.writestr(name,b"wrong header")
                    if count == 2:
                        z.writestr("other",b"unexpected")
                with self.assertRaisesRegex(ValueError,"layout|header"):
                    report.review(folder.parent,"202610",report.stamp())

    def test_unreviewed_summary_fails(self):
        with TemporaryDirectory() as d:
            folder = Path(d)
            (folder/"report.csv").write_bytes(b"unreviewed,header")
            with self.assertRaisesRegex(ValueError,"header"):
                report.check_summary(folder/"report.csv","202610")

    def test_change_is_the_difference_of_share_weighted_execution_ratios(self):
        old = {s:(2,8) for s in report.FUNDS}
        new = {s:(4,12) for s in report.FUNDS}
        new["IWM"]=(1,6)
        def read(path,code,cutoff):
            m = {k:dict(retrievedAt="2026-12-01T00:00:00.000Z") for k in report.LIMITS}
            return m,{"202609":old,"202610":new}[code],44
        with patch.object(report,"review",read):
            sample = report.compare(Path("."),"202610",report.stamp())
        self.assertEqual(sample["changes"],dict(SPY=833,QQQ=833,IWM=-833,DIA=833,TLT=833))
        self.assertEqual(sample["prior"],"2026-09-30")
        self.assertEqual(sample["session"],"2026-10-31")
        self.assertEqual(report.previous("202701"),"202612")
        self.assertEqual(report.end_of_month("202802"),dt.date(2028,2,29))
        for code in ("202603","202614","202611/","20261",None):
            with self.assertRaises(ValueError):
                report.month(code)
