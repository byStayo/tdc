"""Recompute Irish household holdings from the Central Bank's original SHS workbook."""
import calendar
import io
import json
import re
import sys
from collections import Counter
from datetime import date, timedelta
from string import ascii_uppercase as letters
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
HEADERS = ("Reporting Period", "Holder Sector", "Instrument_Type", "Issuer_Region",
           "Issuer_Sector", "Nominal_Currency", "Original_Maturity", "€Mn")
HOLDERS = ("CI", "FVC", "HH", "IC", "IF", "MMF", "NFC", "OFI", "PF")
ISSUERS = ("CI", "GOV", "IF", "MMF", "NFC", "OFI")
REGIONS = ("Ireland", "Other Euro Area", "Rest of World", "United Kingdom", "United States")
INSTRUMENTS = (("Debt Securities", "Long-Term"), ("Debt Securities", "Short-Term"),
               ("IF Shares", "N/A"), ("Listed Shares", "N/A"), ("MMF Shares", "N/A"))
SHEETS = ("Index", "Notes", "Holder Sector", "Issuer Sector", "Issuer Region",
          "Instrument Type", "Whom-to-Whom", "Raw Data")
MAX_WORKBOOK = 2_600_000


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def xml(book, member):
    return ET.fromstring(xml_bytes(book, member))


def xml_bytes(book, member):
    raw = book.read(member)
    require(b"<!" not in raw and b"\x00" not in raw, "Unexpected workbook XML declaration")
    return raw


def workbook(body):
    require(0 < len(body) <= MAX_WORKBOOK, "Unexpected workbook size")
    with ZipFile(io.BytesIO(body)) as book:
        files = book.infolist()
        require(len(files) <= 180 and len({f.filename for f in files}) == len(files)
                and sum(f.file_size for f in files) <= 40_000_000
                and all(f.file_size <= 20_000_000 and f.compress_type in (ZIP_DEFLATED, ZIP_STORED)
                        and not f.flag_bits & 1 for f in files), "Unexpected holdings archive")
        doc = xml(book, "xl/workbook.xml")
        props = doc.find(NS + "workbookPr")
        require(props is not None and props.get("date1904", "0") in ("0", "false"), "Unexpected date system")
        sheets = doc.find(NS + "sheets")
        require(tuple(s.get("name", "").strip() for s in sheets) == SHEETS, "Unknown holdings sheets")
        rels = xml(book, "xl/_rels/workbook.xml.rels")
        ids = {r.get("Id"): r for r in rels}
        require(len(ids) == len(rels), "Duplicate workbook relationship")
        for i, sheet in enumerate(sheets, 1):
            link = ids.get(sheet.get("{" + REL + "}id"))
            require(link is not None and link.get("Type") == REL + "/worksheet"
                    and link.get("TargetMode", "Internal") == "Internal"
                    and link.get("Target") == "worksheets/sheet%d.xml" % i, "Unexpected worksheet link")
        strings = ["".join(si.itertext()) for si in xml(book, "xl/sharedStrings.xml")]
        require(0 < len(strings) <= 1500, "Unexpected workbook dictionary")
        return {i: worksheet(book, "xl/worksheets/sheet%d.xml" % i, strings, i == 8)
                for i in range(3, 9)}


def worksheet(book, member, strings, raw):
    data = xml_bytes(book, member)
    tag, body, row = NS+"worksheet", NS+"sheetData", NS+"row"
    depth, found, sheet = 0, False, None
    rows, last = {}, 0
    for kind, node in ET.iterparse(io.BytesIO(data), events=("start","end")):
        if kind == "start":
            depth += 1
            if depth == 1:
                require(node.tag == tag, "Missing worksheet")
            elif depth == 2 and node.tag == body:
                require(not found, "Repeated worksheet data")
                sheet, found = node, True
            continue
        if depth == 3 and sheet is not None:
            i = int(node.get("r", "0"))
            require(node.tag == row and last < i <= 70000, "Invalid or duplicated row")
            last = i
            cells = row_values(node, str(i), strings, raw)
            if cells:
                rows[i] = cells
            # Only retain the decoded values, never the complete cell tree.
            sheet.clear()
        elif depth == 2:
            node.clear()
            sheet = None
        depth -= 1
    require(found, "Missing worksheet data")
    return rows


address_pattern = re.compile(r"([A-Z]{1,3})([1-9][0-9]{0,4})")
integer_pattern = re.compile(r"-?\d{1,10}")
CELL, FORMULA, VALUE = (NS + key for key in ("c", "f", "v"))


def row_values(row, number, strings, raw):
    cells, seen = {}, set()
    for cell in row.findall(CELL):
        address = address_pattern.fullmatch(cell.get("r", ""))
        require(address and address[2] == number and address[1] not in seen and cell.find(FORMULA) is None,
                "Repeated, misaddressed or calculated cell")
        col = address[1]
        seen.add(col)
        if not raw and not len(cell):
            continue
        content = cell.findall(VALUE)
        require(len(content) == 1 and content[0].text is not None, "Missing or ambiguous cell")
        value = content[0].text
        if cell.get("t") == "s":
            require(value.isdecimal() and int(value) < len(strings), "Bad dictionary key")
            cells[col] = strings[int(value)]
        else:
            require(cell.get("t", "n") == "n" and integer_pattern.fullmatch(value), "Expected integer cell")
            cells[col] = int(value)
    return cells


def end_date(quarter):
    year, q = divmod(quarter, 4)
    month = 3 * (q + 1)
    return date(year, month, calendar.monthrange(year, month)[1])


def checked_totals(raw):
    require(raw.get(1) == dict(zip(letters, HEADERS)) and list(raw) == list(range(1, len(raw)+1)),
            "Missing reporting row or changed units")
    totals, seen, last = Counter(), set(), 0
    for i in range(2, len(raw) + 1):
        row = raw[i]
        require(set(row) == set("ABCDEFGH"), "Truncated holding")
        serial, holder, kind, area, issuer, currency, maturity, amount = (row[c] for c in letters[:8])
        require(isinstance(serial, int) and 41000 < serial < 60000 and isinstance(amount, int)
                and holder in HOLDERS and (kind, maturity) in INSTRUMENTS and issuer in ISSUERS
                and area in REGIONS and currency in ("Euro", "Non-Euro"), "Unexpected holding dimensions")
        period = date(1899, 12, 30) + timedelta(days=serial)
        q = period.year * 4 + (period.month-1)//3
        # The older extracts used the last weekday from 2016 Q4 through
        # 2019 Q2. No such adjustment applies to the reported observations.
        close = end_date(q)
        if 2016*4+3 <= q <= 2019*4+1:
            close -= timedelta(days=max(close.weekday()-4, 0))
        require(q >= 2014*4 and close == period, "Not a reporting quarter")
        key = q, holder, kind, area, issuer, currency, maturity
        require(key not in seen, "Duplicated holdings")
        seen.add(key)
        last = max(last, q)
        # Restatements can be negative. Compare exact sums before selecting the household subset.
        for label in ("All", holder, area, ("Issuer", issuer), (kind, maturity)):
            totals[q, label] += amount
        if holder == "HH":
            if kind == "Listed Shares":
                totals[q, "worldListed"] += amount
            for label in (issuer, "all"):
                totals[q, label, area] += amount
                totals[q, label, "world"] += amount
            if area == "United States":
                totals[q, "US", kind] += amount
    return totals, last


def check_series(sheet, totals, last, heading, categories, start):
    require(sheet[3]["C"] == heading, "Unexpected pivot source")
    labels = sheet[start-1]
    require(labels.get("A") == "Years" and labels.get("B") == "Quarters", "Wrong time axis")
    columns = letters[2:2 + len(categories) + 1]
    if heading == "Instrument_Type":
        require(sheet[4] == {"C": "Debt Securities", "E": "IF Shares", "F": "Listed Shares",
                             "G": "MMF Shares", "H": "Grand Total"}
                and [labels[c] for c in "CDEFG"] == [item[1] for item in INSTRUMENTS],
                "Changed maturity or instrument")
    else:
        require(tuple(labels[c] for c in columns) == categories + ("Grand Total",), "Changed breakdown")
    year = None
    first = 2014 * 4
    for q in range(first, last + 1):
        row = sheet[start + q - first]
        if "A" in row:
            year = int(row["A"])
        require((year, row.get("B")) == (q//4, "Qtr%d" % (q % 4 + 1)), "Changed pivot period")
        for col, label in zip(columns, categories + ("All",)):
            key = ("Issuer", label) if heading == "Issuer_Sector" and label != "All" else label
            require(row.get(col, 0) == totals[q, key], "Workbook totals disagree: %s" % heading)
    require(not any(i > start + last - first and (str(row.get("B", "")).startswith("Qtr") or
                any(k in row for k in columns)) for i, row in sheet.items()), "Ahead of underlying data")


def check_households(sheet, totals, q):
    require(sheet[3]["E"] == "Issuer_Region" and str(sheet[5].get("A")) == str(q//4)
            and sheet[5]["B"] == "Qtr%d" % (q % 4 + 1)
            and tuple(sheet[4][c] for c in "CDEFGHIJ") ==
            ("Holder Sector", "Issuer_Sector", *REGIONS, "Grand Total"), "Changed cross-table scope")
    start, = [i for i, row in sheet.items() if row.get("C") == "HH"]
    for i, label in enumerate((*ISSUERS, "all"), start):
        row = sheet[i]
        if label != "all":
            require(row.get("D") == label and row.get("C") == ("HH" if i == start else None), "Changed household block")
        else:
            require(row.get("C") == "HH Total" and "D" not in row, "Missing household total")
        for col, area in zip("EFGHIJ", (*REGIONS, "world")):
            require(row.get(col, 0) == totals[q, label, area], "Household reconciliation failed")


def reconcile(sheets, expected):
    totals, last = checked_totals(sheets[8])
    require(last >= 2026*4 + 1 and end_date(last).isoformat() == expected, "Release and workbook differ")
    check_series(sheets[3], totals, last, "Holder Sector", HOLDERS, 5)
    check_series(sheets[4], totals, last, "Issuer_Sector", ISSUERS, 5)
    check_series(sheets[5], totals, last, "Issuer_Region", REGIONS, 5)
    check_series(sheets[6], totals, last, "Instrument_Type", INSTRUMENTS, 6)
    check_households(sheets[7], totals, last)
    rows = []
    for q in range(2014*4, last+1):
        require(totals[q, "HH"] == totals[q, "all", "world"] and
                totals[q, "all", "United States"] == sum(totals[q, "US", k] for k in
                 ("Listed Shares", "IF Shares", "Debt Securities", "MMF Shares")), "Household amounts differ")
        if q >= last-3:
            rows.append(dict(date=end_date(q).isoformat(), listed=totals[q, "US", "Listed Shares"],
                             worldwide=totals[q, "worldListed"], usTotal=totals[q, "all", "United States"],
                             total=totals[q, "HH"], funds=totals[q, "US", "IF Shares"],
                             debt=totals[q, "US", "Debt Securities"], money=totals[q, "US", "MMF Shares"]))
    return rows


if __name__ == "__main__":
    print(json.dumps(reconcile(workbook(sys.stdin.buffer.read(MAX_WORKBOOK+1)), sys.argv[1]), allow_nan=False))
