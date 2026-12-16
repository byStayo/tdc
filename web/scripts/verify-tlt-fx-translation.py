"""Rebuild the seven-currency translation factor independently with decimal arithmetic."""
import argparse
from datetime import datetime, timedelta, time
from decimal import Decimal, ROUND_HALF_UP
from importlib import import_module
import json
import re
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

m = import_module("verify-morning-hour")
schedule = import_module("verify-ons-services-study")
CURRENCIES = ("EUR", "JPY", "GBP", "CHF", "CAD", "AUD", "CNY")
URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml"


def verify(snapshot, reference=False):
    check = m.require
    cutoff, issue = m.stamp(snapshot["cutoff"]), m.stamp(snapshot["issuedAt"])
    day = issue.date()
    check(day == cutoff.date() and time(7,20) <= cutoff.time() <= issue.time() < time(9,30))
    check(schedule.market_close(day) is not None)
    prior = [d for i in range(12,0,-1) if schedule.market_close(d := day - timedelta(days=i)) is not None][-2:]
    check(len(prior) == 2 and all(schedule.market_close(d) == 16 for d in prior))
    signals = {s["id"]: s for s in snapshot["signals"]}
    check(len(signals) == len(snapshot["signals"]))
    item = snapshot.get("tltFxTranslation")
    if not reference:
        check(item and "tltChartCurrency" not in snapshot and "tltCurrencyEffect" not in snapshot and
              "tlt-nasdaq-closing-auctions" not in signals and "prior-hour-regular-TLT" not in signals)
    first, last = [day.isoformat() for day in prior]
    source = signals["fx-EUR"]["source"]
    key = source["sha256"]
    check(re.fullmatch("[a-f0-9]{64}",key))
    receipt = m.read(m.PRIVATE / "private-ecb-fixes/v1" / (key+".json"))
    check(receipt["url"] == URL and receipt["sha256"] == m.digest(receipt["text"].encode()) == key)
    release = datetime.combine(prior[1], time(16), ZoneInfo("Europe/Berlin"))
    check(release <= m.stamp(receipt["retrievedAt"]) <= m.stamp(source["retrievedAt"]) <= cutoff)
    check("<!DOCTYPE" not in receipt["text"].upper())
    archive = {}
    for block in ElementTree.fromstring(receipt["text"]).iter():
        date = block.get("time")
        if date is None:
            continue
        check(date not in archive)
        rates = {"EUR": Decimal(1)}
        for node in block:
            c, rate = node.get("currency"), Decimal(node.get("rate"))
            check(c not in rates and rate.is_finite() and rate > 0)
            rates[c] = rate
        archive[date] = rates
    dates = sorted(archive)
    check(dates[-2:] == [first, last] and len(archive) <= 90)
    deltas = []
    for c in CURRENCIES:
        s = signals["fx-"+c]
        check(s["family"] == "fx" and "TLT" in s["instruments"] and s["status"] == "available" and s["unit"] == "USD")
        check(s["source"]["url"] == URL and s["source"]["observedAt"] == last and s["source"]["sha256"] == key
              and s["source"]["retrievedAt"] == source["retrievedAt"] and s["metrics"][0]["label"] == f"1 {c} in USD")
        for point, date in zip(s["series"], dates, strict=True):
            value = archive[date]["USD"] / archive[date][c]
            check(point["date"] == date and abs(Decimal(str(point["value"]))/value - 1) < Decimal("1e-14"))
        foreign = [archive[d][c] / archive[d]["USD"] for d in (first,last)]
        deltas.append((foreign[1]/foreign[0] - 1)*100)
    middle = sorted(deltas)[3].quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
    expected = {"method":"tlt-usd-conversion-factor-v1", "from":first, "through":last, "archiveHash":key,
                "verifiedAt":receipt["retrievedAt"], "stronger":sum(d>0 for d in deltas),
                "weaker":sum(d<0 for d in deltas),"medianPercent":float(middle)}
    if not reference or "tltFxTranslation" in snapshot:
        check(expected == item)
    return {k:v for k,v in expected.items() if k not in ("archiveHash", "verifiedAt")} | {
        "crossChecks":len(dates)*7, "referenceOnly":reference}


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("edition")
    parser.add_argument("--reference-only", action="store_true", help="Reconstruct inputs on a primary-price issue")
    args = parser.parse_args()
    m.require(re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z",args.edition))
    original = (m.BASE / "public/consensus" / (args.edition + ".json")).read_bytes()
    snapshot = json.loads(original)
    m.require(snapshot["id"] == args.edition and snapshot["origin"] == "prospective")
    day = m.stamp(snapshot["issuedAt"]).date()
    witness = m.read(m.PRIVATE / f"private-preopen/{day}/{args.edition}.json")
    m.require(witness["archiveSha256"] == m.digest(original))
    m.require(m.stamp(snapshot["issuedAt"]) <= m.stamp(witness["observedAt"]) < datetime.combine(day,time(9,30),m.NY))
    print(json.dumps(verify(snapshot,args.reference_only)))
