"""Local originals are optional. Unit tests exercise the fail-closed paths without HTTP."""
import hashlib
import importlib
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
a = importlib.import_module("verify-issuer-adjusted")
w = a.wmr


def visa():
    return {"earnings": [{"date": "2026-10-27", "ticker": "V", "quarter": "Q4 FY2026", "timing": "AMC",
        "company": "Visa", "eps_basis": "adjusted", "revenue_currency": "USD",
        "filing_url": a.EDGAR + "0001403161/000140316126000126/q42026earningsrelease.htm",
        "eps": "3.48", "eps_estimate": "3.44"}]}


def equity(isin):
    return ET.fromstring(f"""<invstOrSec xmlns="http://www.sec.gov/edgar/nport"><name>Medtronic PLC</name><cusip>000000000</cusip>
        <identifiers><isin value="{isin}"/></identifiers>
        <invCountry>IE</invCountry><curCd>USD</curCd><assetCat>EC</assetCat><payoffProfile>Long</payoffProfile>
        <balance>7</balance><units>NS</units><valUSD>22</valUSD><pctVal>0.167304590768</pctVal></invstOrSec>""")


class Adjusted(unittest.TestCase):
    def test_unreviewed_basis_precision_clock_and_duplicate(self):
        self.assertEqual((348, 344), a.expectation("V", visa()))
        for key, value in (("eps_basis", "GAAP"), ("eps", "3.480"), ("eps", "1e3"),
                           ("quarter", "Q1 FY2027"), ("timing", "BMO"), ("filing_url", ""),
                           ("revenue_currency", "CAD"), ("eps_estimate", "3.43")):
            example = visa()
            example["earnings"][0][key] = value
            with self.assertRaises(ValueError):
                a.expectation("V", example)
        with self.assertRaises(ValueError):
            a.expectation("V", {"earnings": visa()["earnings"] * 2})

    def test_calendar_rejects_another_issuer_revenue_unadjusted_or_missing_amount(self):
        title, item, time, link = a.EVENTS["MDT"]
        r = {"date_kst": "2026-11-24", "country": "US", "time_kst": time, "indicator": title,
             "item": item, "source_url": link, "actual": "$1.34", "forecast": "$1.33"}
        self.assertEqual(a.expectation("MDT", {"macro": [r]}), (134, 133))
        for key, changed in (("time_kst", "06:45"), ("item", "Medtronic revenue"), ("actual", "$1.3"),
                             ("item", "Analog Devices adjusted EPS"), ("item", "Medtronic GAAP EPS"),
                             ("forecast", ""), ("country", "IE"), ("source_url", "https://example.org")):
            with self.assertRaises(ValueError):
                a.expectation("MDT", {"macro": [{**r, key: changed}]})

    def test_zero_cusip_is_never_an_identity(self):
        other = equity("IE00DOESNOT1")
        mdt = equity("IE00BTN1Y115")
        self.assertEqual(a.weight("MDT", [other, mdt]), 17)
        for stocks in ([other], [other, other], [mdt, mdt]):
            with self.assertRaises(ValueError):
                a.weight("MDT", stocks)
        mdt.find("{*}payoffProfile").text = "Short"
        with self.assertRaises(ValueError):
            a.weight("MDT", [mdt])

    def test_dated_capture_and_columns(self):
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            path = base / w.DIR
            path.mkdir(mode=0o700, parents=True)
            header = ",".join(w.COLUMNS["earnings"].split())
            raw = (header + "\n2026-10-27,V,Visa,Q4 FY2026,AMC,3.48,adjusted,3.44,,USD,,,url\n").encode()
            digest = hashlib.sha256(raw).hexdigest()
            d = path / ("earnings-" + digest[:12])
            d.mkdir(mode=0o700)
            (d / "original").write_bytes(raw)
            stamp = "2026-12-14T18:00:00.000Z"
            meta = {"source": w.BASE + w.FILES["earnings"], "sha256": digest, "retrievedAt": stamp,
                    "sent": "Mon, 14 Dec 2026 18:00:00 GMT", "lastModified": None}
            (d / "source.json").write_text(json.dumps(meta))
            for name in ("source.json", "original"):
                (d / name).chmod(0o600)
            def read(s=stamp):
                return w.read(base, "earnings", digest, a.sec.timestamp(s))
            self.assertEqual(read()[1][0]["ticker"], "V")
            with self.assertRaises(ValueError):
                read("2026-12-14T17:59:59.999Z")
            (d / "original").write_bytes(raw.replace(b"3.44", b"3.19"))
            with self.assertRaises(ValueError):
                read()
            for data in (raw.replace(b"eps_basis", b"eps"), raw + b"unavailable\n", raw.split(b"\n")[0]):
                with self.assertRaises(ValueError):
                    w.table("earnings", data)
            with self.assertRaises(ValueError):
                w.licence(b"<p>Free</p>")

    @unittest.skipUnless((w.WEB / w.DIR / ("listing-" + w.REVIEW["listing"][:12])).exists(),
                         "Local publisher originals unavailable")
    def test_real_replay_and_independently_mutated_filings(self):
        now = datetime.now(timezone.utc)
        for fund in a.FUNDS:
            rows = a.replay(w.WEB, fund, now)
            self.assertEqual([r["adjustedCents"] - r["estimateCents"] for r in rows["results"]],
                             [4] if fund == "DIA" else [4, 1, 7])
            with self.assertRaises(ValueError):
                a.replay(w.WEB, fund, a.sec.timestamp("2026-12-14T18:03:00Z"))
        for symbol, data in a.COMPANIES.items():
            path = w.WEB / ".consensus/private-sec-fund-reports" / data[3]
            text = a.m.plain((path / "release.htm").read_bytes())
            eps = {"V": "3.48", "MDT": "1.34", "KR": "1.23"}[symbol]
            at = text.rindex(eps)
            with self.assertRaises(ValueError):
                a.reported(symbol, text[:at] + "7.89" + text[at+len(eps):])
            summary = json.loads((path / "filings").read_bytes())
            index = (path / "index.htm").read_bytes()
            item = (path / "item.htm").read_bytes()
            for modified, statement in ((index.replace(data[6].encode(), b"other.htm"), item),
                                        (index, item.replace(b"99.1", b"99.2"))):
                with self.assertRaises(ValueError):
                    a.verify_filing(symbol, summary, modified, statement)


if __name__ == "__main__":
    unittest.main()
