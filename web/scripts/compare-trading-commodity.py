"""No forecasts, labels or individual prices in the report."""
from datetime import datetime
import json
import sys
from private_source_comparison import ARCHIVE, DAYS, compare, source_controls
from trading_commodity_source import FUNDS, SCOPE, capture_review, extract, reviewed_plan


def run(online):
    plan = reviewed_plan()
    dates = DAYS[-15:]
    if ([dates[0], dates[-1]] != [plan["from"], plan["through"]] or
            tuple(plan["funds"]) != FUNDS or ARCHIVE["SHORT"] not in dates):
        raise ValueError("Calendar does not match the review")
    documents = capture_review(online)
    sources = source_controls()
    results = {}
    for fund, (page, meta) in documents.items():
        if datetime.fromisoformat(meta["started"]) <= ARCHIVE["SOURCE"]["FINAL_CLOSE"]:
            raise ValueError("Source read predates close")
        sample = extract(fund, page, dates)
        tapes, cash = sources[fund]
        controls = [[{d: t[d] for d in dates} for t in pair] for pair in tapes]
        gross = {d: a for d, a in cash.items() if d in dates[1:]}
        report = compare(sample, controls, gross, dates)
        report["openingDayExDate"] = dates[0] in cash
        report["shortSessionChecks"] = not report["differences"].get(ARCHIVE["SHORT"])
        report["hash"] = meta["sha256"]
        results[fund] = report
    return {"source": "trading-commodity.com", "plan": SCOPE, "scope": "private-source-review",
            "from":dates[0], "through":dates[-1], "shortDay":ARCHIVE["SHORT"],
            "fundDays":len(dates)*len(FUNDS), "byFund":results, "settlements":0, "trained":False}


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["--collect"]):
        raise SystemExit("Expected [--collect]")
    print(json.dumps(run(bool(sys.argv[1:])), indent=2))
