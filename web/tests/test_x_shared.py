"""Run under the same offline Arrow environment as the monthly check."""
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
import unittest

import pyarrow as pa
import pyarrow.parquet as pq

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"scripts"))
import x_overlap as overlap
import x_shared as audit

DAY = "2024-01-01"
FUNDS = audit.FUNDS
SEARCH = "cashtag_search"
QUOTE = "quotes_of_stock_tweets"


def one_day(mutate=None):
    # Ten shared records each, plus one naming only SPY and QQQ through two searches.
    data = dict(tweet_id=[str(((1704067200000-1288834974657)<<22)+i) for i in range(11)],
                date=[DAY]*11, cashtags=[list(FUNDS)]*10 + [["SPY","QQQ","XYZ"]],
                type=["original"]*10 + ["quote"], lang=["en"]*11, collection=[[SEARCH]]*10+[[SEARCH,QUOTE]])
    if mutate:
        mutate(data)
    out = pa.BufferOutputStream()
    pq.write_table(pa.table(data),out)
    raw = out.getvalue().to_pybytes()
    result = overlap.count_partition(raw, len(raw), sha256(raw).hexdigest(), None,
                                     FUNDS, [DAY], audit.QUERIES, split=True)
    controls = ({DAY:{f:[10+int(i<2),10] for i,f in enumerate(FUNDS)}},
                {(DAY, SEARCH):11, (DAY, QUOTE):1})
    return result[DAY], controls


class TestShared(unittest.TestCase):
    def test_one_unit_per_post(self):
        row, c = one_day()
        value = audit.eligible(DAY,row,c)
        self.assertEqual(value,[DAY,[11,11,10,10,10],[10]*5,[150,150,120,120,120],11,11,2,True])
        audit.validate_month("2024-01",[value],c)
        self.assertEqual(len(audit.inventory()),28)
        self.assertEqual(len(audit.month_days("2024-02")),29)

    def test_invalid_identifiers_and_dates_never_accepted(self):
        for invalid in (lambda d:d["tweet_id"].__setitem__(0,d["tweet_id"][1]),
                        lambda d:d["tweet_id"].__setitem__(1,"not-a-key"),
                        lambda d:d["date"].__setitem__(2,"2024-01-02"),
                        lambda d:d["cashtags"].__setitem__(3,["QQQ","QQQ"])):
            with self.assertRaises(ValueError):
                one_day(invalid)

    def test_suppressed_day_still_requires_a_source_match(self):
        row, c = one_day()
        v = audit.eligible(DAY,row,c)
        c[0][DAY]["TLT"][1] = 9
        self.assertIsNone(audit.eligible(DAY,row,c))
        with self.assertRaises(ValueError):
            audit.validate_month("2024-01",[v],c)
        for field,key in (("queries",QUOTE),("mentions","TLT"),("units","IWM")):
            changed = deepcopy(row)
            changed[field][key] += 1
            with self.assertRaises(ValueError):
                audit.eligible(DAY,changed,c)

    def test_independent_tally_uses_whole_symbols_only(self):
        check = runpy.run_path(str(audit.WEB/"scripts/recount-x-shared.py"))
        sample = pa.table(dict(date=[DAY]*5,cashtags=[
            ["VIX","SPY"],["QQQ","SPY"],["TLT","IWM","DIA"],["QQQQ"],["SPYI","XYZ"]]))
        out = pa.BufferOutputStream()
        pq.write_table(sample,out)
        counts = check["tally"](out.getvalue().to_pybytes(),[DAY])
        self.assertEqual(counts[DAY],[3,2,[2,1,1,1,1],[90,30,20,20,20]])

    def test_no_silent_replacement(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/"test.json"
            h = audit.protect(path, {"days":[]})
            self.assertEqual(h, audit.protect(path, {"days":[]}))
            with self.assertRaises(ValueError):
                audit.protect(path, {"days":[1]})
            self.assertEqual(path.stat().st_mode & 0o077, 0)


if __name__ == "__main__":
    unittest.main()
