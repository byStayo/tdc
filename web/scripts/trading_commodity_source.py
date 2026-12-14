"""Read the site's public ETF history tables for a bounded, private source review."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D
from email.utils import parsedate_to_datetime
import fcntl
from html import unescape
from hashlib import sha256
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from time import sleep
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / ".consensus/private-trading-commodity"
ORIGIN = "https://trading-commodity.com/"
AGENT = "TheDailyConsensus/1.0 (private research; +https://thedailyconsensus.com)"
FUNDS = ("SPY", "QQQ", "IWM", "DIA", "TLT")
LIMIT = 600000
SCOPE = "18d5294bbc7ca54e648e2963451dc468d3daa83c8412944229749ee3ca9339a8"


def reviewed_plan():
    raw = Path(__file__).with_name("trading-commodity-review.json").read_bytes()
    if sha256(raw).hexdigest() != SCOPE:
        raise ValueError("Source review plan changed")
    return json.loads(raw)


def private(path, create=False):
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    mode = path.lstat().st_mode
    if not path.is_dir() or path.is_symlink() or mode & 0o077:
        raise ValueError("Private receipt directory required")
    return path


def read_file(path):
    info = path.lstat()
    if path.is_symlink() or not path.is_file() or info.st_mode & 0o077 or not 0 < info.st_size <= LIMIT:
        raise ValueError("Invalid local source receipt")
    data = path.read_bytes()
    if len(data) != info.st_size:
        raise ValueError("Receipt changed while reading")
    return data


def seal(path, data):
    with NamedTemporaryFile(dir=path.parent, prefix=".capture-") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
        os.link(f.name, path)


def iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def source(name):
    if name in ("terms", "editorial-policy"):
        return ORIGIN + name + "/"
    if name not in FUNDS:
        raise ValueError("Unknown fund")
    return ORIGIN + "download/" + name.lower() + "/"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch(name):
    url = source(name)
    start = iso()
    request = Request(url, headers={"User-Agent": AGENT, "Accept": "text/html"})
    with build_opener(NoRedirect()).open(request, timeout=20) as response:
        if response.status != 200 or response.geturl() != url or response.headers.get_content_type() != "text/html":
            raise ValueError("Unexpected document")
        data = response.read(LIMIT + 1)
        if not 0 < len(data) <= LIMIT:
            raise ValueError("Unexpected document size")
        return data, {"url": url, "status": 200, "started": start, "received": iso(),
                      "date": response.headers["Date"], "modified": response.headers["Last-Modified"],
                      "sha256": sha256(data).hexdigest()}


def check(name, data, meta):
    if (set(meta) != {"url","status","started","received","date","modified","sha256"} or
            meta["url"] != source(name) or meta["status"] != 200 or meta["sha256"] != sha256(data).hexdigest()):
        raise ValueError("Receipt identity or original changed")
    a, b = (datetime.fromisoformat(meta[k]) for k in ("started", "received"))
    server = parsedate_to_datetime(meta["date"])
    changed = parsedate_to_datetime(meta["modified"])
    if (not a <= b <= datetime.now(timezone.utc) or b-a > timedelta(seconds=45)
            or abs((b-server).total_seconds()) > 300 or changed > server):
        raise ValueError("Invalid source clocks")
    return data.decode("utf8")


def capture(name, folder, online):
    body_path, meta_path = folder / (name + ".html"), folder / (name + ".json")
    if online and not os.path.lexists(body_path) and not os.path.lexists(meta_path):
        # One attempt for this document in the fixed evaluation. A failed
        # request never becomes an automatic retry or an alternate URL.
        seal(folder / (name + ".attempt"), iso().encode())
        data, meta = fetch(name)
        check(name, data, meta)
        seal(body_path, data)
        seal(meta_path, json.dumps(meta, sort_keys=True).encode())
        sleep(1)
    meta = json.loads(read_file(meta_path))
    data = read_file(body_path)
    return check(name, data, meta), meta


TERMS = {"terms": "f49d92080e263d3145340790e3d9230bc2df60c866eb231faab47bddfb49d01a",
         "editorial-policy": "6dd932981bba62e78792d415ec860b850113cc3faf4e7b65463e8cb4f3e2f09c"}


def reviewed_policy(page, name):
    sections = re.findall(r"<main>(.*?)</main>", page, flags=re.S)
    if len(sections) != 1:
        raise ValueError("Missing site policy")
    visible = unescape(" ".join(re.sub("<[^>]*>", " ", sections[0]).split()))
    if sha256(visible.encode()).hexdigest() != TERMS[name]:
        raise ValueError("Review the revised site policy")


def reserve(folder, at):
    # This collector reserves a whole group before the first request. A
    # failed attempt does not earn another request against today's ceiling.
    ny = ZoneInfo("America/New_York")
    later = folder.parent
    for item in later.glob("????-??-??/*.attempt"):
        original = datetime.fromisoformat(read_file(private(item.parent) / item.name).decode())
        if original.astimezone(ny).date() >= at.astimezone(ny).date() or at-original < timedelta(minutes=11):
            raise ValueError("Daily site check already attempted or too recent")


def capture_review(online=False, through=None):
    plan = reviewed_plan()
    through = through or plan["through"]
    if (not re.fullmatch(r"\d{4}-\d{2}-\d{2}", through) or through < plan["through"] or
            datetime.strptime(through, "%Y-%m-%d").date() >= datetime.now(ZoneInfo("America/New_York")).date()):
        raise ValueError("Only a prior completed date may be read")
    folder = private(private(STORE, online) / through, online)
    fd = os.open(STORE, os.O_RDONLY)
    try:
        fcntl.flock(fd, (fcntl.LOCK_EX if online else fcntl.LOCK_SH) | fcntl.LOCK_NB)
        # Never refresh a partial or damaged receipt. A new attempt always
        # requires another exchange date with an empty evidence directory.
        if any(folder.iterdir()):
            online = False
        if online:
            reserve(folder, datetime.now(timezone.utc))
        for name in TERMS:
            page, _ = capture(name, folder, online)
            reviewed_policy(page, name)
        return {s: capture(s, folder, online) for s in FUNDS}
    finally:
        os.close(fd)


class History(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables, self.headings, self.buttons = [], [], []
        self.table = self.row = self.parts = self.heading = None

    def handle_starttag(self, tag, attrs):
        info = dict(attrs)
        if tag == "button" and info.get("data-dl") == "daily":
            self.buttons.append((info.get("data-id"), info.get("data-adj")))
        if tag == "h1":
            self.heading = []
        if tag == "table":
            if self.table is not None:
                raise ValueError("Nested source tables")
            self.table = []
        elif tag == "tr" and self.table is not None:
            if self.row is not None:
                raise ValueError("Unclosed source row")
            self.row = []
        elif tag in ("th", "td") and self.row is not None:
            if self.parts is not None:
                raise ValueError("Unclosed source cell")
            self.parts = []

    def handle_data(self, data):
        if self.heading is not None:
            self.heading.append(data)
        if self.parts is not None:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == "h1" and self.heading is not None:
            self.headings.append(" ".join("".join(self.heading).split()))
            self.heading = None
        if tag in ("th", "td") and self.parts is not None:
            self.row.append("".join(self.parts).strip())
            self.parts = None
        elif tag == "tr" and self.row is not None:
            self.table.append(self.row)
            self.row = None
        elif tag == "table" and self.table is not None:
            self.tables.append(self.table)
            self.table = None


NAMES = {"SPY": "SPDR S&P 500 ETF Trust", "QQQ": "Invesco QQQ Trust (Nasdaq-100)",
         "IWM": "iShares Russell 2000 ETF", "DIA": "SPDR Dow Jones Industrial Average ETF",
         "TLT": "iShares 20+ Year Treasury Bond ETF"}
FIELDS = ["Date", "Close", "Open", "High", "Low", "Volume", "Change"]


def extract(fund, page, expected):
    parser = History()
    parser.feed(page)
    parser.close()
    tables = [t[1:] for t in parser.tables if t and t[0] == FIELDS]
    if (fund not in FUNDS or parser.buttons != [(fund, "0")] or
            parser.headings != [NAMES[fund] + " " + fund + " historical data"] or
            "Split-adjusted; dividends not added back." not in page or
            len(tables) != 1 or parser.table is not None or parser.row is not None or parser.parts is not None):
        raise ValueError("Unexpected ETF, adjustment or history layout for " + fund)
    rows = list(reversed(tables[0]))
    if (len(expected) != 15 or sorted(set(expected)) != expected or len(rows) != 15 or
            any(len(r) != len(FIELDS) or r[0] != expected[i] for i, r in enumerate(rows))):
        raise ValueError("Session history did not match the 15 expected exchange dates for " + fund)
    result = {}
    for day, close, opening, high, low, volume, change in rows:
        if (any(not re.fullmatch(r"(?:0|[1-9]\d{0,5})\.\d{2}", x) for x in (close, opening, high, low)) or
                not re.fullmatch(r"[1-9]\d{0,2}(?:,\d{3}){0,3}", volume) or
                not re.fullmatch(r"[+-]\d{1,3}\.\d{2}%", change)):
            raise ValueError("Invalid daily bar format for " + fund)
        o, c = D(opening), D(close)
        if not 0 < D(low) <= min(o,c) <= max(o,c) <= D(high):
            raise ValueError("Inconsistent high and low for " + fund)
        result[day] = (o, c)
    return result


def private_pipe(dates, online):
    if (not isinstance(dates, list) or len(dates) != 15 or sorted(set(dates)) != dates
            or any(datetime.strptime(day, "%Y-%m-%d").date().isoformat() != day for day in dates)):
        raise ValueError("Invalid source calendar")
    rows = []
    for fund,(page,meta) in capture_review(online, dates[-1]).items():
        history = extract(fund, page, dates)
        rows.append({"symbol":fund, "source":meta["url"], "sha256":meta["sha256"],
                     "modified":parsedate_to_datetime(meta["modified"]).isoformat(),
                     "started":meta["started"], "retrieved":meta["received"],
                     "bars":[{"session":day,"open":str(o),"close":str(c)} for day,(o,c) in history.items()]})
    return rows


if __name__ == "__main__":
    import sys
    if sys.stdout.isatty() or sys.argv[1:] not in (["--private-pipe"], ["--private-pipe","--collect"]):
        raise SystemExit("Use npm run consensus:compare-trading-commodity")
    try:
        print(json.dumps(private_pipe(json.loads(sys.stdin.read(768)), len(sys.argv) == 3)))
    except Exception as error:
        print(type(error).__name__, file=sys.stderr)
        sys.exit(1)
