"""Check first releases without a network request or an estimate feed."""
import importlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
r = importlib.import_module("verify-revenue-results")
ABM = r.REHEARSAL[0]
YEARS = "Years Ended October 31, (in millions, except per share amounts) 2025 2024 Increase / (Decrease)"
QUARTER = YEARS.replace("Years", "Three Months")
TEXT = f"""ABM REPORTS FOURTH QUARTER AND FULL FISCAL 2025 RESULTS · December 17, 2025
Underlying whole-dollar amounts. Totals may not recalculate based on reported numbers due to rounding.
ABM INDUSTRIES INCORPORATED AND SUBSIDIARIES CONSOLIDATED INCOME (LOSS) STATEMENT INFORMATION (unaudited)
{QUARTER} Revenues $ 2,100.5 $ 1,800.0
ABM INDUSTRIES INCORPORATED AND SUBSIDIARIES CONSOLIDATED INCOME STATEMENT INFORMATION (unaudited)
{YEARS} Revenues $ 8,100.5 $ 7,400.0""".encode()


def xml(full, value):
    end = "2025-10-31" if full else "2025-07-31"
    form, focus = ("10-K", "FY") if full else ("10-Q", "Q3")
    return f'''<xbrl xmlns="http://www.xbrl.org/2003/instance" xmlns:g="http://fasb.org/us-gaap/2025"
      xmlns:d="http://xbrl.sec.gov/dei/2025" xmlns:i="http://www.xbrl.org/2003/iso4217">
      <unit id="U"><measure>i:USD</measure></unit>
      <context id="F"><entity><identifier scheme="http://www.sec.gov/CIK">{ABM.cik}</identifier></entity>
        <period><startDate>2024-11-01</startDate><endDate>{end}</endDate></period></context>
      <d:DocumentType contextRef="F">{form}</d:DocumentType>
      <d:EntityCentralIndexKey contextRef="F">{ABM.cik}</d:EntityCentralIndexKey>
      <d:DocumentPeriodEndDate contextRef="F">{end}</d:DocumentPeriodEndDate>
      <d:DocumentFiscalPeriodFocus contextRef="F">{focus}</d:DocumentFiscalPeriodFocus>
      <d:DocumentFiscalYearFocus contextRef="F">2025</d:DocumentFiscalYearFocus>
      <g:{r.TAG} contextRef="F" decimals="-5" unitRef="U">{value}</g:{r.TAG}></xbrl>'''.encode()


def item(n, form, end, filing):
    return dict(form=form, accessionNumber=f"0000771497-25-{n:06}", items="2.02,9.01" if form=="8-K" else "",
                reportDate=end, filingDate=filing, primaryDocument=f"abm-{n}.htm",
                acceptanceDateTime=filing + ("T18:00:00Z" if "-12-" in filing else "T17:00:00Z"))


ROWS = [
    item(1, "8-K", ABM.event, ABM.event), item(2, "10-K", ABM.end, "2025-12-19"),
    item(3, "10-Q", "2025-07-31", "2025-09-01"), item(4, "10-Q", "2025-04-30", "2025-06-30")]


def catalogue(rows):
    return {"cik":ABM.cik, "tickers":["ABM"],
            "filings":{"recent":{k:[a[k] for a in rows] for k in ROWS[0]}}}


def fake_source():
    result = {f"https://data.sec.gov/submissions/CIK{ABM.cik}.json":json.dumps(catalogue(ROWS)).encode()}
    for i, row in enumerate(ROWS[:3]):
        acc, form, primary = row["accessionNumber"], row["form"], row["primaryDocument"]
        base = "https://www.sec.gov/Archives/edgar/data/771497/" + acc.replace("-", "") + "/"
        doc = primary[:-4] + "_htm.xml" if i else "abm-ex99_1.htm"
        label = f"EXTRACTED XBRL INSTANCE DOCUMENT {doc} XML 123" if i else f"Item 2.02: {doc} EX-99.1 123"
        result[base + acc + "-index.htm"] = (
            f"""<a href="{base}{primary}">{primary}</a> iXBRL {form} Form {form} - SEC Accession No. {acc}
             Filing Date {row['filingDate']} Accepted {row['filingDate']} 13:00:00 Documents 40
             Period of Report {row['reportDate']} <a href="{base}{doc}">{label}</a>
             ABC (Filer) CIK : {ABM.cik} 1""").encode()
        result[base + doc] = [TEXT, xml(True,8100500000), xml(False,6000000000)][i]
    return result


class Results(unittest.TestCase):
    def test_pre_event_no_request_or_write(self):
        at = r.sec.timestamp("2026-12-16T04:59:59Z")
        for row in r.LIVE:
            self.assertEqual(r.review(None, row, False, at, Mock())["status"], "scheduled")

    def test_unreported_company_and_ambiguous_announcements(self):
        self.assertIsNone(r.filings(catalogue(ROWS[2:]), ABM))
        self.assertEqual(len(r.filings(catalogue([ROWS[0]]+ROWS[2:]), ABM)), 1)
        for rows in [ROWS[1:], ROWS+[ROWS[1]], ROWS+[item(7,"10-K/A",ABM.end,"2025-12-23")],
                     ROWS+[item(8,"8-K", "2025-12-14", "2025-12-14")]]:
            with self.assertRaises(ValueError):
                r.filings(catalogue(rows), ABM)

    def test_sealed_annual_match_and_replay(self):
        with tempfile.TemporaryDirectory() as td:
            root, reader, source = Path(td), Mock(), fake_source()
            reader.get.side_effect = lambda u, maximum:source[u]
            record = r.review(root, ABM, True, r.NOW(), reader)
            self.assertEqual(reader.get.call_count,7)
            self.assertEqual(record["basis"],"exact")
            self.assertEqual(record["lowerUsd"],2100450000)
            self.assertEqual(r.review(root, ABM, True, r.NOW(), reader),record)
            self.assertEqual(reader.get.call_count,7)
            # Replacements must not be compared or fetched again.
            f = root/"rehearsal"/"ABM"/"abm-ex99_1.htm"
            f.write_bytes(TEXT+b" ")
            with self.assertRaises(ValueError):
                r.review(root, ABM, True, r.NOW(), reader)
            self.assertEqual(reader.get.call_count,7)

    def test_intersect_only_explained_rounding(self):
        test = lambda text, nine: r.calculation(ABM, ROWS, [text,xml(True,8100500000),xml(False,nine)])
        self.assertEqual(test(TEXT,5999900000),{"basis":"rounding_overlap","lowerUsd":2100500000,"upperUsd":2100550000})
        self.assertEqual(test(TEXT,6000100000)["lowerUsd"],2100450000)
        for content, nine in [(TEXT,5999800000), (TEXT,6000200000), (TEXT.replace(b"rounding",b"other"),5999900000),
                              (TEXT.replace(b"8,100.5",b"8,100.6"),6000000000),
                              (TEXT.replace(b"THREE",b"NINE").replace(b"Three",b"Nine"),6000000000)]:
            with self.assertRaises(ValueError):
                test(content,nine)

    def test_only_dated_primary_document_and_table(self):
        src = fake_source()
        raw = next(v for k,v in src.items() if "000001-index" in k)
        for before, after in [(b"13:00",b"08:01"),(b"EX-99.1",b"EX-99.2"),(b"Item 2.02",b"Item 1.01"),
                              (b"CIK : 0000771497",b"CIK : 0000771498")]:
            with self.assertRaises(ValueError):
                r.index_document(raw.replace(before,after),ROWS[0], ABM)
        for text in [TEXT+TEXT,TEXT.replace(b"2025 RESULTS", b"2024 RESULTS"),TEXT.replace(b"December 17",b"December 16")]:
            with self.assertRaises(ValueError):
                r.exhibit(text,ABM)

    def test_xbrl_portion_must_be_nine_months_for_same_entity_and_year(self):
        ytd = xml(False,6000000000)
        for a,b in [(b'2024-11-01',b'2025-05-01'),(b'0000771497',b'0000771498'),(b"-5", b"-6"),
                    (b">Q3<",b">Q2<"),(b"i:USD",b"i:EUR"),(b">2025<",b">2026<")]:
            with self.assertRaises(ValueError):
                r.calculation(ABM,ROWS,[TEXT,xml(True,8100500000),ytd.replace(a,b)])


if __name__ == "__main__":
    unittest.main()
