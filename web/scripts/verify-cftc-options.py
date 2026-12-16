"""Rebuild all five CFTC option changes directly from the issue's private receipts."""
import argparse
from datetime import date
import json
from pathlib import Path
import re
import runpy

WEB = Path(__file__).resolve().parents[1]
BASE = runpy.run_path(str(WEB / "scripts" / "verify-ons-services-study.py"))
check, private, sha, stamp = (BASE[name] for name in ("check", "private", "sha", "stamp"))
CODES = {"SPY": "13874A", "QQQ": "209742", "IWM": "239742", "DIA": "124603", "TLT": "020601"}
FIELDS = [(group + "_positions_" + side + suffix)
          for group, suffix in (("dealer", "_all"), ("asset_mgr", ""), ("lev_money", ""),
                                ("other_rept", ""), ("nonrept", "_all"))
          for side in (("long", "short") if group == "nonrept" else ("long", "short", "spread"))]


def receipt(kind, ref, url, cutoff):
    folder = WEB / ".consensus" / ("private-cftc-" + kind) / "v1"
    at, digest = ref["retrievedAt"], ref["sha256"]
    check(re.fullmatch("[0-9a-f]{64}", digest) and stamp(at) <= stamp(cutoff), "Bad receipt reference")
    identity = sha((at + ":" + digest).encode())
    record = json.loads(private(folder / "deliveries" / (identity + ".json")))
    text = json.loads(private(folder / "bodies" / (digest + ".json")))
    check(isinstance(text, str) and sha(text.encode()) == digest and record == {
        "version": 1, "provider": "cftc-" + kind, "receivedAt": at,
        "url": url, "sha256": digest, "bytes": len(text.encode())}, "CFTC receipt mismatch")
    return text


def printed(kind, ref, cutoff):
    observation = date.fromisoformat(ref["date"])
    prefix, label = ("options/financial_lof", "Options and Futures Combined") if kind == "option-print" else (
        "futures/financial_lf", "Futures Only")
    url = (f"https://www.cftc.gov/sites/default/files/files/dea/cotarchives/{observation.year}/"
           + prefix + observation.strftime("%m%d%y") + ".htm")
    text = receipt(kind, ref, url, cutoff)
    dates = set(re.findall(r"Traders in Financial Futures - (.+?) Positions as of ([A-Za-z]+ \d+, \d{4})", text))
    check(dates == {(label, observation.strftime("%B ") + str(observation.day) + observation.strftime(", %Y"))},
          "Wrong printed report or period")
    rows = {}
    for code in CODES.values():
        matches = re.findall(r"CFTC Code #" + code + r"\s+Open Interest is\s+([\d,]+)\s+Positions\s+([^\r\n]+)", text)
        check(len(matches) == 1, "Missing or duplicate printed market")
        interest, positions = matches[0]
        vector = [int(x.replace(",", "")) for x in positions.split()]
        check(len(vector) == 14 and min(vector) >= 0, "Incomplete CFTC position row")
        rows[code] = [int(interest.replace(",", ""))] + vector
    return rows


def verify(issue):
    check(stamp(issue["cutoff"]) <= stamp(issue["issuedAt"]), "Issue precedes cutoff")
    signals = {x["id"]: x for x in issue["signals"]}
    check(len(signals) == len(issue["signals"]), "Duplicate signal")
    seed = signals["tff-options-13874A"]
    source, proof = seed["source"], seed["optionInterestReports"]
    check(source["url"].startswith("https://publicreporting.cftc.gov/resource/udgc-27he.json?"),
          "Wrong public table")
    table = json.loads(receipt("option-interest", source, source["url"], issue["cutoff"]))
    dates = [p["date"] for p in proof]
    check(len(dates) == 2 and dates[0] < dates[1], "Expected two periods")
    positions = {fund: [] for fund in CODES}
    for slot, period in enumerate(("previous", "current")):
        day = dates[slot]
        ref = signals["cftc-13874A-asset"]["futuresAccounts"][period]
        check(ref["date"] == day, "Printed periods differ")
        future = printed("print", ref, issue["cutoff"])
        combined = printed("option-print", proof[slot], issue["cutoff"])
        clocks = set()
        for fund, code in CODES.items():
            signal = signals["tff-options-" + code]
            ledger = signals["cftc-" + code + "-asset"]["futuresAccounts"][period]
            clock = signals["cftc-" + code + "-leveraged"]["source"]
            check(ledger["date"] == day and ledger["sha256"] == ref["sha256"]
                  and ledger["retrievedAt"] == ref["retrievedAt"] and signal["optionInterestReports"] == proof
                  and signal["source"]["sha256"] == source["sha256"]
                  and signal["source"]["retrievedAt"] == source["retrievedAt"]
                  and signal["source"]["url"] == source["url"], "Inconsistent issue references")
            for name, expected in (("FutOnly", future[code]), ("Combined", combined[code])):
                rows = [x for x in table if x["cftc_contract_market_code"] == code
                        and x["report_date_as_yyyy_mm_dd"] == day + "T00:00:00.000"
                        and x["futonly_or_combined"] == name]
                check(len(rows) == 1, "Ambiguous CFTC table row")
                row = rows[0]
                check([int(row[k]) for k in ["open_interest_all"] + FIELDS] == expected, "Table and print differ")
                release = row[":created_at"]
                clocks.add(release)
                check(release == row[":updated_at"] and stamp(release).date() >= date.fromisoformat(day)
                      and all(stamp(release) <= stamp(t["retrievedAt"]) <= stamp(issue["cutoff"])
                              for t in (source, clock, ref, proof[slot]))
                      and (not slot or clock["releasedAt"] == release), "Unverified release clock")
            f, c = future[code], combined[code]
            net = [(c[k] - c[k + 1]) - (f[k] - f[k + 1]) for k in (1, 4, 7, 10, 13)]
            check(signal["series"][slot] == {"date": day, "value": c[0] - f[0]}
                  and signal["optionAccountPairs"]["options"][period] == net and abs(sum(net)) <= 2,
                  "Option vector disagrees with issue")
            positions[fund].append(net[2])
        check(len(clocks) == 1, "Mixed publication clocks")
    changes = {k: v[1] - v[0] for k, v in positions.items()}
    equities = [n for k, n in changes.items() if k != "TLT"]
    balance = sum(1 if n > 0 else -1 for n in equities) if min(map(abs, equities)) > 2 else None
    return {"periods": dates, "markets": changes, "equityBalance": balance}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--edition", help="Archived issue identifier, defaults to the current edition")
    args = parser.parse_args()
    edition = args.edition or json.loads((WEB / "lib/consensus/current.json").read_bytes())["id"]
    check(re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z", edition), "Bad edition")
    archive = json.loads((WEB / "public/consensus" / (edition + ".json")).read_bytes())
    check(archive["id"] == edition, "Wrong archive")
    print(json.dumps(verify(archive)))
