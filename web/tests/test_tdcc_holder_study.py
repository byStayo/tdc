import datetime as dt
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import tdcc_holder_study as study


class HolderStudy(unittest.TestCase):
    def rows(self):
        output = []
        for code in (*study.INDEX, "00668K"):
            for tier in range(1, 18):
                record = {2: (2, 2000, "20.00"), 3: (1, 9000, "90.00"),
                          16: (1, 1000, "10.00"), 17: (3, 10000, "100.00")}.get(
                    tier, (0, 0, "0.00"))
                output.append(["20260508", code.ljust(6), str(tier), *map(str, record)])
        return output

    def test_non_trading_adjustment_does_not_add_a_holder_and_other_line_is_excluded(self):
        rows = self.rows()
        self.assertEqual(study.read_bands(rows, "2026-05-08"), {fund: 3 for fund in study.FUNDS})
        for n, col, value in [(0, 0, "20260507"), (0, 1, "00668K"), (0, 2, "2"),
                              (16, 3, "4"), (15, 4, "0"), (1, 4, "1800"), (1, 5, "50.00")]:
            with self.subTest(n=n, col=col):
                changed = self.rows()
                changed[n][col] = value
                with self.assertRaises(ValueError):
                    study.read_bands(changed, "2026-05-08")

    def test_daily_windows_wait_for_the_known_archive_date_and_skip_short_sessions(self):
        def row(day, post, n):
            return {"day": "2026-"+day, "archivedAt": "2026-"+post+"T12:00:00Z",
                    "holders": {fund: n for fund in study.FUNDS}}
        items = [row("05-08","05-09",100),row("05-15","05-16",200),row("05-22","05-23",400),
                 row("05-29","06-01",600),row("06-05","06-06",1000)]
        dates, skipped = study.date_plan(items)
        self.assertEqual([e["session"] for e in dates], ["2026-05-26", "2026-06-02", "2026-06-08"])
        self.assertEqual([e["directions"]["QQQ"] for e in dates], [0, -1, 1])
        self.assertEqual(skipped, [])
        with patch.object(study, "market_close", side_effect=lambda d: 13 if d == dt.date(2026,5,26) else 16):
            dates, skipped = study.date_plan(items)
            self.assertEqual(len(dates), 2)
            self.assertEqual(skipped, [{"week":"2026-05-22","reason":"short session"}])
        with self.assertRaisesRegex(ValueError, "out of order"):
            study.date_plan(items[:1] + items[2:])

    def test_prior_control_abstentions_and_flat_outcomes_use_exact_integer_loss(self):
        self.assertEqual(study.errors(1, 1, -1), [19, 0, 40])
        self.assertEqual(study.errors(-1, -1, 1), [19, 40, 40])
        self.assertEqual(study.errors(0, 0, 0), [0, 21, 0])
        self.assertEqual(study.errors(-1, 1, 1), [-21, 0, 0])
        picks = next(study.resample(25))
        self.assertEqual(picks, next(study.resample(25)))
        self.assertEqual(len(picks), 25)
        for i in range(0, 24, 4):
            self.assertEqual(picks[i:i+4], [(picks[i]+j)%25 for j in range(4)])

    def test_recovery_requires_an_exact_file_from_the_registered_url(self):
        from email.message import Message
        from io import BytesIO
        with TemporaryDirectory() as tmp, patch.object(study, "ROOT", Path(tmp)), \
                patch.object(study.time, "sleep"), patch.object(study, "urlopen") as fetch:
            entry = ("2026-05-08", "2026-05-09T05:00:00Z", "1"*40)
            url = study.MIRROR + entry[2] + "/snapshots/2026/" + entry[0] + ".csv"
            body = (",".join(study.HEADER) + "\n20260508,00646 ,1,0,0,0.00\n").encode()
            data = {"url":url, "receivedAt":"2026-05-09T23:00:00.000Z", "sha256":study.sha(body)}
            frozen = study.encoded({"sources":[{"source":data}],"anchor":{}})
            study.save(Path(tmp)/"inputs.json", frozen)
            with patch.object(study, "INPUT_DIGEST", study.sha(frozen)):
                for extra in (b"revision", b""):
                    response = BytesIO(body + extra)
                    response.status, response.url, response.headers = 200, url, Message()
                    response.headers["Content-Type"] = "text/csv"
                    fetch.return_value = response
                    if extra:
                        with self.assertRaisesRegex(ValueError,"original TDCC"):
                            study.source(entry, True)
                        self.assertEqual(len(list(Path(tmp).iterdir())), 1)
                    else:
                        self.assertEqual(study.source(entry, True), (body,data))
                        self.assertEqual(study.source(entry, True), (body,data))
                        self.assertEqual(fetch.call_count, 2)

    def test_inputs_never_bridge_the_launch_or_replace_a_different_original(self):
        with self.assertRaisesRegex(ValueError, "entry dates"):
            study.estimate([{"session":"2026-11-03", "prior":study.HISTORY}], {})
        with TemporaryDirectory() as temp:
            target = Path(temp)/"inputs.json"
            study.save(target, b"first")
            study.save(target, b"first")
            with self.assertRaisesRegex(ValueError, "differs"):
                study.save(target, b"later")
            self.assertEqual(target.read_bytes(), b"first")
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
