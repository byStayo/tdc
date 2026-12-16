import io
from decimal import Decimal as D
from pathlib import Path
import sys
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import finlab_sources as source
import review_finlab as review

DAYS = source.DAYS
EX = "2026-12-01"
CASH = {EX:D("0.50")}


def fixture():
    raw = {d:(D(99), D(100)) for d in DAYS}
    adjusted = {d: tuple(x * (D(".995") if d < EX else D(1)) * 2 for x in pair)
                for d, pair in raw.items()}
    rows = {d: list(map(str, raw[d]+adjusted[d])) for d in DAYS}
    return raw,adjusted,rows


class FinLab(unittest.TestCase):
    def test_rounding_range_honors_all_six_closes(self):
        a = {d:D(91+i) for i,d in enumerate(source.EXAMPLE)}
        b = {d:(n*D("1.0019")).quantize(D(".01")) for d,n in a.items()}
        self.assertTrue(source.same_scale(b, a))
        b[source.EXAMPLE[1]] += D(".02")
        self.assertFalse(source.same_scale(b,a))
        del a[source.EXAMPLE[-1]]
        with self.assertRaises(ValueError):
            source.same_scale(b,a)

    def test_both_fields_use_a_single_factor_and_credit_only_prior_holders(self):
        raw,adj,rows = fixture()
        stats = source.compare_fund(rows,[(raw,raw),(raw,raw)], CASH, raw)
        self.assertEqual(stats["adjustmentExceptions"],[])
        self.assertEqual(stats["issuerDates"],[EX])
        self.assertEqual(stats["earlyCloseRequiresExecutedCrosses"], "2026-11-27")
        self.assertEqual([r["complete"] for r in stats["windows"].values()], [28,24,8])
        self.assertEqual(stats["windows"]["daily"]["includesDistribution"],0)
        self.assertEqual(stats["windows"]["weekly"]["includesDistribution"],4)
        self.assertEqual(source.adjusted_failures(raw,adj,{}),[d for d in DAYS if d<EX])
        adj[EX] = (D("197.01"),adj[EX][1])
        self.assertEqual(source.adjusted_failures(raw,adj,CASH),[EX])
        with self.assertRaises(ValueError):
            source.adjusted_failures(raw,adj,{DAYS[0]:D(1)})

    def test_approval_stays_out_even_with_clean_adjustments(self):
        raw, _, rows = fixture()
        second = {**raw, DAYS[5]:(D(97),D(100))}
        result = source.compare_fund(rows,[(raw,raw),(second,raw)], CASH, raw)
        self.assertEqual(result["adjustmentExceptions"],[])
        self.assertIn("open",result["differences"][DAYS[5]])
        self.assertIn("shareBasis",result["differences"][DAYS[5]])
        self.assertLess(result["windows"]["weekly"]["checkedWithinLimits"],24)
        self.assertNotIn("prices",result)
        self.assertNotIn("eligible",result)

    def test_invalid_rows_or_changed_grant_never_qualify(self):
        raw, _, rows = fixture()
        for malformed in ([], rows[DAYS[0]][:-1], [99,"100","99","100"],
                          ["NaN","99","99","100"], ["-1","99","99","100"]):
            bad = {**rows,DAYS[0]:malformed}
            with self.assertRaises(ValueError):
                source.compare_fund(bad,[(raw,raw)]*2,CASH,raw)
        with self.assertRaises(ValueError):
            source.compare_fund(dict(reversed(rows.items())),[(raw,raw)]*2,CASH,raw)
        with self.assertRaises(ValueError):
            source.qualify({k:rows for k in list(source.FUNDS)[:-1]})
        with self.assertRaises(ValueError):
            source.grant(source.CITE)
        with self.assertRaises(ValueError):
            source.catalog("QQQ")
        with self.assertRaises(ValueError):
            source.example_prices("unrelated table")
        with self.assertRaises(ValueError):
            source.filed_close(b"revised")

    def test_offline_missing_and_tampered_packet(self):
        with TemporaryDirectory() as tmp, patch.object(review, "capture", side_effect=AssertionError):
            target = Path(tmp)
            self.assertIsNone(review.five(target,False))
            (target/review.FIVE).write_bytes(b'{"record":{},"sha256":"x"}')
            (target/review.FIVE).chmod(0o600)
            with self.assertRaises(ValueError):
                review.five(target,True)

    def test_noninteractive_review_cannot_prompt(self):
        with patch.object(review.sys,"stdin",io.StringIO()), patch.object(review,"capture",side_effect=AssertionError):
            with self.assertRaises(SystemExit):
                review.run("--collect")

    def test_sdk_cannot_substitute_adjusted_fields(self):
        raw,adj,rows=fixture()
        class Client:
            CacheStorage = object
            def __init__(self):
                self.calls=[]
            def set_market(self,market):
                self.market=market
            def set_storage(self,store):
                self.store=store
            def get(self,key):
                i=len(self.calls)
                self.calls.append(key)
                return {d:{f:rows[d][i] for f in source.FUNDS} for d in DAYS}
        data=Client()
        with patch.object(source, "row_values", side_effect=lambda values:values):
            result=source.download(data)
        self.assertEqual(data.calls,["us_fund_price:"+field for field in source.FIELDS])
        self.assertEqual(data.market,"us")
        self.assertEqual(list(result),list(source.FUNDS))
        self.assertEqual(result["IWM"],rows)


if __name__ == "__main__":
    unittest.main()
