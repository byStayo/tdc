"""Read only the TSP board's monthly participant transfers. No network or writes.

Read the numeric labels by position under each fund. An independent rendering
checks the signed heights, the unit scale and the rounding identity. A known
image-only page needs OCR. Never fall back to inferring a number from a bar.
"""
import base64
import calendar
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from typing import NamedTuple

# Only this scanned chart was visually reviewed against the original. No label
# values are compiled in. Unknown scans fail until separately inspected.
SCANNED = {"3185db0c9bad1bbbb513c1fe11b0fec8713ad65e3351a1d7acd8d0e113d32b9b": 12}
# Compare the signed, ordered labels to the separate review of this one scan.
# A version change in OCR must not introduce even a single rounding change.
REVIEWED_AMOUNTS = "f4e6214c3dc7acf492e03b605d4aca27e1d4ea8c2b40b1f2567b8da62705cc80"
HEIGHT = 2000
COLUMNS = ("G", "F", "C", "S", "I", "L", "MFW")


def check(ok, message):
    if not ok:
        raise ValueError(message)


def call(cmd, raw):
    run = subprocess.run(cmd, input=raw, capture_output=True, timeout=45,
                         env={**os.environ, "OMP_THREAD_LIMIT": "1", "LC_ALL": "C"})
    check(run.returncode == 0 and 0 < len(run.stdout) <= 12_000_000, "Document reader failed")
    return run.stdout


def prose(pdf):
    return " ".join(call(["pdftotext", "-layout", "-", "-"], pdf).decode().split())


def month(end):
    value = dt.date.fromisoformat(end)
    check(value.day == calendar.monthrange(value.year, value.month)[1], "Need a month end")
    return value.strftime("%B %Y")


def meeting(doc, end):
    text = prose(doc)
    check("FEDERAL RETIREMENT THRIFT INVESTMENT BOARD" in text.upper() and
          "MINUTES OF THE MEETING" in text.upper(), "Wrong federal board minutes")
    dates = re.findall(r"convened a meeting of the Board members on ([A-Z][a-z]+ \d{1,2}, 20\d\d)", text)
    check(len(dates) == 1, "Ambiguous federal meeting")
    day = dt.datetime.strptime(dates[0], "%B %d, %Y").date()
    first = dt.date.fromisoformat(end) + dt.timedelta(days=1)
    subject = month(end) + " Investment Program Review"
    check(day.replace(day=1) == first and subject in text, "Review missing from monthly minutes")
    links = call(["pdfinfo", "-url", "-"], doc).decode().splitlines()
    reports = [line.split()[-1] for line in links if re.search(
        r"investment(?:-|%20)+program(?:-|%20)+review", line, re.I)]
    check(len(reports) == 1, "Expected a single investment program attachment")
    return {"url": reports[0], "meeting": day.isoformat()}


class Word(NamedTuple):
    text: str
    left: float
    right: float
    y: float

    @property
    def x(self):
        return (self.left + self.right) / 2


def native_words(doc, end):
    raw = call(["pdftotext", "-bbox", "-", "-"], doc)
    pages = ET.fromstring(raw).findall(".//{*}page")
    check(1 <= len(pages) <= 36, "Unexpected review page count")
    choices = []
    for idx, page in enumerate(pages, 1):
        nodes = page.findall(".//{*}word")
        if not any(node.text == "Interfund" for node in nodes):
            continue
        h, w = (float(page.get(k)) for k in ("height", "width"))
        check(0.70 < w / h < 0.85 and 600 < h < 1300, "Unexpected federal chart layout")
        s = HEIGHT / h
        words = [Word(node.text, s * float(node.get("xMin")), s * float(node.get("xMax")),
                      s * (float(node.get("yMin")) + float(node.get("yMax"))) / 2) for node in nodes]
        if "MFW" in [word.text for word in words]:
            choices.append((idx, words))
    check(len(choices) == 1, "Expected one searchable monthly transfer chart")
    return choices[0]


# Reuse only the text positions from an independently verified Tesseract pass.
# The issuer PDF, page raster, signed labels, axes and bar heights still have to match.
REVIEWED_OCR = "b0b3dfc86e5ea5da20ed79efddafde603e41d42d7af8f7d03c9cea5b40c8040b"


def read_scan(image):
    return call(["tesseract", "stdin", "stdout", "-l", "eng", "--psm", "6", "tsv"], image)


def replay_scan(source, page, image, receipt):
    raw = json.dumps(receipt, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    check(hashlib.sha256(raw).hexdigest() == REVIEWED_OCR and
          SCANNED.get(source) == page == receipt["page"] and source == receipt["document"],
          "OCR receipt differs from the reviewed chart")
    # A new rasterizer can change pixels without changing the source document.
    # Re-read that scan rather than using coordinates from the previous rendering.
    if hashlib.sha256(image).hexdigest() != receipt["raster"]:
        return read_scan(image)
    return base64.b64decode(receipt["tsv"], validate=True)


def scan_words(tsv):
    words = []
    for line in tsv.decode().splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) != 12 or not parts[-1]:
            continue
        left, top, w, h = map(int, parts[6:10])
        word = parts[-1]
        if "$" in word and top > 1060 and left > 300:
            check(float(parts[10]) >= 80, "Low-confidence dollar figure on scanned page")
        words.append(Word(word, left, left + w, top + h / 2))
    return words


def amount(label):
    digits = r"\$(?:0|[1-9]\d{0,2}(?:,\d{3})*)"
    check(re.fullmatch(digits + r"|\(" + digits + r"\)", label), "Unknown dollar notation")
    value = int(re.sub(r"[^\d]", "", label))
    check(0 <= value <= 100_000, "Transfer outside review range")
    return -value if label.startswith("(") else value


def decode(words, end, scanned):
    title = [w for w in words if w.text == "Monthly" and 850 < w.y < 1400 and w.x > 380]
    check(len(title) == 1, "Missing horizontal title")
    top = title[0].y
    header = sorted([w for w in words if abs(w.y - top) < 8], key=lambda w: w.x)
    check(" ".join(w.text for w in header) == "Monthly Net Interfund Transfers", "Wrong measure")
    following = [w for w in words if top + 10 < w.y < top + 70 and 450 < w.x < 1095]
    check(" ".join(w.text for w in sorted(following, key=lambda w: w.x)) == month(end), "Wrong transfer period")
    tail = [w for w in words if w.text == "MFW" and 1500 < w.y < 1900]
    check(len(tail) == 1, "Missing mutual fund window")
    bottom = tail[0].y
    names = sorted([w for w in words if abs(w.y - bottom) < 8], key=lambda w: w.x)
    # On the one reviewed scan OCR reads the capital letter I as the digit 1.
    labels = [w.text for w in names]
    if scanned and len(labels) == 13 and labels[8] == "1":
        labels[8] = "I"
    check(" ".join(labels) == "G Fund F Fund C Fund S Fund I Fund L Funds MFW", "Unexpected TSP fund columns")
    anchors = [(names[i].left + names[i+1].right) / 2 for i in range(0, 12, 2)] + [names[-1].x]
    spacing = (anchors[-1] - anchors[0]) / 6
    check(125 < spacing < 183 and all(abs(x - anchors[0] - i * spacing) < 8 for i, x in enumerate(anchors)),
          "Ambiguous TSP column geometry")
    money = [w for w in words if top < w.y < bottom and "$" in w.text]
    axis = sorted([w for w in money if w.x < anchors[0] - spacing * .58], key=lambda w: w.y)
    ticks = [amount(w.text) for w in axis]
    check(4 <= len(ticks) <= 14 and ticks.count(0) == 1 and min(ticks) < 0 < max(ticks),
          "Missing signed chart axis")
    step = ticks[0] - ticks[1]
    scale = (axis[-1].y - axis[0].y) / (ticks[0] - ticks[-1])
    zero = axis[ticks.index(0)].y
    check(step > 0 and all(t == ticks[0] - step*i and abs(zero-t*scale-w.y) < 5
                           for i, (w, t) in enumerate(zip(axis, ticks))), "Nonlinear transfer axis")
    numbers = sorted([w for w in money if w not in axis], key=lambda w: w.x)
    check(len(numbers) == 7, "Seven complete groups required")
    result = []
    for w, x in zip(numbers, anchors):
        value = amount(w.text)
        gap = zero - value*scale - w.y
        check(abs(w.x - x) < .15*spacing and min(ticks) <= value <= max(ticks) and
              abs(gap) <= .23*spacing and (not value or value*gap > 0), "Label differs from fund or axis")
        result.append(value)
    check(abs(sum(result)) <= 3, "Net movements do not balance within rounding")
    return result, anchors, zero, scale


def image_at(doc, page):
    return call(["pdftoppm", "-singlefile", "-f", str(page), "-l", str(page), "-scale-to", str(HEIGHT), "-"], doc)


def check_chart(image, labels, anchors, zero, scale):
    magic, dimensions, peak, data = image.split(b"\n", 3)
    width, height = map(int, dimensions.split())
    check(magic == b"P6" and peak == b"255" and 1400 <= width <= 1700 and height == HEIGHT
          and len(data) == width * height * 3, "Unexpected chart raster")
    for x, value in zip(anchors, labels):
        # Test the band occupied by the center of the bar. Thin anti-aliased
        # edges of type on scanned pages can contain isolated blue pixels.
        ys = []
        for y in range(1000, 1860):
            hits = 0
            for offset in (-24, -16, -8, 0, 8, 16, 24):
                pos = 3 * (width*y + round(x) + offset)
                red, green, blue = data[pos:pos+3]
                if blue >= 130 and blue - red > 78 and blue - green > 27:
                    hits += 1
            if hits >= 6:
                ys.append(y)
        expected = value * scale
        if not ys:
            check(abs(expected) < 4, "Missing transfer bar")
            continue
        check(ys[-1] - ys[0] + 1 == len(ys) and abs(len(ys) - abs(expected)) < 6 and
              abs(ys[0] - min(zero, zero - expected)) < 6 and abs(ys[-1] - max(zero, zero - expected)) < 6,
              "Transfer bar disagrees with amount or sign")


def review(doc, end, meeting_at, ocr=None, export=False):
    text = prose(doc)
    subject = "SUBJECT: " + month(end) + " Investment Program Review"
    stamp = dt.date.fromisoformat(meeting_at)
    check("FEDERAL RETIREMENT THRIFT INVESTMENT BOARD" in text.upper() and subject in text and
          "DATE: " + stamp.strftime("%B %d, %Y").replace(" 0", " ") in text and
          "interfund transfer activity" in text.lower(), "Review identity, meeting or period mismatch")
    check(not re.search(r"copyright|confidential|proprietary|do not distribute|distribution prohibited|©", text, re.I),
          "Review document use notice requires inspection")
    source = hashlib.sha256(doc).hexdigest()
    scanned = SCANNED.get(source)
    check(ocr is None or (scanned and not export), "Unexpected OCR receipt")
    if scanned:
        page = scanned
        image = image_at(doc, page)
        tsv = replay_scan(source, page, image, ocr) if ocr is not None else read_scan(image)
        words = scan_words(tsv)
    else:
        check("Monthly Net Interfund Transfers (millions)" in text, "Unknown transfer chart unit")
        page, words = native_words(doc, end)
        image = image_at(doc, page)
    values, x, zero, scale = decode(words, end, bool(scanned))
    if scanned:
        signature = hashlib.sha256(json.dumps(values, separators=(",", ":")).encode()).hexdigest()
        check(end == "2026-08-31" and signature == REVIEWED_AMOUNTS, "Scanned transfers differ from review")
    check_chart(image, values, x, zero, scale)
    row = {"page": page, "mode": "reviewed-scan" if scanned else "native", "values": values}
    if scanned and export:
        receipt = {"document": source, "page": page, "raster": hashlib.sha256(image).hexdigest(),
                   "tsv": base64.b64encode(tsv).decode()}
        # Different rasterizers and OCR versions may produce valid signed labels.
        # Keep the full slow check unless this is the exact reviewed extraction.
        if hashlib.sha256(json.dumps(receipt, sort_keys=True, separators=(",", ":")).encode()).hexdigest() == REVIEWED_OCR:
            row["ocr"] = receipt
    return row


def main():
    items = json.load(sys.stdin)
    check(isinstance(items, list) and 1 <= len(items) <= 3, "Invalid TSP reading count")
    rows = []
    for item in items:
        doc = base64.b64decode(item["raw"], validate=True)
        check(0 < len(doc) <= 2_940_000 and doc.startswith(b"%PDF-") and doc.strip().endswith(b"%%EOF"),
              "Unexpected TSP document")
        if "meeting" not in item:
            check(set(item) == {"raw", "date"}, "Unexpected meeting fields")
            rows.append(meeting(doc, item["date"]))
        else:
            check(set(item) <= {"raw", "date", "meeting", "ocr", "export"} and
                  ("ocr" not in item or isinstance(item["ocr"], dict)) and type(item.get("export", False)) is bool,
                  "Unexpected chart fields")
            rows.append(review(doc, item["date"], item["meeting"], item.get("ocr"), item.get("export", False)))
    print(json.dumps(rows, separators=(",", ":")))


def run():
    try:
        main()
    except subprocess.TimeoutExpired:
        # The local reader can replay the same bytes once. A bad PDF, changed
        # chart or mismatched date must never be marked as a timeout.
        raise SystemExit(75) from None


if __name__ == "__main__":
    run()
