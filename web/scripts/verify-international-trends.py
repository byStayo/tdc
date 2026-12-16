"""Independent replay of ETFIQ's regional indicator counts. Never writes a file."""
import argparse
import datetime as dt
import hashlib
import json
import re
import runpy
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
support = runpy.run_path(str(ROOT / "scripts/verify-ons-services-study.py"))
private, js_hash, check, stamp = (support[x] for x in ("private", "js_hash", "check", "stamp"))
FUNDS = ("VXUS", "VGK", "VPL", "VWO", "EWC")
VERSION = "regional-trends-v1"
SITE = "https://etfiq.com"
LICENSE = SITE + "/license/"
TERMS = "ea6b301f55bee7cef002f6170d1672f626d10a1f84e162c403ae43fc3bbe3066"
POLICY = "42ebe2dc4719d650a4f1db65057affbcad75740c15252db851ec6ddde42c1631"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("Unexpected redirect from ETFIQ")


def compare_page(fund, day, url, row, pin):
    request = urllib.request.Request(url, headers={
        "User-Agent": "The Daily Consensus public research https://thedailyconsensus.com",
        "Accept": "application/json",
    })
    with urllib.request.build_opener(NoRedirect).open(request, timeout=8) as res:
        raw = res.read(225_001)
        check(res.status == 200 and len(raw) <= 225_000, "Unusable page")
    doc = json.loads(raw)
    check(doc["as_of"] == day.strftime("%b ") + str(day.day) + day.strftime(", %Y")
          and doc["url"] + "index.json" == url and doc["license"] == LICENSE
          and doc["publisher"]["url"] == SITE and doc["truncated"] is False,
          fund + " date or publisher changed")
    content = doc["content"]
    matches = re.findall(r"(\d+) Bullish, (\d+) Neutral, (\d+) Bearish of 17 votes:", content)
    check(len(matches) == 1 and tuple(map(int, matches[0])) == tuple(
        row[k] for k in ("bullish", "neutral", "bearish")), fund + " counts differ")
    for name, length in zip(("short", "intermediate", "long"), (20, 50, 200)):
        label = ("Bearish", "Neutral", "Bullish")[row[name] + 1]
        check(f"{name.title()} term: close against the {length}-day average {label} " in content,
              fund + " horizon mismatch")
    return hashlib.sha256(raw).hexdigest() == pin


def inspect(day, live):
    path = ROOT / ".consensus/private-research" / VERSION / (day.isoformat() + ".json")
    obj = json.loads(private(path, limit=25_000))
    d = obj["data"]
    check(set(obj) == {"data", "sha256"} and obj["sha256"] == js_hash(d) and
          set(d) == {"version", "session", "license", "policy", "sources", "rows"} and
          (d["version"], d["session"], d["license"], d["policy"]) == (VERSION, day.isoformat(), TERMS, POLICY),
          "Receipt identity or policy mismatch")
    wanted = [LICENSE, SITE + "/methodology/technical-analysis"]
    for fund in FUNDS:
        wanted += [f"{SITE}/data/trend/{fund}.json", f"{SITE}/funds/{fund.lower()}/technical/index.json"]
    proofs = d["sources"]
    check([x["url"] for x in proofs] == wanted and len({x["sha256"] for x in proofs}) == len(wanted)
          and all(re.fullmatch("[0-9a-f]{64}", x["sha256"]) and set(x) == {"at","url","sha256"} for x in proofs),
          "Unexpected or repeated source")
    clock = [stamp(x["at"]) for x in proofs]
    check(clock == sorted(clock) and clock[-1] - clock[0] <= dt.timedelta(minutes=1)
          and clock[0].astimezone(support["NY"]).date() > day and clock[-1] <= dt.datetime.now(dt.timezone.utc),
          "Capture window is wrong")
    check([x["fund"] for x in d["rows"]] == list(FUNDS), "Missing or misordered fund")
    scores = []
    matched = 0
    for i, row in enumerate(d["rows"]):
        a, b, c = (row[k] for k in ("bullish", "neutral", "bearish"))
        check(set(row) == {"bullish", "neutral", "bearish", "rsi", "short", "intermediate", "long", "fund"}
              and all(type(x) is int and x >= 0 for x in (a, b, c)) and a + b + c == 17
              and 0 <= row["rsi"] <= 100 and all(type(row[k]) is int and abs(row[k]) <= 1
              for k in ("short", "intermediate", "long")), "Wrong counts, horizons or retained fields")
        scores.append(a-c)
        if live:
            if i:
                time.sleep(.6)
            proof = proofs[3 + i*2]
            matched += compare_page(FUNDS[i], day, proof["url"], row, proof["sha256"])
    breadth = sum((x > 0) - (x < 0) for x in scores[1:])
    print(json.dumps({"session": day.isoformat(), "funds": len(scores), "regions": 4, "netRegions": breadth,
                      "liveCountsAndHorizons": len(scores) if live else None, "identicalPages": matched if live else None,
                      "sha256": obj["sha256"]}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("session", type=dt.date.fromisoformat)
    parser.add_argument("--compare-pages", action="store_true")
    args = parser.parse_args()
    inspect(args.session, args.compare_pages)
