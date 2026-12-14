import importlib.util
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch
import pyarrow as pa

file = Path(__file__).resolve().parents[1] / "scripts" / "check-community-archive.py"
spec = importlib.util.spec_from_file_location("donor", file)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class ExportTest(unittest.TestCase):
    def setUp(self):
        self.at = datetime(2026, 10, 12, tzinfo=timezone.utc)
        self.rows = []
        for i in range(13):
            row = dict(account_id=str(i+1), tweet_id=str(9000+i), created_at=self.at - timedelta(minutes=i+1),
                       full_text=f"$SPY will rise. Example {i}", archive_upload_ids=["source"])
            for c in m.COLUMNS[5:]:
                row[c] = None
            self.rows.append(row)
        self.rows[-1].update(reply_to_tweet_id="1")
        self.rows[-2].update(archive_upload_ids=[])
        self.rows[-3].update(quoted_tweet_id="2")
        self.rows[0].update(retweeted_tweet_id="3")

    def fake(self):
        buf = io.BytesIO()
        # Keep the footer larger than the 64 KiB probe used by the file reader.
        table = pa.Table.from_pylist(self.rows).replace_schema_metadata({"checks": "a"*67000})
        m.pq.write_table(table, buf, row_group_size=5)
        self.body = buf.getvalue()
        meta = {"bytes":len(self.body), "rows":len(self.rows), "sha256":hashlib.sha256(self.body).hexdigest(),
                "columns":list(self.rows[0])}
        return "synthetic", "", meta, {row["account_id"] for row in self.rows}, self.at

    def execute(self, fixture, current):
        def read(url, size, a, b):
            return self.body[a:b]
        with patch.object(m, "interval", read), patch.object(m,"current",return_value=current), \
                patch.object(m.time, "sleep"):
            return m.scan(fixture)

    def test_insufficient_group_and_eligible_group(self):
        s = self.fake()
        result = self.execute(s, s)
        self.assertIsNone(result[0]["lastDay"]["authors"])
        self.rows[0].update(retweeted_tweet_id=None)
        s = self.fake()
        result = self.execute(s, s)
        self.assertEqual(result[0]["lastDay"], {"authors":10, "explicit":10})
        self.assertEqual([r["fund"] for r in result],["SPY","QQQ","IWM","DIA","TLT"])
        self.assertNotIn("Example", json.dumps(result))

    def test_changed_consent_aborts(self):
        s = self.fake()
        with self.assertRaises(ValueError):
            self.execute(s, (*s[:3],set(),self.at))

    def test_reject_superseded_or_corrupt_original(self):
        s = self.fake()
        s[2]["sha256"] = "0"*64
        with self.assertRaises(ValueError):
            self.execute(s,s)

    def test_check_latest_consent_clocks_and_totals(self):
        snapshot = self.fake()
        pointer = {"export_id": "2026-10-11T23-49-00Z", "created_at": "2026-10-11T23:49:00.320Z",
                   "schema_version": "1.0.0", "eligible_account_ids": sorted(snapshot[3]),
                   "consent_snapshot_at": "2026-10-12T00:00:00"}
        manifest = {**pointer, "publication": {"status": "published"},
                    "consent": {"snapshot_at": pointer["consent_snapshot_at"], "unmatched_members": 0,
                                "unmatched_optouts": 0, "eligible_accounts": len(snapshot[3])},
                    "files": {"tweets": {**snapshot[2], "path": "tweets.parquet", "distinct_accounts": 13}}}
        self.assertEqual(m.eligibility(pointer, manifest, self.at), (snapshot[3], self.at))
        with self.assertRaises(ValueError):
            m.eligibility(pointer, manifest, self.at + timedelta(days=1))
        with self.assertRaises(ValueError):
            m.eligibility({**pointer, "eligible_account_ids": ["1"] * 13}, manifest, self.at)
        with self.assertRaises(ValueError):
            m.eligibility(pointer, {**manifest, "publication": {"status": "superseded"}}, self.at)
        with self.assertRaises(ValueError):
            m.eligibility(pointer, {**manifest, "consent": {**manifest["consent"], "unmatched_optouts": 1}}, self.at)
        other = "2026-10-12T00:00:00-05:00"
        with self.assertRaises(ValueError):
            m.eligibility({**pointer, "consent_snapshot_at": other},
                          {**manifest, "consent": {**manifest["consent"], "snapshot_at": other}}, self.at)

    def test_missing_members_retweets_and_superseded_ids_are_never_counted(self):
        self.rows[0].update(retweeted_tweet_id=None)
        snapshot = self.fake()
        partial = (*snapshot[:3], snapshot[3] - {"1"}, self.at)
        self.assertIsNone(self.execute(partial, partial)[0]["lastDay"]["authors"])
        with self.assertRaises(ValueError):
            self.execute(snapshot, ("superseded", *snapshot[1:]))

    def test_index_gaps_are_hashed_without_allocating_full_file(self):
        spans = [(4, 1000000), (125000000, 127000000)]
        parts = list(m.ranges(spans, 258000000, 120))
        self.assertEqual(parts[0][0], 0)
        self.assertEqual(parts[-1][1], 258000000 - 120)
        self.assertTrue(all(a[1] == b[0] for a,b in zip(parts,parts[1:])))
        self.assertTrue(all(0 < b-a <= 32000000 for a,b,i in parts))
        self.assertEqual([i for _,_,i in parts if i is not None],[0,1])


if __name__ == "__main__":
    unittest.main()
