"""Reconcile a public 13F with its own cover. Read only XML supplied by the publisher."""
import datetime as dt
import io
import json
import re
import sys
import xml.etree.ElementTree as ET

FILER = "{http://www.sec.gov/edgar/thirteenffiler}"
TABLE = "{http://www.sec.gov/edgar/document/thirteenf/informationtable}"
SECURITIES = {
    "78462F103": ("SPY", "STATE STR SPDR S&P 500 ETF T", "TR UNIT"),
    "46090E103": ("QQQ", "INVESCO QQQ TR", "UNIT SER 1"),
    "464287655": ("IWM", "ISHARES TR", "RUSSELL 2000 ETF"),
    "78467X109": ("DIA", "STATE STR SPDR DOW JONES IND", "UT SER 1"),
    "464287432": ("TLT", "ISHARES TR", "20 YR TR BD ETF"),
}


def require(check, message):
    if not check:
        raise ValueError(message)


def value(node, path, optional=False):
    matches = node.findall(path)
    if optional and not matches:
        return None
    require(len(matches) == 1 and not len(matches[0]) and (matches[0].text or "").strip(),
            "Missing or ambiguous 13F field " + path)
    return matches[0].text.strip()


def number(node, path):
    raw = value(node, path)
    require(re.fullmatch(r"[0-9]{1,16}", raw) and int(raw) < 2**53, "Invalid integer in " + path)
    return int(raw)


def original(xml, limit):
    require(0 < len(xml) <= limit and b"\x00" not in xml and
            not re.search(br"<!\s*(?:DOCTYPE|ENTITY)", xml, re.I), "Unexpected XML document")
    return xml


def cover_header(data, identity):
    doc = ET.fromstring(original(data, 90000))
    require(doc.tag == FILER + "edgarSubmission", "Wrong cover namespace")
    for node in doc.iter():
        if node.tag.startswith(FILER):
            node.tag = node.tag[len(FILER):]
    header = "headerData/filerInfo/"
    cover = "formData/coverPage/"
    summary = "formData/summaryPage/"
    amended = identity["amendment"]
    stamp = dt.date.fromisoformat(identity["period"]).strftime("%m-%d-%Y")
    require(value(doc, header + "liveTestFlag") == "LIVE" and
            value(doc, header + "filer/credentials/cik") == identity["cik"] and
            value(doc, header + "periodOfReport") == stamp == value(doc, cover + "reportCalendarOrQuarter") and
            value(doc, cover + "filingManager/name") == identity["name"] and
            value(doc, cover + "reportType") == "13F HOLDINGS REPORT", "13F cover differs from filing")
    kind = value(doc, "headerData/submissionType")
    flag = value(doc, cover + "isAmendment", True)
    if amended:
        require(kind == "13F-HR/A" and flag in ("true", "1") and
                number(doc, cover + "amendmentNo") == amended and
                value(doc, cover + "amendmentInfo/amendmentType") == "RESTATEMENT",
                "Only full, sequential restatements can replace an earlier filing")
    else:
        require(kind == "13F-HR" and flag in (None, "false", "0") and
                not doc.findall(cover + "amendmentInfo") and not doc.findall(cover + "amendmentNo"), "Original 13F required")
    omitted = value(doc, summary + "isConfidentialOmitted", True)
    require(omitted in (None, "false", "0"), "Confidential positions require review")
    managers = {}
    for item in doc.findall(summary + "otherManagers2Info/otherManager2"):
        seq = value(item, "sequenceNumber")
        cik = value(item, "otherManager/cik")
        require(seq not in managers and re.fullmatch("[1-9][0-9]*", seq) and
                re.fullmatch("[0-9]{10}", cik) and cik not in managers.values() and
                cik != identity["cik"], "Ambiguous included manager")
        managers[seq] = cik
    count = number(doc, summary + "tableEntryTotal")
    require(len(managers) == number(doc, summary + "otherIncludedManagersCount") and
            0 < count <= 30000, "Invalid reported manager or row count")
    return managers, count, number(doc, summary + "tableValueTotal"), omitted is None


def reconcile(cover, table, identity):
    managers, expected, dollars, unspecified = cover_header(cover, identity)
    positions = {fund: {"shares": 0, "calls": 0, "puts": 0} for fund, _, _ in SECURITIES.values()}
    selected = set()
    total = count = 0
    doc = ET.iterparse(io.BytesIO(original(table, 15500000)), events=("start", "end"))
    depth = 0
    for event, node in doc:
        if event == "start":
            depth += 1
            if depth == 1:
                require(node.tag == TABLE + "informationTable", "Missing 13F table")
            elif depth == 2:
                require(node.tag == TABLE + "infoTable", "Unexpected row")
            require(depth <= 8 and node.tag.startswith(TABLE), "Unexpected nesting or namespace")
            node.tag = node.tag[len(TABLE):]
            continue
        depth -= 1
        if depth != 1:
            continue
        count += 1
        total += number(node, "value")
        cusip = value(node, "cusip")
        if cusip in SECURITIES:
            fund, issuer, unit = SECURITIES[cusip]
            require(value(node, "nameOfIssuer") == issuer and value(node, "titleOfClass") == unit and
                    value(node, "shrsOrPrnAmt/sshPrnamtType") == "SH", "Unexpected ETF identity or basis")
            side = {None: "shares", "Call": "calls", "Put": "puts"}.get(value(node, "putCall", True))
            other = value(node, "otherManager", True)
            discretion = value(node, "investmentDiscretion")
            require(side and (other is None or other in managers) and discretion in ("DFND", "SOLE", "OTR"),
                    "Unrecognized option or manager")
            key = (fund, side, discretion, other)
            require(key not in selected, "Ambiguous duplicate position")
            selected.add(key)
            amount = number(node, "shrsOrPrnAmt/sshPrnamt")
            require(amount > 0 and number(node, "value") > 0, "Zero or invalid ETF entry")
            positions[fund][side] += amount
        node.clear()
    require((count, total) == (expected, dollars), "Information table does not match the cover")
    require(all(0 < n < 2**53 for row in positions.values() for n in row.values()),
            "All five funds and all three categories need reported positions")
    return {"positions": positions, "entries": count, "affiliates": sorted(managers.values()),
            "omissionFlagAbsent": unspecified}


if __name__ == "__main__":
    try:
        # The caller bounds both deliveries independently. Do not echo input or field values.
        identity = json.loads(sys.stdin.buffer.readline(1000))
        size = int(sys.stdin.buffer.readline(10))
        require(0 < size <= 90000, "Cover size out of bounds")
        result = reconcile(sys.stdin.buffer.read(size), sys.stdin.buffer.read(15500001), identity)
        print(json.dumps(result, separators=(",", ":")))
    except (KeyError, ValueError, TypeError, ET.ParseError) as error:
        sys.exit("13F verification failed. " + (str(error) if type(error) is ValueError else "Check the original documents."))
