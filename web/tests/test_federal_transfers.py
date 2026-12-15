import base64
import hashlib
import json
import runpy
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

reader = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/read-federal-transfers.py"))
Word = reader["Word"]
verify = reader["check_chart"]
month = "2026-07-31"
amounts = [-1000, 500, 750, -250, 900, -900, 0]
centers = [400 + i * 140 for i in range(7)]
baseline, scale = 1440, .16


def word(text, x, y):
    return Word(text, x - 10, x + 10, y)


def label(value):
    cash = f"${abs(value):,}"
    return f"({cash})" if value < 0 else cash


def chart():
    words = [word(t, 530 + i * 120, 1010) for i, t in enumerate("Monthly Net Interfund Transfers".split())]
    words += [word("July", 715, 1055), word("2026", 800, 1055)]
    for i, fund in enumerate(("G", "F", "C", "S", "I", "L")):
        words += [word(fund, centers[i] - 22, 1830), word("Funds" if i == 5 else "Fund", centers[i] + 22, 1830)]
    words.append(word("MFW", centers[-1], 1830))
    words += [word(label(t), 230, baseline - t * scale) for t in range(1500, -1501, -500)]
    for x, t in zip(centers, amounts):
        words.append(word(label(t), x, baseline - t * scale - (20 if t >= 0 else -20)))
    return words


def pixels(values):
    w = 1450
    img = bytearray(w * 2000 * 3)
    for x, value in zip(centers, values):
        a, b = sorted((baseline, round(baseline - value * scale)))
        for y in range(a, b):
            p = (y * w + x - 29) * 3
            img[p:p+180] = bytes([0, 55, 205]) * 60
    return b"P6\n1450 2000\n255\n" + img


class TransfersTest(unittest.TestCase):
    def test_only_timeout_exits_with_temporary_status(self):
        run = reader["run"]
        def fail():
            raise subprocess.TimeoutExpired("pdftotext", 45)
        with patch.dict(run.__globals__, {"main": fail}), self.assertRaises(SystemExit) as stopped:
            run()
        self.assertEqual(stopped.exception.code, 75)
        def invalid():
            raise ValueError("Changed chart")
        with patch.dict(run.__globals__, {"main": invalid}), self.assertRaises(ValueError):
            run()

    def test_native_selection_and_reversed_reading_order(self):
        values, x, zero, ratio = reader["decode"](chart()[::-1], month, False)
        self.assertEqual((values, x, zero, ratio), (amounts, centers, baseline, scale))
        verify(pixels(amounts), values, x, zero, ratio)

    def test_amounts(self):
        self.assertEqual(reader["amount"]("($1,024)"), -1024)
        self.assertEqual(reader["amount"]("$34"), 34)
        for text in ["$1234", "($30", "0", "1,200", "$1O8", "($13.50)", "$100,011", "$-4", "$12,34"]:
            with self.subTest(text=text), self.assertRaises(ValueError):
                reader["amount"](text)

    def test_different_or_incomplete_month(self):
        for wrong in ["2026-07-30", "2026-08-31"]:
            with self.assertRaises(ValueError):
                reader["decode"](chart(), wrong, False)

    def test_extraction_rejects_missing_group_wrong_axis_and_unbalanced_total(self):
        for before, after in [("Monthly", "Annual"), ("C", "S"), ("I", "1"), ("MFW", "Fund"),
                              ("$1,500", "$1,498"), ("$750", "$740"), ("($250)", "$250")]:
            with self.subTest(before=before, after=after), self.assertRaises(ValueError):
                reader["decode"]([w._replace(text=after if w.text == before else w.text) for w in chart()], month, False)
        for partial in [chart()[:-1], chart() + chart()[-1:], chart()[1:]]:
            with self.assertRaises(ValueError):
                reader["decode"](partial, month, False)

    def test_bars_refuse_changed_amounts_even_if_the_row_balances(self):
        for two in [[500, -1000], [0, 0], [-850, 350], [1000, -500]]:
            with self.assertRaises(ValueError):
                verify(pixels(two + amounts[2:]), amounts, centers, baseline, scale)

    def test_receipt_only_reuses_the_verified_scan_and_rechecks_pixels(self):
        doc, image = b"synthetic reviewed TSP scan", b"checked raster"
        fake = {"document":hashlib.sha256(doc).hexdigest(), "page":12,
                "raster":hashlib.sha256(image).hexdigest(), "tsv":"b2Ny"}
        signature = hashlib.sha256(json.dumps(fake, sort_keys=True, separators=(",",":")).encode()).hexdigest()
        replay = reader["replay_scan"]
        with patch.dict(replay.__globals__, {"REVIEWED_OCR":signature, "SCANNED":{fake["document"]:12},
                        "read_scan":lambda img: b"fresh"}):
            self.assertEqual(replay(fake["document"], 12, image, fake), b"ocr")
            self.assertEqual(replay(fake["document"], 12, image+b"changed", fake), b"fresh")
            for source, page, proof in [("0"*64, 12, fake), (fake["document"], 11, fake),
                                        (fake["document"], 12, {**fake, "tsv":"YmFk"}),
                                        (fake["document"], 12, {**fake, "info":""})]:
                with self.assertRaises(ValueError):
                    replay(source, page, image, proof)

    def test_real_scan_rechecks_amounts_even_if_reused(self):
        source, = reader["SCANNED"]
        directory = Path(__file__).resolve().parents[1]/".consensus/private-frtib/v1"
        file = directory/("ocr-"+source+".json")
        if not file.is_file():
            self.skipTest("The publisher’s reviewed scan is absent")
        original = base64.b64decode(json.loads((directory/"bytes"/(source+".json")).read_bytes())["raw"])
        receipt = json.loads(file.read_bytes())
        review = reader["review"]
        def no_ocr(_):
            self.fail("Ran OCR on an identical raster")
        # A different renderer must fall back to a fresh extraction.
        same = hashlib.sha256(reader["image_at"](original,12)).hexdigest() == receipt["raster"]
        with patch.dict(review.__globals__, {"read_scan":no_ocr} if same else {}):
            item = review(original,"2026-08-31","2026-09-22",receipt)
            self.assertEqual(item["mode"],"reviewed-scan")
            self.assertEqual(len(item["values"]),7)
            with patch.dict(review.__globals__, {"REVIEWED_AMOUNTS": "0"*64}), self.assertRaises(ValueError):
                review(original,"2026-08-31","2026-09-22",receipt)
            with patch.dict(review.__globals__, {"check_chart":lambda *args: reader["check"](False, "bars")}), \
                    self.assertRaisesRegex(ValueError,"bars"):
                review(original,"2026-08-31","2026-09-22",receipt)

    def test_no_new_ocr_fallback_or_restricted_reports(self):
        title = ("FEDERAL RETIREMENT THRIFT INVESTMENT BOARD DATE: August 5, 2026 "
                 "SUBJECT: July 2026 Investment Program Review interfund transfer activity ")
        review = reader["review"]
        for suffix in ["unknown scan", "confidential", "©", "proprietary", "do not distribute"]:
            with patch.dict(review.__globals__, {"prose": lambda _: title + suffix,
                                                "scan_words": lambda _: self.fail("Unknown scan")}), \
                    self.assertRaises(ValueError):
                review(b"No OCR", month, "2026-08-05")


if __name__ == "__main__":
    unittest.main()
