"""Replay six public 424B2 filings against two verified TLT closing references.
No trading decision, historical outcome, adjusted price or evidence grant is produced.
"""
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
import html
import json
from pathlib import Path
import re
import sys
from zoneinfo import ZoneInfo

MANIFEST = Path(__file__).with_name("sec-tlt-contracts.json")
SOURCES = ".consensus/private-sec-tlt-contract-closes/dec14"
NY = ZoneInfo("America/New_York")


def extract_text(raw):
    clean = re.sub(rb'<script\b[^>]*>.*?</script\s*>', b' ', raw, flags=re.I | re.S)
    x = html.unescape(re.sub(r'<[^>]*>', ' ', clean.decode('utf-8', 'strict')))
    return ' '.join(x.replace('®', '').replace('™', '').split())


def require(test, message):
    if not test:
        raise ValueError(message)


def unique(pattern, txt):
    matches = re.findall(pattern, txt, flags=re.I)
    require(len(matches) == 1, "Ambiguous field in final terms")
    return matches[0]


def cents(pattern, body):
    value = unique(pattern + r'\$(\d{1,4}\.\d{2})(?!\d)', body)
    whole, fraction = value.split('.')
    price = 100 * int(whole) + int(fraction)
    require(price > 0, "Zero contractual level")
    return price


def strike(doc, body, preliminary=None):
    """Read the issuer's closing field. Never infer it from the filing or issue date."""
    company = doc['cik']
    date = datetime.fromisoformat(doc['valueDate']).strftime('%B %d, %Y').replace(' 0', ' ')
    require('iShares 20+ Year Treasury Bond ETF' in body and doc['cusip'] in body, 'Wrong series')
    require('not complete' not in body[:500].lower() and doc['role'] == 'strike', 'Unpriced contract')
    if company == 19617:
        require('TLT UQ Equity' in body and 'Strike date: ' + date + ' Trade date:' in body, 'Wrong strike date')
        result = cents(r'Initial underlier level \(the closing level of the underlier on the strike date\): ', body)
        repeated = cents(r'closing level of the underlier on ' + date + r' was ', body)
        require(result == repeated, 'Strike differs from historical reference')
        return result
    if company == 312070:
        require('Initial Valuation Date: ' + date + ' Issue Date:' in body and
                'Initial Value: With respect to each Reference Asset, the Closing Value on the Initial Valuation Date' in body and
                'Closing Value of the TLT Fund mean the closing price of one share of the TLT Fund' in body,
                'Missing single-share closing convention')
        return cents(r'Reference Asset Bloomberg Ticker Initial Value Coupon Barrier Value Barrier Value .{0,240}?TLT Fund TLT UQ <Equity> ', body)
    if company == 1682472:
        require(preliminary and doc['cusip'] in preliminary and 'Pricing Date*: ' + date in preliminary and
                'With respect to the TLT, its Closing Market Price on the pricing date.' in preliminary and
                'Pricing Date: ' + date + ' Issue Date:' in body and
                'iShares 20+ Year Treasury Bond ETF' in preliminary, 'Missing paired contract')
        return cents(r'Starting Value: NDX: [\d,.]+ RTY: [\d,.]+ SPX: [\d,.]+ TLT: ', body)
    if company == 72971:
        require('Pricing Date: ' + date + '.' in body and
                '(1) With respect to each Underlier, its closing value on the pricing date.' in body, 'Missing strike definition')
        return cents(r'Ticker Symbol Starting Value \(1\) Coupon Threshold Value \(2\) Downside Threshold Value \(3\) .{1,210}?iShares 20\+ Year Treasury Bond ETF TLT ', body)
    raise ValueError('Unexpected filer')


def original(root, key, url, accepted, as_of):
    def read(name, limit):
        path = root / name
        require(not path.is_symlink() and path.is_file() and not path.stat().st_mode & 0o077 and
                0 < path.stat().st_size <= limit, 'Missing or unprotected bank filing')
        return path.read_bytes()
    raw = read(key, 3_000_000)
    receipt = json.loads(read(key + '.info', 1024))
    require(receipt['source'] == url and receipt['sha256'] == sha256(raw).hexdigest() and
            accepted <= datetime.fromisoformat(receipt['capturedAt']) <= as_of, 'Unverified SEC original')
    return raw


def terms(root, d, as_of):
    a, name = d['accession'], d['document']
    require(re.fullmatch(r'\d{10}-\d\d-\d{6}', a) and re.fullmatch(r'[\w-]+\.htm', name), 'Invalid accession')
    base = f"https://www.sec.gov/Archives/edgar/data/{d['cik']}/{a.replace('-', '')}/"
    accepted = datetime.fromisoformat(d['accepted']).replace(tzinfo=NY)
    raw = original(root, a, base + name, accepted, as_of)
    index = original(root, a + '-index', base + a + '-index.html', accepted, as_of)
    listing = extract_text(index)
    linked = base + name
    if d['cik'] == 1682472:
        # Bank of America's filing index links the guarantor's copy of the same accession.
        linked = linked.replace('/1682472/', '/70858/')
        parent = original(root, a + '-parent', linked, accepted, as_of)
        require('0001682472' in listing and '0000070858' in listing and
                extract_text(raw) == extract_text(parent), 'Different issuer and guarantor terms')
    # A bulk submissions row can identify the fee exhibit as the primary file.
    # Require the exact first 424B2 document in the filing's own EDGAR index.
    require(('EDGAR Filing Documents for ' + a) in listing and
            ('Accepted ' + d['accepted'] + ' Documents ') in listing and
            re.search(r'Document Type Size 1 [^<>]{0,78}? ' + re.escape(name) + r' 424B2 \d+ 2 ', listing) and
            ('href="' + linked.removeprefix('https://www.sec.gov') + '"').encode() in index and
            raw.startswith(('<DOCUMENT>\n<TYPE>424B2\n<SEQUENCE>1\n<FILENAME>' + name + '\n').encode()),
            'SEC filing index mismatch')
    body = extract_text(raw)
    require(sha256(body.encode()).hexdigest() == d['textSha256'], 'Terms differ from the reviewed filing')
    return body, accepted


def comparison(records, prices):
    grouped = {}
    for doc, value in records:
        day = doc["valueDate"]
        pair = grouped.setdefault(day, [value, set()])
        require(pair[0] == value and doc['cusip'] not in pair[1], 'Conflicting or repeated security')
        pair[1].add(doc['cusip'])
    rows = []
    for day, (value, securities) in sorted(grouped.items()):
        price = prices[day]
        close = Decimal(value) / 100
        execution, regular = Decimal(str(price['execution'])), Decimal(str(price['regular']))
        require(all(x.is_finite() and x > 0 for x in (execution, regular, close)), 'Invalid closing input')
        rows.append({'session': day, 'contracts': len(securities), 'executionAgrees': close == execution,
                     'regularWithin15bp': abs(close - regular) * 10000 <= regular * 15})
    return rows


def check(root, data):
    as_of = datetime.fromisoformat(data['asOf'].replace('Z', '+00:00'))
    definitions, records = {}, []
    docs = json.loads(MANIFEST.read_bytes())
    for d in docs:
        body, stamp = terms(root, d, as_of)
        boundary = datetime.fromisoformat(d['valueDate'] + 'T16:00:00').replace(tzinfo=NY)
        if d['role'] == 'definition':
            require(stamp < boundary and 'not complete' in body[:500].lower(), 'Expected preliminary terms')
            definitions[d['cusip']] = body
            continue
        require(boundary < stamp, 'Pricing filing predates the observation')
        records.append((d, strike(d, body, definitions.get(d['cusip']))))
    require(len(records) == 5 and len(definitions) == 1, 'Incomplete reference set')
    return comparison(records, data['controls'])


if __name__ == '__main__':
    try:
        print(json.dumps(check(Path.cwd() / SOURCES, json.load(sys.stdin))))
    except (ValueError, KeyError, OSError, TypeError, ArithmeticError):
        sys.exit('The private SEC contract comparison could not be verified.')
