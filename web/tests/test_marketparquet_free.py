from contextlib import redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import runpy
import sys
from unittest.mock import patch
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
free = runpy.run_path(str(SCRIPTS / "check-marketparquet-free.py"))
days = free["DAYS"]
key = "bt_fixture"
origin = "https://marketparquet.com"


def api_doc(plan="free", **updates):
    asset = dict(asset_type="etf_daily", access="limited", earliest_date=days[0], latest_date=days[-1])
    return json.dumps(dict(plan=plan, assets=[{**asset, **updates}])).encode()


class RegisteredSample(unittest.TestCase):
    def test_rejects_unknown_paid_and_out_of_range_before_any_download(self):
        for doc in (api_doc("other"), api_doc("full"), api_doc(access="none"), api_doc(asset_type="stock_daily"),
                    api_doc(latest_date=days[-2]), api_doc(earliest_date=days[1])):
            with self.assertRaises(ValueError):
                free["collect"](key, dict(ORIGIN=origin, read=lambda url, k: doc))

    def test_all_dates_and_funds_are_required_in_the_same_run(self):
        requests = []
        def read(url, token):
            self.assertEqual(key, token)
            requests.append(url)
            return api_doc()

        def source(day, token):
            self.assertEqual(key, token)
            requests.append(day)
            stamp = origin + "/api/v1/download/etf_daily/" + day
            return {"session":day, "download":{"source":stamp}, "sha256":"4" * 64,
                    "bars":{s:dict(open=100, close=101) for s in free["TEST"]["FUNDS"]}}
        api = dict(ORIGIN=origin, read=read, fetch_session=source)
        rows = free["collect"](key, api)
        self.assertEqual(len(requests), 29)
        self.assertEqual(requests[1:], days)
        self.assertEqual(len(free["TEST"]["parse"](rows)["TLT"]), 28)
        api["fetch_session"] = lambda day, unused: {"httpStatus":404}
        with self.assertRaises(ValueError):
            free["collect"](key, api)

    def test_never_uses_subscriber_key_or_discloses_transport_details(self):
        for use_key in (False, True):
            env = {"MARKETPARQUET_API_KEY":"bt_paid","MARKETPARQUET_ARCHIVE_LICENSE":"confirmed"}
            if use_key:
                env["MARKETPARQUET_SAMPLE_API_KEY"] = key
            buf = StringIO()
            with patch.dict(os.environ, env, clear=True), patch.object(sys, "argv", ["check"]), redirect_stdout(buf):
                with patch.object(runpy,"run_path",side_effect=ValueError(key + "?signature=bad")) as load:
                    self.assertEqual(free["main"](), 1 if use_key else 2)
                    self.assertEqual(load.call_count,int(use_key))
            data = buf.getvalue()
            self.assertNotIn("bt_",data)
            self.assertNotIn("signature",data)
            self.assertFalse(json.loads(data)["paid"])


if __name__ == "__main__":
    unittest.main()
