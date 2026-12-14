import tempfile
import sys
from datetime import datetime, timezone, timedelta
from decimal import Decimal
from email.utils import format_datetime
from pathlib import Path
from unittest import TestCase, main, mock
from hashlib import sha256

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import trading_commodity_source as tc
from private_source_comparison import DAYS


def page(fund):
    fields = "".join(f"<th>{cell}</th>" for cell in tc.FIELDS)
    rows = "".join("<tr><td>" + "</td><td>".join(
        (d, "101.00", "100.00", "102.00", "98.50", "1,500,000", "+1.00%")) + "</td></tr>"
        for d in reversed(DAYS[-15:]))
    return (f"<h1>{tc.NAMES[fund]} {fund} historical data</h1>"
            f'<button data-dl="daily" data-adj="0" data-id="{fund}"></button>'
            f"<p>Split-adjusted; dividends not added back.</p><table><tr>{fields}</tr>{rows}</table>")


def original(data, symbol="SPY"):
    now = datetime.now(timezone.utc) - timedelta(seconds=2)
    clock = format_datetime(now, usegmt=True)
    return {"url": tc.source(symbol), "status": 200, "started": now.isoformat(),
            "received": (now + timedelta(seconds=1)).isoformat(), "date": clock,
            "modified": clock, "sha256": sha256(data).hexdigest()}


class DailySource(TestCase):
    def test_all_five_in_calendar_order(self):
        plan = tc.reviewed_plan()
        self.assertEqual((plan["from"], plan["through"]), (DAYS[-15], DAYS[-1]))
        for fund in tc.FUNDS:
            bars = tc.extract(fund, page(fund), DAYS[-15:])
            self.assertEqual(list(bars), DAYS[-15:])
            self.assertEqual(bars["2026-11-27"], (Decimal("100.00"), Decimal("101.00")))

    def test_missing_adjustment_or_duplicate_table_fails(self):
        original_html = page("DIA")
        for changed in ["dividends", "102.00", "1,500,000", "+1.00%", "data-id", "2026-11-27",
                        "Open", 'data-adj="0"', "</td>", "<h1>", "101.00"]:
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                tc.extract("DIA", original_html.replace(changed, "?", 1), DAYS[-15:])
        with self.assertRaises(ValueError):
            tc.extract("DIA", original_html+original_html, DAYS[-15:])
        with self.assertRaises(ValueError):
            tc.extract("DIA", page("TLT"), DAYS[-15:])

    def test_high_low_order_and_missing_dates(self):
        for bad in [page("QQQ").replace("98.50","100.50"),
                    page("QQQ").replace("101.00","103.00"), page("QQQ").replace("100.00","0.00"),
                    page("QQQ").replace("100.00","100.001")]:
            with self.assertRaises(ValueError):
                tc.extract("QQQ", bad, DAYS[-15:])
        with self.assertRaises(ValueError):
            tc.extract("QQQ", page("QQQ"), DAYS[-14:])

    def test_metadata_and_server_clock(self):
        body=page("SPY").encode()
        meta=original(body)
        self.assertEqual(tc.check("SPY", body, meta), body.decode())
        for patch in [{"date":"Fri, 11 Dec 2020 13:00:00 GMT"}, {"url":tc.source("DIA")},
                      {"status":203}, {"extra":"not trusted"}, {"sha256":"d"*64},
                      {"started":"2020-01-01T00:00:00+00:00"}, {"modified":"Fri, 11 Dec 2120 13:00:00 GMT"}]:
            with self.assertRaises(ValueError):
                tc.check("SPY", body, {**meta, **patch})

    def test_policy_is_a_hard_stop(self):
        with self.assertRaises(ValueError):
            tc.reviewed_policy("<main>Revised</main>", "terms")

    def test_single_attempt_per_document_and_immutable_replay(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            data = page("IWM").encode()
            with mock.patch.object(tc,"fetch",return_value=(data,original(data,"IWM"))) as request, mock.patch.object(tc,"sleep"):
                first = tc.capture("IWM",folder,True)
                self.assertEqual(tc.capture("IWM",folder,True),first)
                (folder/"IWM.html").write_bytes(b"changed")
                with self.assertRaises(ValueError):
                    tc.capture("IWM",folder,True)
                request.assert_called_once()
            with mock.patch.object(tc,"fetch",side_effect=TimeoutError) as request:
                with self.assertRaises(TimeoutError):
                    tc.capture("DIA",folder,True)
                with self.assertRaises(FileExistsError):
                    tc.capture("DIA",folder,True)
                request.assert_called_once()

    def test_morning_limit_and_no_public_files(self):
        with tempfile.TemporaryDirectory() as temp:
            base=Path(temp)
            folder=tc.private(base/"2026-12-11",True)
            stamp=datetime(2026,12,15,4,58,tzinfo=timezone.utc)
            tc.seal(folder/"QQQ.attempt",stamp.isoformat().encode())
            with self.assertRaises(ValueError):
                tc.reserve(base/"2026-12-14",stamp+timedelta(minutes=1))
            with self.assertRaises(ValueError):
                tc.reserve(base/"2026-12-14",stamp+timedelta(minutes=8))
            tc.reserve(base/"2026-12-14",stamp+timedelta(minutes=12))
            (folder/"QQQ.attempt").chmod(0o644)
            with self.assertRaises(ValueError):
                tc.reserve(base/"2026-12-14",stamp+timedelta(days=1))


class MinuteSource(TestCase):
    def setUp(self):
        import trading_commodity_files as files
        self.files=files
        self.header="datetime_et,open,high,low,close,volume\n"
        self.sample=[]
        self.end=files.timestamp("2026-12-14T16:00:00.000Z")
        for day in files.MINUTES:
            start=datetime.strptime(day+" 09:30","%Y-%m-%d %H:%M")
            for pos in range(211 if day==files.EARLY else 390):
                name=(start+timedelta(minutes=pos)).strftime("%Y-%m-%d %H:%M")
                self.sample.append(self.line(name))
        self.sample.append(self.line("2026-12-14 10:00"))

    @staticmethod
    def line(when):
        return when+",100,102,99,101,1200"

    def check(self,data):
        return self.files.intraday((self.header+"\n".join(data)).encode(),self.end)

    def test_drops_partial_and_stops_at_correct_minute(self):
        self.files.check_plan()
        info,tape=self.check([row.replace("101,","102,") if "13:00" in row else row for row in self.sample])
        self.assertEqual(info["earlyCloseMinutes"],210)
        self.assertEqual(info["completeSessionGrids"],19)
        self.assertEqual(info["afterEarlyCloseExcluded"],1)
        self.assertEqual(info["activeDateExcluded"],1)
        self.assertEqual(tape[self.files.EARLY][1],Decimal(101))
        self.assertNotIn(self.files.DAY,tape)

    def test_does_not_fill_a_gap_or_accept_an_empty_first_minute(self):
        data=[row for row in self.sample if not row.startswith("2026-11-27 12:59")]
        data[0]=data[0].replace("1200","0")
        info,tape=self.check(data)
        self.assertEqual(info["missingMinutes"],{"2026-11-27":1})
        self.assertEqual(info["completeSessionGrids"],17)
        self.assertEqual(info["endpoints"],17)
        self.assertNotIn(self.files.EARLY,tape)
        self.assertNotIn(self.files.MINUTES[0],tape)

    def test_rejects_out_of_order_duplicates_and_foreign_clocks(self):
        for change in ["2026-11-16 09:31","2026-11-16 09:32","2026-11-16 09:29","2026-11-15 14:01"]:
            with self.assertRaises(ValueError):
                self.check([self.line(change),*self.sample[1:]])
        with self.assertRaises(ValueError):
            self.check([*self.sample,self.line("2026-12-14 11:01")])

    def test_wrong_price_or_date_types(self):
        for malformed in ["0001.0","1e10","0.00000001","NaN","1000.00","0.00","", "102,1"]:
            with self.assertRaises(ValueError):
                self.check([self.sample[0].replace(",100,",","+malformed+","), *self.sample[1:]])

class DailyDownload(TestCase):
    def setUp(self):
        import trading_commodity_files as files
        self.files=files
        self.header=b"date,open,high,low,close,volume\n"
        self.body="".join(d+",100,101,99,99.5,1000\n" for d in DAYS).encode()

    def test_all_dates_once_with_volume(self):
        self.assertEqual(list(self.files.daily(self.header+self.body)),DAYS)
        for data in [self.body.replace(b",1000",b",0",1), self.body.replace(b"-11-27",b"-11-26"),
                     self.body.split(b"\n",1)[1], self.body.replace(b"-12-11",b"-12-14")]:
            with self.assertRaises(ValueError):
                self.files.daily(self.header+data)

    def test_repeat_issues_on_a_single_opening_count_once_for_distinct(self):
        rows=self.files.daily(self.header+self.body)
        entries=[("a","v",0),("b","v",0),("c","v",1),("wait","v",len(DAYS))]
        accepted={("TLT","a","v","daily")}
        controls=((rows,rows),(rows,rows))
        cash={DAYS[1]:Decimal("0.75")}
        result=self.files.by_issue("TLT",rows,self.files.compare(rows,controls,cash),controls,cash,entries,accepted)
        self.assertEqual(result["daily"]["approved"],1)
        self.assertEqual(result["daily"]["distinct"],2)
        self.assertEqual(result["weekly"]["elapsed"],3)
        self.assertEqual(result["weekly"]["pending"],1)
        self.assertEqual(result["monthly"]["unresolved"],3)

    def test_cash_and_entry_boundaries_without_reading_any_forecasts(self):
        rows=self.files.daily(self.header+self.body)
        controls=((rows,rows),(rows,rows))
        cash={DAYS[1]:Decimal("0.75")}
        checks=self.files.compare(rows,controls,cash)
        checks["cashChecks"][DAYS[1]]=False
        compared=self.files.by_issue("TLT",rows,checks,controls,cash,[("a","v",0),("b","v",1)],set())
        self.assertEqual(compared["daily"]["within"],2)
        self.assertEqual(compared["weekly"]["within"],1)
        self.assertEqual(compared["monthly"]["within"],1)
        checks["differences"][DAYS[3]]=["shareBasis"]
        compared=self.files.by_issue("TLT",rows,checks,controls,cash,[("a","v",0),("b","v",1)],set())
        self.assertEqual(compared["daily"]["within"],2)
        self.assertEqual(compared["weekly"]["within"],0)
        self.assertEqual(compared["monthly"]["within"],0)

if __name__=="__main__":
    main()
