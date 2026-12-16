import copy
from hashlib import sha256
from pathlib import Path
import sys
import unittest
from tempfile import TemporaryDirectory

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
import x_overlap as x


def mock_month():
    plan=x.policy()
    days={}
    groups={}
    stats={}
    for day in x.DAYS:
        r=x.day_rec(plan["funds"],x.QUERIES)
        r["observed"]=600
        r.update(records=510,originals=450,multiple=80)
        for query in x.QUERIES:
            groups[day,query]=r["queries"][query]=110
        for fund in plan["funds"]:
            r["mentions"][fund]=120
            stats[day,fund]=(120,10)
        days[day]=r
    plan["rows"]=600*len(days)
    return plan,days,groups,stats


class Coverage(unittest.TestCase):
    def test_cross_tag_is_one_original_and_two_mentions(self):
        a=x.day_rec(x.history.FUNDS,x.QUERIES)
        x.add_post(a,"original",{"QQQ","IWM"})
        x.add_post(a,"quote",{"QQQ"})
        self.assertEqual([a[k] for k in ("records","originals","multiple")],[2,1,1])
        self.assertEqual(a["mentions"],{"SPY":0,"QQQ":2,"IWM":1,"DIA":0,"TLT":0})
        with self.assertRaises(ValueError):
            x.add_post(a,"forwarded",{"QQQ"})

    def test_threshold_and_missing_data(self):
        plan,days,groups,stats=mock_month()
        stats[x.DAYS[0],"TLT"]=(120,9)
        one=x.reconcile(plan,days,groups,stats)
        self.assertEqual(len(one),29)
        self.assertNotIn(x.DAYS[0], [r[0] for r in one])
        for key in ("originals","multiple"):
            bad=copy.deepcopy(days)
            bad[x.DAYS[0]][key]=610
            with self.assertRaises(ValueError):
                x.reconcile(plan,bad,groups,stats)
        stats[x.DAYS[0],"TLT"]=(121,9)
        with self.assertRaises(ValueError):
            x.reconcile(plan,days,groups,stats)

    def test_checked_boundaries_include_suppressed_dates(self):
        plan,days,groups,stats=mock_month()
        del stats[x.DAYS[-1],"QQQ"]
        with self.assertRaises(ValueError):
            x.reconcile(plan,days,groups,stats)
        plan,days,groups,stats=mock_month()
        days[x.DAYS[1]]["queries"]["cashtag_search"]+=1
        with self.assertRaises(ValueError):
            x.reconcile(plan,days,groups,stats)
        plan,days,groups,stats=mock_month()
        for r in days.values():
            r["originals"]=320
        with self.assertRaises(ValueError):
            x.reconcile(plan,days,groups,stats)

    def test_private_store_round_trip_and_tamper(self):
        plan,days,groups,stats=mock_month()
        rows=x.reconcile(plan,days,groups,stats)
        with TemporaryDirectory() as temp:
            root=Path(temp)
            x.persist(root,plan,rows)
            self.assertEqual(x.replay(root,plan,groups,stats),x.report(plan,rows))
            self.assertEqual(x.read_rows(root/x.FILE),rows)
            self.assertEqual(set(p.name for p in root.iterdir()),{x.FILE,"verification.json"})
            with self.assertRaises(ValueError):
                x.persist(root,plan,rows[1:])
            with (root/x.FILE).open("ab") as f:
                f.write(b"x")
            with self.assertRaises(ValueError):
                x.replay(root,plan,groups,stats)

    def test_arrow_repeated_post_ids_and_duplicate_funds(self):
        try:
            import pyarrow as pa
            import pyarrow.parquet as pq
        except ImportError:
            self.skipTest("Use the documented isolated Parquet reader to check the parser")
        def run(ids,tickers):
            t=pa.table(dict(tweet_id=ids,date=["2026-04-01"]*2,cashtags=tickers,
                            type=["quote","original"],lang=["en","und"],collection=[["cashtag_search"]]*2))
            stream=pa.BufferOutputStream()
            pq.write_table(t,stream)
            data=stream.getvalue().to_pybytes()
            return x.count_partition(data,len(data),sha256(data).hexdigest(),2,
                                     list(x.history.FUNDS),x.DAYS,x.QUERIES)["2026-04-01"]
        pair=[["QQQ","SPY"],["TLT"]]
        self.assertEqual(run(["key-a","key-b"],pair)["multiple"],1)
        for ids,names in [(["key-a","key-a"],pair),(["key-a","key-b"],[["SPY","SPY"],["QQQ"]])]:
            with self.assertRaises(ValueError):
                run(ids,names)


if __name__=="__main__":
    unittest.main()
