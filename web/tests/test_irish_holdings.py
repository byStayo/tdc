"""Small, synthetic SHS workbook. Never opens the publisher's receipts."""
import io
import sys
import unittest
from datetime import date, timedelta
from pathlib import Path
from string import ascii_uppercase as letters
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import read_irish_holdings as shs


def tables():
    sheets = {i: {} for i in range(3, 9)}
    raw, whom = sheets[8], sheets[7]
    raw[1] = dict(zip(letters, shs.HEADERS))
    pivots = {
        3: ("Holder Sector", shs.HOLDERS, {"HH": 100, "Grand Total": 100}),
        4: ("Issuer_Sector", shs.ISSUERS, {"NFC": 100, "Grand Total": 100}),
        5: ("Issuer_Region", shs.REGIONS, {"Ireland": 70, "United States": 30, "Grand Total": 100}),
    }
    for i, (title, labels, _) in pivots.items():
        sheets[i][3] = {"C": title}
        sheets[i][4] = dict(zip(letters, ("Years", "Quarters", *labels, "Grand Total")))
    sheets[6][3] = {"C": "Instrument_Type"}
    sheets[6][4] = {"C": "Debt Securities", "E": "IF Shares", "F": "Listed Shares", "G": "MMF Shares", "H": "Grand Total"}
    sheets[6][5] = dict(zip(letters, ("Years", "Quarters", "Long-Term", "Short-Term", "N/A", "N/A", "N/A")))
    for offset in range(50):
        q = 2014*4 + offset
        end = shs.end_date(q)
        if 2016*4+3 <= q <= 2019*4+1 and end.weekday() >= 5:
            end -= timedelta(days=1 + end.weekday()-5)
        clock = {"A": str(end.year), "B": "Qtr%d" % (1+offset%4)}
        for area, currency, value in [("Ireland", "Euro", 70), ("United States", "Euro", -1), ("United States", "Non-Euro", 31)]:
            raw[len(raw)+1] = dict(zip(letters, ((end-date(1899,12,30)).days, "HH", "Listed Shares",
                                                    area, "NFC", currency, "N/A", value)))
        for i, (_, labels, values) in pivots.items():
            sheets[i][5+offset] = {**clock, **{c: values.get(k, 0) for c, k in
                                      zip(letters[2:], (*labels, "Grand Total"))}}
        sheets[6][6+offset] = {**clock, "F": 100, "H": 100}
    whom[3] = {"E": "Issuer_Region"}
    whom[4] = dict(zip("CDEFGHIJ", ("Holder Sector", "Issuer_Sector", *shs.REGIONS, "Grand Total")))
    for n, name in enumerate(shs.ISSUERS, 5):
        whom[n] = {"D": name}
    whom[5].update({"A": "2026", "B": "Qtr2", "C": "HH"})
    whom[9].update({"E": 70, "I": 30, "J": 100})
    whom[11] = {"C": "HH Total", "E": 70, "I": 30, "J": 100}
    return sheets


def synthetic_book():
    body, ids = io.BytesIO(), {}
    add = ET.SubElement
    with ZipFile(body, "w", ZIP_DEFLATED) as archive:
        doc = ET.Element("workbook", xmlns=shs.NS[1:-1])
        add(doc, "workbookPr")
        names = add(doc, "sheets")
        links = ET.Element("Relationships")
        strings = ET.Element("sst", xmlns=shs.NS[1:-1])
        for i, name in enumerate(shs.SHEETS, 1):
            key = "rId%d" % i
            add(names, "sheet", {"name": name, "{%s}id" % shs.REL: key})
            add(links, "Relationship", Id=key, Type=shs.REL+"/worksheet", Target="worksheets/sheet%d.xml" % i)
        archive.writestr("xl/workbook.xml", ET.tostring(doc))
        archive.writestr("xl/_rels/workbook.xml.rels", ET.tostring(links))
        for i, records in tables().items():
            sheet = ET.Element("worksheet", xmlns=shs.NS[1:-1])
            data = add(sheet, "sheetData")
            for j, cells in sorted(records.items()):
                row = add(data, "row", r=str(j))
                for col, value in cells.items():
                    cell = add(row, "c", r=col+str(j))
                    if isinstance(value, str):
                        cell.set("t", "s")
                        if value not in ids:
                            ids[value] = len(ids)
                            add(add(strings, "si"), "t").text = value
                        value = ids[value]
                    add(cell, "v").text = str(value)
            archive.writestr("xl/worksheets/sheet%d.xml" % i, ET.tostring(sheet))
        archive.writestr("xl/sharedStrings.xml", ET.tostring(strings))
    return body.getvalue()


class IrishWorkbookTests(unittest.TestCase):
    def test_streaming_retains_exact_rows_and_rejects_changes_across_chunks(self):
        def check_sheet(rows, extra="", raw=True):
            doc = '<worksheet xmlns="'+shs.NS[1:-1]+'"><sheetData>'+rows+"</sheetData>"+extra+"</worksheet>"
            buf = io.BytesIO()
            with ZipFile(buf, "w", ZIP_DEFLATED) as archive:
                archive.writestr("sheet", doc)
            with ZipFile(buf) as archive:
                return shs.worksheet(archive, "sheet", ["holder"], raw)

        def row(i):
            return f'<row r="{i}"><c r="A{i}" t="s"><v>0</v></c><c r="B{i}"><v>-{i}</v></c></row>'

        source = "".join(row(i) for i in range(1, 1001))
        parsed = check_sheet(source)
        self.assertEqual({i:{"A":"holder","B":-i} for i in range(1,1001)}, parsed)
        for bad in [row(1000), row(1001).replace("A1001","A1000"), row(1001).replace("B1001","A1001"),
                    row(1001).replace("A1001","A01001"), row(1001).replace("A1001","A１001"),
                    row(1001).replace("<v>0","<f>5+2</f><v>0"), row(1001).replace("<v>0","<v>12</v><v>0"),
                    row(1001).replace("<v>0</v>",""), row(70001), "<row/>", "<other/>"]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                check_sheet(source + bad)
        self.assertEqual({}, check_sheet('<row r="1"><c r="F1"/></row>', raw=False))
        with self.assertRaises(ValueError):
            check_sheet(row(1), "<sheetData/>")
        with self.assertRaises(ValueError):
            check_sheet(row(1), "<!---->")

    def test_currencies_negatives_pivots_and_every_period(self):
        parsed = shs.workbook(synthetic_book())
        self.assertEqual(parsed, tables())
        result = shs.reconcile(parsed, "2026-06-30")
        self.assertEqual([(r["date"], r["listed"], r["worldwide"]) for r in result], [
            (d, 30, 100) for d in ("2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30")])
        with self.assertRaises(ValueError):
            shs.reconcile(parsed, "2026-09-30")

    def test_changes_to_category_period_source_headers_or_cross_totals_fail(self):
        for sheet, row, col, value in [
            (3, 54, "E", 99), (4, 5, "G", 101), (5, 50, "G", 29), (6, 6, "F", 99),
            (7, 9, "I", 16), (7, 11, "J", 101), (7, 5, "B", "Qtr3"),
            (8, 1, "H", "Other"), (8, 2, "C", "IF Shares"), (8, 3, "F", "Non-Euro"),
            (8, 3, "G", "Short-Term"), (8, 3, "A", 41728), (8, 3, "H", 2.3),
        ]:
            with self.subTest(sheet=sheet,row=row,col=col):
                d=tables()
                d[sheet][row][col]=value
                with self.assertRaises(ValueError):
                    shs.reconcile(d, "2026-06-30")


if __name__ == "__main__":
    if sys.argv[1:] == ["--fixture"]:
        sys.stdout.buffer.write(synthetic_book())
    else:
        unittest.main()
