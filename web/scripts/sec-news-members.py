"""Verify a sample of disclosed equity positions before joining daily Form 8-K counts."""
import argparse
import base64
import hashlib
import importlib
import json
import os
import re
import sys
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from decimal import Decimal, ROUND_HALF_UP
from html.parser import HTMLParser
from pathlib import Path
from tempfile import NamedTemporaryFile

sec = importlib.import_module("collect-sec-etf-flows")
HOME = Path(__file__).resolve().parents[1] / ".consensus"
BASE = HOME / "private-issuer-updates/v1"
DIRECTORY = "https://www.sec.gov/files/company_tickers_exchange.json"
FUNDS = ("SPY", "QQQ", "IWM", "DIA")
NS = "{http://www.sec.gov/edgar/schedule13g}"
METHOD = "disclosed-equity-8k-v1"
DAY = timedelta(days=1)


def check(ok, message):
    if not ok:
        raise ValueError(message)


def now():
    return datetime.now(timezone.utc)


def encode(data):
    return json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def seal(path, data):
    # Exclusive commit even on a retry. An older delivery is never overwritten.
    with NamedTemporaryFile(dir=path.parent) as f:
        f.write(encode(data))
        f.flush()
        os.fsync(f.fileno())
        os.link(f.name, path)


def private(folder, create):
    if create:
        sec.private_dir(folder)
    info = folder.lstat()
    check(not folder.is_symlink() and folder.is_dir() and not info.st_mode & 0o077
          and info.st_uid == os.getuid(), "Untrusted private source area")


def name_key(name):
    text = re.sub(r"\s*/[A-Z]{2}/?$", "", name.upper().strip()).replace("&", " AND ")
    return "".join(t for t in re.split("[^A-Z0-9]+", text) if t not in
                   ("THE", "INC", "CO", "COMPANY", "CORP", "CORPORATION", "LTD", "LIMITED", "PLC", "LLC"))


def candidates(body):
    contents = json.loads(body)
    check(contents["fields"] == ["cik", "name", "ticker", "exchange"] and
          1000 < len(contents["data"]) < 50000, "Unexpected company table")
    names = defaultdict(set)
    for cik, company, ticker, venue in contents["data"]:
        if venue in ("NYSE", "Nasdaq", "NYSE American") and type(cik) is int and 0 < cik < 10**10:
            key = name_key(company)
            if key:
                names[key].add(cik)
    return {k: next(iter(v)) for k, v in names.items() if len(v) == 1}


def class_id(code, isin):
    if not re.fullmatch(r"[0-9A-Z]{8}[0-9]", code) or not re.fullmatch("US" + code + "[0-9]", isin):
        return False
    digits = "".join(str(int(c, 36)) for c in isin)
    return sum(sum(divmod(int(n)*(1+i%2), 10)) for i, n in enumerate(reversed(digits))) % 10 == 0


def positions(symbol, receipt):
    raw = sec.protected(sec.ROOT / symbol / receipt["accession"] / "filing.xml", 8_000_000)
    check(sha(raw) == receipt["xmlSha256"], "Different N-PORT source")
    assets = []
    for row in sec.ET.fromstring(raw).iter(sec.NS + "invstOrSec"):
        if not all(row.findtext(sec.NS + k) == v for k, v in (
                ("assetCat", "EC"), ("invCountry", "US"), ("curCd", "USD"), ("payoffProfile", "Long"))):
            continue
        pct = Decimal(sec.value(row, "pctVal"))
        if pct <= 0:
            continue
        check(pct.is_finite() and pct <= 100, "Invalid weight")
        code = sec.value(row, "cusip")
        ids = row.findall(sec.NS + "identifiers/" + sec.NS + "isin")
        verified = len(ids) == 1 and class_id(code, ids[0].get("value", ""))
        assets.append((pct, code, name_key(sec.value(row, "name")), verified))
    top = sorted(assets, key=lambda item: (-item[0], item[1]))[:30]
    check(len(top) == 30 and len({r[1] for r in top}) == 30, "Incomplete or ambiguous fund sample")
    return top


def latest(body, cik, captured, roster_day):
    d = json.loads(body)
    check(str(d["cik"]).zfill(10) == f"{cik:010}", "Unexpected SEC issuer")
    recent = d["filings"]["recent"]
    columns = [recent[k] for k in ("form", "filingDate", "acceptanceDateTime", "accessionNumber", "primaryDocument")]
    check(0 < len(columns[0]) < 100000 and len({len(c) for c in columns}) == 1, "Invalid SEC submissions")
    choices = []
    for form, date, acceptance, acc, doc in zip(*columns):
        if form not in ("SCHEDULE 13G", "SCHEDULE 13G/A") or sec.iso_day(date) < roster_day - 365*DAY:
            continue
        accepted = sec.timestamp(acceptance)
        check(accepted <= captured and sec.iso_day(date) <= roster_day and sec.ACCESSION.fullmatch(acc)
              and accepted.astimezone(sec.NEW_YORK).date() <= sec.iso_day(date) <= accepted.astimezone(sec.NEW_YORK).date()+7*DAY,
              "Invalid Schedule 13G chronology")
        choices.append((accepted, acc, form, doc))
    choices.sort(reverse=True)
    if not choices or len(choices) > 1 and choices[0][0] == choices[1][0]:
        return None
    return choices[0] if re.fullmatch(r"(?:xslSCHEDULE_13G_X0[12]/)?primary_doc\.xml", choices[0][3]) else None


class Cover(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.inert = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "template", "noscript"):
            self.inert += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style", "template", "noscript"):
            self.inert -= 1

    def handle_data(self, text):
        if not self.inert:
            self.parts.append(text)


def on_cover(body, code):
    cover = Cover()
    cover.feed(body.decode())
    cover.close()
    text = " ".join(" ".join(cover.parts).split())
    match = re.findall(r"\(Name of Issuer\) Common Stock \(Title of Class of Securities\) ([A-Z0-9]{8}[0-9]) \(CUSIP Number\)", text, re.I)
    return not cover.inert and match == [code] and text.count("(Title of Class of Securities)") == 1 and "SCHEDULE 13G" in text


def identity(raw, form, cik):
    check(b"<!DOCTYPE" not in raw.upper() and b"<!ENTITY" not in raw.upper(), "Unexpected filing declaration")
    doc = sec.ET.fromstring(raw)
    check(doc.tag == NS + "edgarSubmission", "Unexpected Schedule 13G root")
    prefix = "formData/coverPageHeader/issuerInfo/"

    def find(path):
        return doc.findall("/".join(NS+x for x in path.split("/")))

    def single(path):
        nodes = find(path)
        return (nodes[0].text or "").strip() if len(nodes) == 1 else None

    check(single("headerData/submissionType") == form, "Schedule form differs from catalogue")
    # Some banks' newest entry describes their stake in a different company.
    # It provides no evidence for this class. Do not seek an earlier filing.
    if single(prefix+"issuerCik") != f"{cik:010}":
        return None, False
    direct, group = find(prefix+"issuerCusip"), find(prefix+"issuerCusips")
    slots = find(prefix+"issuerCusips/issuerCusipNumber")
    if direct and not group:
        return single(prefix+"issuerCusip"), False
    if direct or len(group) != 1 or not 1 <= len(slots) <= 20 or any(n.attrib or len(n) for n in slots):
        return None, False
    values = [(n.text or "").strip() for n in slots]
    return (values[0], len(slots) > 1) if not any(values[1:]) else (None, False)


class Originals:
    def __init__(self, root, reader, ceiling):
        self.root, self.reader, self.ceiling = root, reader, ceiling
        self.receipts = {}
        self.data = {}
        private(root, reader)

    def load(self, url, maximum):
        if url in self.data:
            return self.data[url]
        file = self.root / (sha(url.encode())+".json")
        if self.reader and not file.exists():
            if url == DIRECTORY:
                day = now().astimezone(sec.NEW_YORK).date().isoformat()
                prior = HOME / "private-sentisense/issuer-universe-v1" / (day+"-sec.json")
            if url == DIRECTORY and prior.exists():
                original = json.loads(sec.protected(prior, maximum*2))
                body, at = original["text"].encode(), original["retrievedAt"]
                check(original["route"] == url and original["sha256"] == sha(body), "SEC directory changed")
            else:
                body, at = self.reader.get(url, maximum), now().isoformat(timespec="milliseconds").replace("+00:00", "Z")
            seal(file, dict(url=url, receivedAt=at, sha256=sha(body), original=base64.b64encode(body).decode()))
        saved = json.loads(sec.protected(file, maximum*2))
        body = base64.b64decode(saved.pop("original"), validate=True)
        stamp = sec.timestamp(saved["receivedAt"])
        check(saved["url"] == url and 0 < len(body) <= maximum and saved["sha256"] == sha(body) and
              stamp <= (self.ceiling or now()), "Unverified SEC original or receipt clock")
        self.receipts[url] = saved
        self.data[url] = (body, stamp)
        return body, stamp


def identify(cik, choices, source, date):
    body, at = source.load(f"https://data.sec.gov/submissions/CIK{cik:010}.json", 24_000_000)
    check(at.astimezone(sec.NEW_YORK).date() == date, "Mixed SEC lookup dates")
    selected = latest(body, cik, at, date)
    if not selected:
        return None
    accepted, acc, form, primary = selected
    base = f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace('-', '')}/"
    xml, stamp = source.load(base+"primary_doc.xml", 500_000)
    check(accepted <= stamp, "Premature Schedule 13G")
    code, confirm = identity(xml, form, cik)
    if code not in choices:
        return None
    if confirm:
        if primary != "xslSCHEDULE_13G_X02/primary_doc.xml":
            return None
        html, shown = source.load(base+primary, 500_000)
        if shown < accepted or not on_cover(html, code):
            return None
    return code


def roster(reader, cutoff):
    local = cutoff.astimezone(sec.NEW_YORK).date()
    for folder in (BASE.parent, BASE):
        private(folder, reader)
    reports = {}
    for symbol in FUNDS:
        item = sec.last_cached(sec.ROOT, symbol, as_of=cutoff.isoformat())
        if item and timedelta(0) < local - sec.iso_day(item["periodEnd"]) <= 155*DAY:
            reports[symbol] = item
    check(reports, "No current disclosed holdings")
    tag = sha(encode([METHOD, {s: r["xmlSha256"] for s, r in reports.items()}]))
    seal_file = BASE / (tag+".json")
    saved = json.loads(sec.protected(seal_file, 200_000)) if seal_file.exists() else None
    check(saved or reader, "Collect the new quarter's issuer identities first")
    if saved:
        check(sec.timestamp(saved["verifiedAt"]) <= cutoff, "Cohort did not yet exist")
        date = sec.iso_day(saved["lookupDate"])
        reader = None
    else:
        date = local
    source = Originals(BASE/date.isoformat(), reader, None if reader else cutoff)
    directory, directory_time = source.load(DIRECTORY, 2_000_000)
    check(directory_time.astimezone(sec.NEW_YORK).date() == date, "Wrong SEC crosswalk date")
    names = candidates(directory)
    shares = defaultdict(set)
    samples = {}
    for symbol, item in reports.items():
        sample = []
        for pct, code, key, valid in positions(symbol, item):
            issuer = names.get(key)
            if issuer and valid:
                shares[issuer].add(code)
                sample.append((pct, code, issuer))
        samples[symbol] = sample
    codes = {}
    for i, cik in enumerate(sorted(shares)):
        try:
            codes[cik] = identify(cik, shares[cik], source, date)
        except Exception as ex:
            print(f"Identity {i+1} of {len(shares)} failed ({type(ex).__name__})", file=sys.stderr)
            raise
    answers = []
    for symbol, sample in samples.items():
        matched = [(pct, cik) for pct, code, cik in sample if code == codes[cik]]
        ciks = sorted({cik for _, cik in matched})
        weight = sum((p for p, _ in matched), Decimal(0)).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
        row = reports[symbol]
        answers.append(dict(fund=symbol, date=row["periodEnd"], accession=row["accession"], filing=row["originalUrl"],
                            receipt=sha(encode(row)), companies=ciks, weightBps=int(weight*100)))
    verified = saved["verifiedAt"] if saved else now().isoformat(timespec="milliseconds").replace("+00:00", "Z")
    check(max(sec.timestamp(v["receivedAt"]) for v in source.receipts.values()) <= sec.timestamp(verified)
          and max(sec.timestamp(v["verifiedAt"]) for v in reports.values()) <= sec.timestamp(verified) <= now(),
          "Inconsistent cohort verification time")
    result = dict(version=METHOD, bundle=tag, lookupDate=date.isoformat(), verifiedAt=verified, funds=answers,
                  sources=len(source.receipts), proof=sha(encode(source.receipts)))
    if saved is not None:
        check(saved == result, "Changed holdings or identity evidence")
    else:
        seal(seal_file, result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--capture", action="store_true")
    parser.add_argument("--as-of")
    parser.add_argument("--pipe", action="store_true")
    args = parser.parse_args()
    check(not (args.capture and args.as_of), "No retrospective collection")
    at = sec.timestamp(args.as_of) if args.as_of else now()
    check(at <= now(), "Future disclosure query")
    data = roster(sec.SecReader() if args.capture else None, at)
    if args.pipe:
        check(not sys.stdout.isatty(), "Use aggregate output in the terminal")
        print(encode(data).decode())
    else:
        print(json.dumps(dict(verifiedAt=data["verifiedAt"], proof=data["proof"], originals=data["sources"],
                              funds=[(r["fund"], r["date"], len(r["companies"]), r["weightBps"]) for r in data["funds"]])))
