"""Second, row-oriented, independent check on the April X overlap counts.
The SDK, forecasts, prices, outcomes, accounts, and post identifiers are not read by this verifier.
"""
import csv
from collections import Counter, defaultdict
import gzip
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import sys
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]/".consensus"
RAW = ROOT/"private-x-attention/v1"
BASE = ROOT/"private-research/x-overlap-v1"
PERIOD = [f"2026-04-{day:02d}" for day in range(1,31)]
NAMES = ("SPY","QQQ","IWM","DIA","TLT")
URL = ("https://huggingface.co/datasets/twitterapi-io/x-cashtag-mentions-2024-2026/"
       "resolve/f1485ca2d83e6f770ed6d28522dde60f8071bebe/tweet_ids/tweets_2026-04.parquet")
DIGEST = "9b7fb5455bd6f868b36e49dc053acf0e7ed5148efa9f5f1a664edc5f0b1d2792"
CATALOG = "35a97748c4d89ed43c4ac1bcecc3f8cab4afbfced8060e1b6fad862316c70af5"
DATABASE = "83700a9ea921559b518896899b1e631299bf6b2c6e2f141cb18b5c8bd9f5f419"
RESULT = "77b16c2fe671ab505d72618113561614a11b66fdfe18e9222e186b43625ab4f1"

if not __debug__:
    raise RuntimeError("Verification must run with enabled assertions")


def inspect(path,limit):
    assert path.is_file() and not path.is_symlink() and path.stat().st_mode & 0o077 == 0
    assert 0 < path.stat().st_size <= limit
    h=sha256()
    with path.open("rb") as stream:
        for block in iter(lambda:stream.read(1024*1024), b""):
            h.update(block)
    return h.hexdigest()


def rows():
    db=BASE/"x-coverage.sqlite"
    assert inspect(db,65536)==DATABASE
    con=sqlite3.connect(db.as_uri()+"?mode=ro&immutable=1",uri=True)
    try:
        assert con.execute("PRAGMA integrity_check").fetchall()==[("ok",)]
        assert con.execute("SELECT type,name FROM sqlite_master").fetchall()==[("table","coverage")]
        return con.execute("SELECT day,posts,multiple,originals,active_queries,SPY,QQQ,IWM,DIA,TLT FROM coverage ORDER BY 1").fetchall()
    finally:
        con.close()


def public_margins():
    file=RAW/"daily_ticker_stats.csv.gz"
    assert inspect(file,50_000_000)==CATALOG
    days=defaultdict(dict)
    with gzip.open(file,"rt",newline="") as stream:
        for row in csv.DictReader(stream):
            day,fund=row["date"],row["ticker"]
            if day[:7]=="2026-04" and fund in NAMES:
                assert day in PERIOD and fund not in days[day]
                days[day][fund]=int(row["tweets"]),int(row["unique_authors"])
    return days


def monthly(days):
    """One extra source read, no disk cache. Iterate only the three aggregate fields."""
    import pyarrow as pa
    import pyarrow.parquet as pq
    req=Request(URL,headers={"User-Agent":"TheDailyConsensus/1.0 (https://thedailyconsensus.com)"})
    with urlopen(req,timeout=45) as response:
        assert response.status==200 and urlsplit(response.geturl()).scheme=="https"
        data=response.read(12_528_808)
    assert len(data)==12_528_807 and sha256(data).hexdigest()==DIGEST
    file=pq.ParquetFile(pa.BufferReader(data))
    assert file.metadata.num_rows==1_124_510
    singles=Counter()
    joint=Counter()
    originals=Counter()
    totals=Counter()
    universe=set(NAMES)
    for batch in file.iter_batches(columns=["date","cashtags","type"],batch_size=8192,use_threads=False):
        for d,tags,kind in zip(*(column.to_pylist() for column in batch.columns)):
            common=universe.intersection(tags)
            if common:
                for f in common:
                    totals[d,f]+=1
                if len(common)==1:
                    singles[d]+=1
                else:
                    joint[d]+=1
                if kind=="original":
                    originals[d]+=1
    assert set(totals)=={(d,f) for d in days for f in days[d]}
    assert all(count==days[d][f][0] for (d,f),count in totals.items())
    return {d:(singles[d]+joint[d],joint[d],originals[d]) for d in PERIOD}


def verify(online):
    saved=rows()
    path=BASE/"verification.json"
    inspect(path,4096)
    stamped=json.loads(path.read_text())
    assert stamped["database"]==DATABASE
    report=stamped["report"]
    assert sha256(json.dumps(report,separators=(",",":")).encode()).hexdigest()==RESULT
    days=public_margins()
    eligible=sorted(d for d in PERIOD if len(days[d])==5 and min(r[1] for r in days[d].values())>=10)
    assert [row[0] for row in saved]==eligible and len(saved)==report["eligibleDays"]
    keys=monthly(days) if online else None
    for day,n,multi,original,active,*funds in saved:
        assert funds==[days[day][f][0] for f in NAMES]
        assert max(funds)<=n<=sum(funds) and 0<=multi<=n and 0<=original<=n and 0<active<=6
        assert sum(funds)-n in range(multi,4*multi+1)
        if keys is not None:
            assert keys[day]==(n,multi,original)
    assert sum(r[4]==6 for r in saved)==report["withAllQueries"]
    assert sum(r[1] for r in saved)==report["uniquePosts"]
    assert sum(r[2] for r in saved)==report["multipleFundPosts"]
    assert sum(r[3] for r in saved)==report["originals"]>=10000
    assert sum(sum(r[5:]) for r in saved)==report["summedMentions"]
    assert report["summedMentions"]-report["uniquePosts"]==report["excessMentions"]
    assert report["fundMentions"]=={f:sum(r[i+5] for r in saved) for i,f in enumerate(NAMES)}
    print(json.dumps(dict(verifiedDays=len(saved),records=report["uniquePosts"],originals=report["originals"],
                          equalMonthlyPartition=online,tableCount=1,identifierColumns=0)))


if __name__=="__main__":
    if sys.argv[1:] not in ([],["--source"]):
        raise SystemExit("Use --source for one independent monthly comparison")
    try:
        verify(bool(sys.argv[1:]))
    except Exception as err:
        raise SystemExit("Independent source check stopped ("+type(err).__name__+")") from None
