"""Private source reconciliation for the ten already identified ProShares classes."""
import argparse
import hashlib
import importlib
import json
import os
import re
import sys
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile

sec = importlib.import_module("collect-sec-etf-flows")
PLAN = Path(__file__).with_name("pair-flow-plan.json")
ROOT = PLAN.resolve().parents[1] / ".consensus/private-research/pair-flows-v1"
PLAN_SHA = "560ef721e93edfbd7402cfddaa82e580b1dd61efa17f31bc057345bcd0bf9ac6"
INVENTORY_SHA = "f7d43364833105feedc5e1a0d371e75837ff5a932c58c448bd2016139f19b893"
ENDS = ("2025-11-30", "2026-02-28", "2026-05-31", "2026-08-31")


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def references(issuer, fund, listed):
    recent = issuer["filings"]["recent"]
    keys = ("accessionNumber", "reportDate", "form", "fileNumber", "primaryDocument")
    if len({len(recent[key]) for key in keys}) != 1:
        raise ValueError("Misaligned SEC inventory")
    relevant = {end: {} for end in ENDS}
    found = set()
    for acc, period, form, file_no, doc in zip(*(recent[k] for k in keys)):
        if acc not in listed:
            continue
        if (acc in found or form not in sec.FORM or file_no != fund.file_number
                or doc != "xslFormNPORT-P_X01/primary_doc.xml" or not period):
            raise ValueError("Unexpected filing identity in SEC inventory")
        found.add(acc)
        if period in relevant:
            relevant[period][acc] = listed[acc]
    if any(day >= ENDS[0] for acc, day in listed.items() if acc not in found):
        raise ValueError("Frozen SEC inventory cannot account for a recent accession")
    if not all(relevant.values()):
        raise ValueError("Missing reported fiscal quarter")
    return [sec.select_latest(issuer, fund, entries) for entries in relevant.values()]


def portfolio(xml, fund):
    # Derive the LEI once, only from a known class. parse_flow verifies every field
    # again on this filing and requires the same portfolio in the other three.
    if b"<!DOCTYPE" in xml.upper() or b"<!ENTITY" in xml.upper():
        raise ValueError("Unexpected XML declaration")
    doc = sec.ET.fromstring(xml)
    info = sec.one(doc, "formData/genInfo")
    classes = sec.one(doc, "headerData").findall(f".//{sec.NS}seriesClassInfo")
    lei = sec.value(info, "seriesLei")
    if (doc.tag != sec.NS + "edgarSubmission" or sec.value(info, "seriesId") != fund.series
            or sec.value(info, "regCik") != f"{fund.cik:010}" or len(classes) != 1
            or sec.value(classes[0], "seriesId") != fund.series
            or sec.value(classes[0], "classId") != fund.share_class
            or not re.fullmatch(r"[0-9A-Z]{18}[0-9]{2}", lei)
            or int("".join(str(int(c, 36)) for c in lei)) % 97 != 1):
        raise ValueError("Fund class, series or portfolio LEI mismatch")
    return replace(fund, lei=lei)


def seal(path, raw):
    with NamedTemporaryFile(dir=path.parent) as saved:
        saved.write(raw)
        saved.flush()
        os.fsync(saved.fileno())
        os.link(saved.name, path)


def listing(folder, symbol, fund, reader):
    path = folder / (symbol + ".json")
    query = sec.urlencode({"action": "getcompany", "CIK": fund.series, "type": "NPORT-P",
                           "owner": "exclude", "count": "40"})
    url = "https://www.sec.gov/cgi-bin/browse-edgar?" + query
    if reader and not path.exists():
        raw = reader.get(url, 300000)
        sec.listed_series(raw, fund)
        seal(path, json.dumps({"url": url, "sha256": sha(raw), "original": raw.decode(),
                               "at": sec.utc(now())}).encode())
    data = json.loads(sec.protected(path, 500000))
    source = data["original"].encode()
    if data["url"] != url or sha(source) != data["sha256"] or sec.timestamp(data["at"]) > now():
        raise ValueError("Changed SEC series listing")
    return sec.listed_series(source, fund), sha(path.read_bytes())


def now():
    return datetime.now(timezone.utc)


def collect_series(folder, leg, issuer, reader):
    symbol = leg["ticker"]
    # Isolated child process. No change to the five public fund definitions.
    fund = sec.Fund(1174610, "811-21114", "", leg["series"], leg["shareClass"], "")
    entries, fingerprint = listing(folder, symbol, fund, reader)
    references_by_date = references(issuer, fund, entries)
    rows = []
    for acc, ref in references_by_date:
        path = folder / symbol / acc
        if not fund.lei:
            xml_url = sec.urls(fund, acc)[1]
            raw = (reader.get(xml_url, 8_000_000) if reader and not path.exists()
                   else sec.protected(path / "filing.xml", 8_000_000))
            fund = portfolio(raw, fund)
            sec.FUNDS[symbol] = fund
        if reader:
            def get(url, limit):
                return raw if url == xml_url else reader.get(url, limit)
            row = sec.collect_filing(folder, symbol, acc, get, now, ref)
        else:
            row = sec.verify_reference(sec.read_receipt(path, symbol), ref)
        rows.append(row)
    return {"listing": fingerprint, "filings": rows}


def run(capture):
    plan = PLAN.read_bytes()
    directory = sec.protected(ROOT / "issuer/issuer-reports.json", 9_000_000)
    if sha(plan) != PLAN_SHA or sha(directory) != INVENTORY_SHA:
        raise ValueError("Expected the frozen SEC submissions file and registered pairs")
    issuer = json.loads(json.loads(directory)["record"])
    folder = ROOT / "b6-v1"
    reader = sec.SecReader() if capture else None
    if reader:
        sec.private_dir(folder)
    if not folder.exists() or folder.is_symlink() or folder.stat().st_mode & 0o077 or folder.stat().st_uid != os.getuid():
        raise ValueError("Missing or unsafe private series directory")
    ledger = {}
    for pair in json.loads(plan)["pairs"]:
        for leg in (pair["long"], pair["inverse"]):
            symbol = leg["ticker"]
            try:
                ledger[symbol] = collect_series(folder, leg, issuer, reader)
            except Exception as error:
                print(f"Failed at {symbol} ({type(error).__name__})", file=sys.stderr)
                raise
    if len({v["filings"][0]["portfolioLei"] for v in ledger.values()}) != 10:
        raise ValueError("Repeated portfolio")
    raw = json.dumps(ledger, sort_keys=True, separators=(",", ":")).encode()
    seal_file = folder / "verification.sha256"
    if reader and not seal_file.exists():
        seal(seal_file, sha(raw).encode())
    if sec.protected(seal_file, 64) != sha(raw).encode():
        raise ValueError("Changed private evidence")
    print(raw.decode())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--capture", action="store_true")
    run(parser.parse_args().capture)
