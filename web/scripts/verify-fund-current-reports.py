"""Reconcile the two original SEC index formats independently of the Node publisher."""
import argparse
import base64
import gzip
import hashlib
import importlib
import json
import re
from datetime import date

members = importlib.import_module("sec-news-members")
root = members.BASE
read = members.sec.protected


def unpack(file, maximum):
    raw = gzip.decompress(base64.b64decode(file["original"], validate=True))
    if not 0 < len(raw) <= maximum or hashlib.sha256(raw).hexdigest() != file["sha256"]:
        raise ValueError("Unverified private index")
    return raw


def reconcile(day):
    pair = json.loads(read(root / "indexes" / (day + ".json"), 4_000_000))
    target = day.replace("-", "")
    flat = unpack(pair["master"], 4_000_000).decode("latin1")
    table = json.loads(unpack(pair["index"], 12_000_000))
    keys = {(r["cik"], r["fileName"]) for r in table if r["dateFiled"] == target and r["formType"] == "8-K"}
    pattern = r"^([0-9]+)\|.+\|8-K\|" + target + r"\|(edgar/data/\d+/\d{10}-\d\d-\d{6}\.txt)\r?$"
    rows = set(re.findall(pattern, flat, re.MULTILINE))
    if not rows or keys != rows or pair["day"] != day:
        raise ValueError("SEC original 8-K disagreement for " + day)
    return len(rows), {int(c) for c, _ in keys}


def audit(session):
    receipt = json.loads(read(root / "issues" / (session + ".json"), 4096))
    days = receipt["days"]
    if receipt["date"] != session or len(days) != 10 or sorted(set(days)) != days or days[-1] >= session:
        raise ValueError("Unexpected filing dates")
    roster = members.roster(None, members.sec.timestamp(receipt["verifiedAt"]))
    data = [reconcile(day) for day in days]
    groups = [set().union(*(names for _, names in rows)) for rows in (data[:5], data[5:])]
    return dict(through=days[-1], pairs=len(data), filings=sum(n for n, _ in data),
                funds={r["fund"]: [len(g.intersection(r["companies"])) for g in groups]
                       for r in roster["funds"] if len(r["companies"]) >= 20})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("session", type=date.fromisoformat)
    print(json.dumps(audit(parser.parse_args().session.isoformat())))
