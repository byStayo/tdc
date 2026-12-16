import copy
import unittest
from fractions import Fraction

from scripts import hrtf_605 as reports, order_size_605 as mix


def panel():
    return {(fund, "ODD" if int(size) < 5000 else "ROUND", size): 10
            for fund in reports.FUNDS for size in mix.SIZES}


class MarketOrderSizes(unittest.TestCase):
    def test_orders_are_counted_in_each_firm_separately(self):
        months = [panel() for _ in range(4)]
        months[1]["TLT", "ODD", "250"] = 20
        months[3]["TLT", "ODD", "250"] = 5
        rates = mix.ratios(months)
        self.assertEqual([r["TLT"] for r in rates],
                         [Fraction(1, 7), Fraction(1, 4), Fraction(1, 7), Fraction(1, 13)])
        self.assertTrue(all(r["QQQ"] == Fraction(1, 7) for r in rates))

    def test_require_matching_firm_month_lot_and_size_before_calculation(self):
        for key in (("QQQ", "ODD", "250"), ("SPY", "ROUND", "200000")):
            for n in (1, 4):
                months = [panel() for _ in range(4)]
                for m in months[:n]:
                    del m[key]
                with self.assertRaises(ValueError):
                    mix.ratios(months)
        for q in (0, -1, True, 4.5, 10**13):
            bad = panel()
            bad["IWM", "ODD", "1000"] = q
            with self.assertRaises(ValueError):
                mix.ratios([bad]*4)
        for lot, size in (("FRACT","250"), ("ODD","0")):
            bad = panel()
            bad["IWM",lot,size] = 1
            with self.assertRaises(ValueError):
                mix.ratios([bad]*4)

    def test_only_plain_market_orders_qualify_and_volume_cannot_weigh_an_order_twice(self):
        def make(fund, lot, size, count):
            r = ["0"]*55
            r[:8] = ["T", "JNST", "202610", fund, lot, size, "MXXNN", str(count)]
            r[8] = str((int(size)+5)*count)
            r[9:13] = ["400","0","395","5"]
            r[13], r[41] = "400", "400"
            return r
        rows = [make(*k, v) for k, v in panel().items()]
        rows += [make("TLT","FRACT","250",300),make("TLT","ODD","0",250)]
        stop = rows[0].copy()
        stop[6] = "MXXNY"
        def read(records, venue="JNST"):
            counts = {}
            reports.market_orders(("|".join(r).encode() for r in records), "202610",
                                  reporter=venue, order_counts=counts)
            return counts
        self.assertEqual(read(rows+[stop]),panel())
        with self.assertRaises(ValueError):
            read(rows+[rows[1]])
        with self.assertRaises(ValueError):
            read(rows, "HRTF")
        for field in (7, 8, 11, 13, 41):
            changed = copy.deepcopy(rows)
            changed[1][field] = "0"
            with self.assertRaises(ValueError):
                read(changed)

    def test_exact_document_identity_for_each_center(self):
        self.assertEqual(reports.source("202610","zip","JNST"),
                         "https://www.janestreet.com/static/execution-quality-reports/JNST202610.zip")
        self.assertEqual(reports.source("202610","csv"),"https://public.s3.com/rule605/hrtf/HRTF202610.csv")
        with self.assertRaises(ValueError):
            reports.source("202610","zip","JSJX")
        index=mix.Directory()
        index.feed('<a href="/static/execution-quality-reports/JNST202610.zip">download</a>'
                   '<a href="/static/execution-quality-reports/JNST202610.csv?changed">other</a>')
        self.assertIn(reports.source("202610","zip","JNST"), index.urls)
        self.assertNotIn(reports.source("202610","csv","JNST"), index.urls)
