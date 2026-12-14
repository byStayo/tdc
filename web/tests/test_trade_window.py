"""Synthetic auction examples exercise the private decoder without obtaining a key."""
import hashlib
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import verify_trade_window as w


def page(edge="open", day=w.SHORT):
    ns = w.clock("TLT", day, edge)
    flags = (25, 16) if edge == "open" else (8, 15)
    return {"status": "OK", "request_id": "fixture", "results": [
        {"price": 100.11, "size": 1200, "decimal_size": "1200.000", "id": str(i + 700),
         "exchange": 12, "tape": 3, "conditions": [flag], "sequence_number": 400 + i,
         "participant_timestamp": ns + 21 + i, "sip_timestamp": ns + 101 + i}
        for i, flag in enumerate(flags)]}


def check(p):
    return w.check_rows(json.dumps(p), "TLT", "open", w.clock("TLT", w.SHORT, "open"), 12, 1200)


class TradeWindow(unittest.TestCase):
    def test_nanosecond_and_decimal_identity(self):
        mark = check(page())
        self.assertEqual(mark.microdollars, 100110000)
        self.assertEqual(mark.participant, w.clock("TLT", w.SHORT, "open") + 21)
        self.assertEqual(mark.sip - mark.participant, 80)
        for day, seconds in [(w.SHORT, 210 * 60), (w.ORDINARY[0], 390 * 60)]:
            close = w.clock("TLT", day, "close")
            self.assertEqual(close - w.clock("TLT", day, "open"), seconds * w.NS)
            self.assertEqual(w.check_rows(json.dumps(page("close", day)), "TLT", "close", close, 12, 1200).code, "6")

    def test_keep_only_reviewed_sale_condition_modifiers(self):
        packet = page()
        packet["results"][0]["conditions"] = [0, 25, 9]
        packet["results"][1]["conditions"] = [0, 16]
        self.assertEqual(check(packet).code, "O")
        for i, event, modifiers in ((0, 25, (2, 12, 13, 17, 28, 33, 37, 39, 91)),
                                    (1, 16, (9, 17, 19, 37, 39, 91))):
            for modifier in modifiers:
                packet = page()
                packet["results"][i]["conditions"] = [event, modifier]
                with self.subTest(event=event, modifier=modifier), self.assertRaisesRegex(ValueError, "sale conditions"):
                    check(packet)

    def test_reject_changed_incomplete_or_corrected(self):
        for field, value in [
            ("correction", 1), ("correction", 8), ("correction", 10), ("correction", 12),
            ("conditions", [38]), ("conditions", [25, 16]), ("conditions", [8]), ("tape", 1), ("exchange", 4),
            ("trf_id", 202), ("price", 100.11000001), ("price", 100.12), ("size", 1201),
            ("decimal_size", "1200.01"), ("id", "701"), ("sequence_number", 401), ("ticker", "QQQ"),
            ("sip_timestamp", w.clock("TLT", w.SHORT, "open") + 2*w.NS), ("participant_timestamp", True)
        ]:
            with self.subTest(field=field, value=value):
                sample = page()
                sample["results"][0][field] = value
                with self.assertRaises(ValueError):
                    check(sample)
        for sample in [dict(page(), next_url="more"), dict(page(), results=page()["results"][:1]),
                       dict(page(), results=page()["results"]*2), dict(page(), status="DELAYED")]:
            with self.assertRaises(ValueError):
                check(sample)
        with self.assertRaises(ValueError):
            w.decode('{"a":1,"a":2}')
        with self.assertRaises(ValueError):
            w.check_rows(json.dumps(page()), "TLT", "open", w.clock("TLT", w.SHORT, "open"), 12, 1201)

    def test_disk_replay_is_pinned_and_mismatch_is_scoped(self):
        def put(name, obj):
            data = json.dumps(obj).encode()
            p = root / name
            p.write_bytes(data)
            p.chmod(0o600)
            return hashlib.sha256(data).hexdigest()

        now = datetime(2026,12,13,tzinfo=timezone.utc)
        control = {"fund":"TLT","session":w.SHORT,"open":100.11,"close":100.11,
                   "listingClose":100.11,"openingShares":1200,"closingShares":1200}
        control=w.decode(json.dumps(control))
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            self.assertEqual(w.evaluate(root, control, now)["open"], "missing")
            sha = put("exchanges.json", {"status":"OK","results":[
                {"type":"exchange","locale":"us","mic":"XNAS","asset_class":"stocks","id":12}]})
            for edge in ("open", "close"):
                base = f"TLT-{w.SHORT}-{edge}"
                stamp = put(base+".json",page(edge))
                meta = {"source":w.request("TLT",w.SHORT,edge),"status":200,"sha256":stamp,
                        "receivedAt":"2026-12-12T14:00:00.000Z","venueSha256":sha}
                put(base+".meta.json",meta)
            self.assertEqual(w.evaluate(root, control, now), {"fund":"TLT","session":w.SHORT,
                             "open":"matched_window","close":"matched_window"})
            self.assertEqual(w.evaluate(root, dict(control,open=101), now)["open"],"regular_difference")
            self.assertEqual(w.evaluate(root, dict(control,listingClose=100), now)["close"],"listing_difference")
            (root/(base+".json")).chmod(0o644)
            self.assertEqual(w.evaluate(root, control, now)["close"], "unverified")
            put(base+".json",dict(page("close"),request_id="changed"))
            self.assertEqual(w.evaluate(root, control, now)["close"], "unverified")
            put(base+".json",page("close"))
            put(base+".meta.json",dict(meta,source=w.request("QQQ",w.SHORT,"close")))
            result=w.evaluate(root,control,now)
            self.assertEqual(result["open"], "matched_window")
            self.assertEqual(result["close"], "unverified")
            self.assertNotIn("100.11", json.dumps(result))

    def test_all_fifteen_control_pairs_and_ex_date(self):
        controls = [dict(fund=fund, session=day, exDate=day == "2026-12-01",
                         open=100, close=101, listingClose=101, closingShares=1500,
                         openingShares=1200 if day == w.SHORT else None)
                    for fund, day in w.SESSIONS]
        self.assertEqual(len(controls), 15)
        self.assertEqual(len(set(w.SESSIONS)), 15)
        self.assertEqual(w.SESSIONS[-1], ("QQQ", w.SHORT))
        w.check_controls(controls)
        for ticker, day in w.SESSIONS:
            gap = w.clock(ticker, day, "close")-w.clock(ticker, day, "open")
            self.assertEqual(gap, (210 if day == w.SHORT else 390)*60*w.NS)
        for changed in [controls[:-1], list(reversed(controls)), controls[:1]+controls,
                        [dict(r, exDate=False) for r in controls],
                        [dict(r, exDate=r["session"] == "2026-12-02") for r in controls],
                        [dict(r, openingShares=None) for r in controls],
                        [dict(r, openingShares=1200) for r in controls],
                        [dict(r, closingShares=0) for r in controls],
                        [dict(r, listingClose=None) for r in controls]]:
            with self.assertRaises(ValueError):
                w.check_controls(changed)
        with self.assertRaises(ValueError):
            w.clock("TLT", "2026-11-26", "open")
        with self.assertRaises(ValueError):
            w.clock("QQQ", "2026-12-11", "close")
