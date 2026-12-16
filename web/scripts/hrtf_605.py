"""Verify the two wholesalers’ public regulatory reports off the publication path."""
from __future__ import annotations

import csv
import datetime as dt
from email.utils import parsedate_to_datetime
import hashlib
import io
import json
from pathlib import Path
import os
import re
import stat
import tempfile
import urllib.request
from zipfile import ZipFile

BASE = "https://public.s3.com/rule605/hrtf/"
JNST_BASE = "https://www.janestreet.com/static/execution-quality-reports/"
ROOT = Path(__file__).resolve().parents[1] / ".consensus/private-rule605/hrtf-v1"
FUNDS = ("SPY", "QQQ", "IWM", "DIA", "TLT")
LIMITS = {"zip": (64 * 1024 * 1024, "application/zip"), "csv": (256 * 1024, "text/csv")}
UTC = dt.timezone.utc

def stamp(value=None):
    return (value or dt.datetime.now(UTC)).astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")

def require(ok, message):
    if not ok:
        raise ValueError(message)

def month(value):
    require(isinstance(value, str) and re.fullmatch(r"20\d\d(?:0[1-9]|1[012])", value) and value >= "202608",
            "Only a reviewed Rule 605 month can be used")
    return dt.date(int(value[:4]), int(value[4:]), 1)

def source(code, kind, reporter='HRTF'):
    month(code)
    require(kind in LIMITS, "Unrecognized Rule 605 document")
    require(reporter in ("HRTF", "JNST"), "Unreviewed Rule 605 participant")
    return (BASE if reporter == "HRTF" else JNST_BASE) + reporter + code + "." + kind

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("Unexpected Rule 605 file redirection")

def get(url):
    return urllib.request.build_opener(NoRedirect).open(urllib.request.Request(
        url, headers={"User-Agent": "TheDailyConsensus/1.0 (+https://thedailyconsensus.com)", "Accept-Encoding": "identity"}
    ),timeout=35)

def flush(stream):
    stream.flush()
    os.fsync(stream.fileno())

def sync_directory(folder):
    fd=os.open(folder,os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def require_private(path, limit):
    info=path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_mode & 0o077 == 0 and 0 < info.st_size <= limit,
            "Rule 605 file must be bounded and owner-only")

def get_file(folder, code, kind, reporter="HRTF"):
    url=source(code,kind,reporter)
    limit, content_type=LIMITS[kind]
    if reporter=="JNST" and kind=="csv":
        content_type="application/octet-stream"
    sha=hashlib.sha256()
    with get(url) as res:
        length=int(res.headers.get('Content-Length','0'))
        require(res.status==200 and res.url==url and res.headers.get_content_type()==content_type and
                not res.headers.get('Content-Encoding') and 0<length<=limit, "Unexpected wholesale reporting response")
        served=parsedate_to_datetime(res.headers['Date'])
        modified=parsedate_to_datetime(res.headers['Last-Modified'])
        require(modified<=served and 0<=(dt.datetime.now(UTC)-served).total_seconds()+10<=600,
                "Unexpected Rule 605 delivery clock")
        with (folder/("report."+kind)).open('xb') as out:
            while True:
                block=res.read(262144)
                if not block:
                    break
                require(out.tell()+len(block)<=length, "Overlong Rule 605 report")
                out.write(block)
                sha.update(block)
            require(out.tell()==length, "Truncated Rule 605 report")
            flush(out)
        return dict(url=url, size=length, sha256=sha.hexdigest(), servedAt=stamp(served),
                    lastModified=stamp(modified), retrievedAt=stamp())

def fetch_month(code, root=ROOT, reporter="HRTF"):
    month(code)
    dest=root/code
    if dest.exists():
        return
    root.mkdir(mode=0o700,parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        folder=Path(tmp)/"receipt"
        folder.mkdir(mode=0o700)
        manifest={kind:get_file(folder,code,kind,reporter) for kind in ("csv","zip")}
        with (folder/"delivery.json").open('x',encoding="utf-8") as stream:
            json.dump(manifest,stream,sort_keys=True)
            flush(stream)
        sync_directory(folder)
        folder.rename(dest)
        sync_directory(root)

DETAIL_HASH = "7cf2b458ae8c3172cdfe5ca5d7512b95b167a59de986a9ca648384c81bfcb4ce"
SUMMARY_HASH = "272ebd5921a3c675a8ab315d23157aa7998471ef3d89044cd6540a02d5bf4024"
BUCKETS = {"0","250","1000","5000","10000","20000","50000","200000"}
PATTERN = re.compile(r"(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?")
TICKERS = tuple((s+"|").encode("ascii") for s in FUNDS)

def clock(text):
    t=dt.datetime.fromisoformat(text.replace("Z","+00:00"))
    require(stamp(t)==text,"Invalid Rule 605 receipt time")
    return t

def end_of_month(code):
    return (month(code)+dt.timedelta(days=32)).replace(day=1)-dt.timedelta(days=1)

def previous(code):
    return (month(code)-dt.timedelta(days=1)).strftime("%Y%m")

def check_manifest(folder,code,cutoff,reporter="HRTF"):
    from zoneinfo import ZoneInfo
    location=folder/"delivery.json"
    require_private(location,8192)
    manifest=json.loads(location.read_bytes())
    require(set(manifest)==set(LIMITS),"Missing Rule 605 source")
    for ext,(limit,_) in LIMITS.items():
        doc=manifest[ext]
        file=folder/("report."+ext)
        require_private(file,limit)
        require(set(doc)=={"url","size","servedAt","retrievedAt","lastModified","sha256"} and
                doc["url"]==source(code,ext,reporter) and file.stat().st_size==doc["size"],"Rule 605 document changed")
        received=clock(doc["retrievedAt"])
        modified=clock(doc["lastModified"])
        served=clock(doc["servedAt"])
        require(modified.astimezone(ZoneInfo("America/New_York")).date()>end_of_month(code) and modified<=served
                and -10<=(received-served).total_seconds()<=720 and received<=clock(cutoff),
                "Rule 605 release or receipt was outside the reviewed window")
        sha=hashlib.sha256()
        with file.open("rb") as stream:
            for part in iter(lambda:stream.read(262144),b""):
                sha.update(part)
        require(sha.hexdigest()==doc["sha256"],"Rule 605 source hash changed")
    return manifest

def check_summary(file,code,reporter="HRTF"):
    raw=file.read_bytes()
    require(hashlib.sha256(raw.splitlines()[0]).hexdigest()==SUMMARY_HASH,"Unrecognized summary header")
    rows=list(csv.reader(raw.decode("ascii").splitlines()))[1:]
    required={(sp,size,kind) for sp in ("Y","N") for size in BUCKETS|{"199999"} for kind in ("M","ML")}
    require(len(rows)==len(required) and all(len(r)==18 and r[:3]==["T",reporter,code] for r in rows)
            and {tuple(r[3:6]) for r in rows}==required,"Invalid Rule 605 summary period or categories")

def micro(text):
    require(PATTERN.fullmatch(text),"Invalid Rule 605 share quantity")
    whole,_,decimals=text.partition(".")
    return int(whole)*1_000_000+int(decimals.ljust(6,"0"))

def market_orders(lines,code,*,reporter="HRTF",order_counts=None):
    """Rule 605 Plan Exhibit A. Count plain market orders only. Each
    execution must also reconcile by execution time and relation to quote."""
    per_fund={symbol:[0,0] for symbol in FUNDS}
    keys=set()
    require(reporter in ("HRTF","JNST"),"Unknown Rule 605 participant")
    prefix=("T|"+reporter+"|"+code+"|").encode()
    for raw in lines:
        require(0<len(raw)<=32_768 and raw.startswith(prefix) and raw.count(b"|")==54,
                "Wrong participant, period or layout")
        # All symbols still pass the participant, month and layout checks.
        # Avoid allocating eight objects per row for unrelated instruments.
        if not raw.startswith(TICKERS,len(prefix)) or raw.split(b"|",7)[6]!=b"MXXNN":
            continue
        r=raw.rstrip(b"\r\n").decode("ascii").split("|")
        symbol,lot,size=r[3:6]
        key=(symbol,lot,size)
        require(key not in keys and lot in {"FRACT","ODD","ROUND"} and size in BUCKETS and
                re.fullmatch(r"[1-9][0-9]{0,12}",r[7]),"Duplicate or invalid market-order bucket")
        keys.add(key)
        received,cancelled,here,away=map(micro,r[9:13])
        executed=here+away
        # An unfilled remainder is not an execution. Never add cancelled or
        # outstanding shares to either the numerator or denominator.
        require(received>0 and executed+cancelled<=received and
                sum(map(micro,r[13:21]))==executed and
                sum(micro(r[i]) for i in (36,39,41))==executed,
                "Executed shares disagree with time or price-improvement subtotals")
        if order_counts is not None and lot in ("ODD","ROUND") and size!="0":
            # SEC field 8 is the order count. Exclude sub-$250 and fractional
            # categories before matching the two centers. Never count fills.
            count=int(r[7])
            lower=int(size)
            upper=min((int(bound) for bound in BUCKETS if int(bound)>lower),default=None)
            value=micro(r[8])
            require(lower*count*1_000_000<=value and (upper is None or value<upper*count*1_000_000),
                    "Reported order count and notional group disagree")
            order_counts[key]=count
        per_fund[symbol][0]+=here
        per_fund[symbol][1]+=executed
    for symbol,(here,total) in per_fund.items():
        lots={lot for s,lot,_ in keys if s==symbol}
        sizes={size for s,_,size in keys if s==symbol}
        if reporter=="HRTF":
            require(lots=={"FRACT","ODD","ROUND"} and sizes==BUCKETS,
                    "Incomplete market-order evidence for "+symbol)
        else:
            require({"ODD","ROUND"}<=lots and BUCKETS-{"0"}<=sizes,
                    "Incomplete comparable JNST market orders for "+symbol)
        require(0<here<total,
                "Incomplete market-order evidence for "+symbol)
    return per_fund, len(keys)

def review(path,code,cutoff,*,reporter="HRTF",order_counts=None):
    folder=path/code
    manifest=check_manifest(folder,code,cutoff,reporter)
    check_summary(folder/"report.csv",code,reporter)
    with ZipFile(folder/"report.zip") as z:
        entries=z.infolist()
        require(len(entries)==1 and entries[0].filename==reporter+code+".txt" and
                entries[0].compress_type==8 and not entries[0].flag_bits&1 and 0<entries[0].file_size<=400_000_000,
                "Invalid Rule 605 ZIP layout")
        # Bounded line lengths still apply. Buffer deflated reads in native
        # code so the edge checks do not make a ZIP call per detail row.
        with z.open(entries[0]) as member, io.BufferedReader(member,buffer_size=262144) as lines:
            require(hashlib.sha256(lines.readline(4096).rstrip(b"\r\n")).hexdigest()==DETAIL_HASH,
                    "Unrecognized Rule 605 detail header")
            totals,rows=market_orders(iter(lambda:lines.readline(32769),b""),code,reporter=reporter,order_counts=order_counts)
    return manifest, totals, rows

def compare(path,code,cutoff):
    # Compare execution ratios directly with integer cross products. Public
    # outputs expose no prices, orders, volumes or levels from either month.
    return summarized(code, review(path,previous(code),cutoff), review(path,code,cutoff))


def summarized(code, earlier_review, recent_review):
    from fractions import Fraction
    earlier=previous(code)
    x,old,prior_rows=earlier_review
    y,new,recent_rows=recent_review
    changes={s:round(10000*(Fraction(*new[s])-Fraction(*old[s]))) for s in FUNDS}
    data=json.dumps([x,y],separators=(",",":"),sort_keys=True).encode()
    return dict(method="hrtf-market-orders-v1", prior=end_of_month(earlier).isoformat(),
                session=end_of_month(code).isoformat(), sha256=hashlib.sha256(data).hexdigest(),
                retrievedAt=max(d[k]["retrievedAt"] for d in (x,y) for k in LIMITS),
                priorRows=prior_rows,rows=recent_rows,changes=changes)

def latest(cutoff):
    from zoneinfo import ZoneInfo
    current=clock(cutoff).astimezone(ZoneInfo("America/New_York")).strftime("%Y%m")
    allowed=(previous(current),previous(previous(current)))
    with get(BASE) as index:
        raw=index.read(300001)
        require(index.status==200 and index.url==BASE and index.headers.get_content_type()=="text/html"
                and 0<len(raw)<=300000,"Invalid Rule 605 list")
        files=set(re.findall(r'href="(HRTF20\d{4}\.(?:csv|zip))"',raw.decode("utf-8")))
    for code in allowed:
        if all("HRTF"+m+"."+ext in files for m in (code,previous(code)) for ext in LIMITS):
            return code
    raise ValueError("Latest complete Rule 605 pair is not available")

def main():
    import argparse
    os.umask(0o077)
    parser=argparse.ArgumentParser()
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--capture",action="store_true")
    mode.add_argument("--replay",metavar="YYYYMM")
    parser.add_argument("--cutoff")
    args=parser.parse_args()
    if args.capture:
        require(not args.cutoff,"A capture cannot select its own time")
        code=latest(stamp())
        for m in (previous(code),code):
            fetch_month(m)
    else:
        code=args.replay
    cutoff=args.cutoff or stamp()
    require(clock(cutoff)<=dt.datetime.now(UTC),"Future Rule 605 cutoff")
    print(json.dumps(compare(ROOT,code,cutoff),separators=(",",":")))

if __name__=="__main__":
    main()
