import sys
from datetime import datetime, timezone
from decimal import Decimal as D
from pathlib import Path
from unittest import TestCase, main

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from first_rate_recorded import load_minutes, observed, verify_five
from trading_commodity_extended import compare_mornings, grid, morning, versus_map

HEADER = "timestamp,open,high,low,close,volume\n"
EDGES = ("2026-12-11 04:07:00,20,22,18,21,10\n"
         "2026-12-11 04:09:00,21,24,20,22,11\n"
         "2026-12-11 09:29:00,21,22,19,20.01,14\n")
AGGREGATES = ("2026-12-11 04:05:00,20,24,18,22,21\n"
              "2026-12-11 09:25:00,21,22,19,20.01,14\n")


def parse(text, interval=1):
    return load_minutes((HEADER+text).encode(),interval)["2026-12-11"]


class ObservedTests(TestCase):
    def test_sparse_bars_are_verified_on_their_actual_clocks(self):
        sample = parse(EDGES)
        verify_five(sample,parse(AGGREGATES,5))
        self.assertEqual(observed(sample),[0.1,247,569,3])
        self.assertIsNone(observed({**sample,240:sample[247]}))
        self.assertIsNone(observed({k:v for k,v in sample.items() if k!=569}))
        self.assertEqual(observed(parse(EDGES.replace("20.01","19.99")))[0],-0.1)

    def test_ohlcv_changes_are_detected(self):
        for wrong in ("20,24,18,22,20","21,24,18,22,21","20,23,18,22,21",
                      "20,24,17,22,21","20,24,18,21,21"):
            with self.assertRaisesRegex(ValueError,"Unreconciled"):
                verify_five(parse(EDGES),parse(AGGREGATES.replace("20,24,18,22,21",wrong),5))

    def test_bad_prints_clocks_and_zero_volume_fail(self):
        for text in (EDGES+EDGES,EDGES.replace("04:07:00","04:07:01"),EDGES.replace(",10\n",",0\n"),
                     EDGES.replace("20.01","30"),EDGES.replace("20.01","NaN")):
            with self.assertRaises(ValueError):
                parse(text)
        with self.assertRaises(ValueError):
            parse(EDGES,5)

    def test_every_clock_and_share_matters(self):
        reference = parse(EDGES)
        sample = parse(EDGES.replace("04:09","04:08"))
        result=compare_mornings(sample,reference)
        self.assertTrue(result["sameTotal"])
        self.assertTrue(result["lastMatch"])
        self.assertFalse(result["openEligible"])
        self.assertFalse(result["sameClock"])
        self.assertEqual(result["equalMinutes"],2)
        self.assertFalse(versus_map(sample,{"offsets":[7,9,329],"change":D("0.05")})["matched"])

    def test_early_close_late_minutes_and_new_date_remain_outside_premarket(self):
        stamps=["2026-11-27 04:00","2026-11-27 09:29","2026-11-27 09:30",
                "2026-11-27 12:59","2026-11-27 13:00","2026-12-15 04:00"]
        stamp=datetime(2026,12,16,4,tzinfo=timezone.utc)
        def read(clock):
            return grid(("datetime_et,open,high,low,close,volume\n" +
                         "".join(d+",20,24,18,22,21\n" for d in clock)).encode(),stamp)
        tapes,excluded=read(stamps)
        self.assertEqual(excluded,1)
        self.assertEqual(list(morning(tapes["2026-11-27"])),[240,569])
        for invalid in ("2026-11-26 04:07","2026-11-27 03:59","2026-11-27 20:00","2026-12-16 04:07"):
            with self.assertRaises(ValueError):
                read([invalid])


if __name__=="__main__":
    main()
