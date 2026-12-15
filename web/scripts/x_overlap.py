"""Historical X source-quality check. Never stores post data or reads returns."""
import csv
from datetime import date, datetime, timedelta, timezone
import fcntl
import gzip
import hashlib
import importlib
import json
import os
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from trading_commodity_source import private, read_file, seal

history = importlib.import_module("collect-x-attention")
WEB = Path(__file__).resolve().parents[1]
FOLDER = WEB / ".consensus/private-research/x-overlap-v1"
POLICY = WEB / "scripts/x-overlap-policy.json"
HASH = "bc6848f1097e2614868d9c17f87957a0891a6dceeec98f4e975607c9381b4981"
DAYS = [(date(2026,4,1)+timedelta(days=i)).isoformat() for i in range(30)]
QUERIES = ("cashtag_search","quotes_of_cashtag_tweets","quotes_of_stock_tweets",
           "replies_to_cashtag_tweets","replies_to_stock_tweets","stock_keyword_search")
MINIMUM = 10
FILE = "x-coverage.sqlite"
SOURCE = "tweet_ids/tweets_2026-04.parquet"


def require(value,message):
    if not value:
        raise ValueError(message)


def policy():
    raw = POLICY.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == HASH, "Check the approved source plan")
    plan = json.loads(raw)
    require(plan["funds"] == list(history.FUNDS) and plan["revision"] == history.REVISION and
            plan["from"] == DAYS[0] and plan["through"] == DAYS[-1], "Mismatched research plan")
    return plan


def controls():
    """Pin the original public inventories and all account-count thresholds."""
    files = {name:history.original(history.ROOT,name,False) for name in history.FILES}
    tail = files["README.md"].read_text()
    require("cc-by-4.0" in tail and "Released under CC BY 4.0" in tail, "Usage terms changed")
    groups, stats = {}, {}
    with files["daily_collection_counts.csv"].open(newline="") as source:
        counts = csv.DictReader(source)
        require(counts.fieldnames == ["date","collection","tweets"],"Collection fields changed")
        for item in counts:
            day,key,n = item["date"],item["collection"],int(item["tweets"])
            if day in DAYS:
                require(n > 0 and key in QUERIES and (day,key) not in groups,"Repeated query")
                groups[day,key] = n
    with gzip.open(files["daily_ticker_stats.csv.gz"],"rt",newline="") as source:
        require(next(csv.reader(source)) == history.HEADER,"Ticker fields changed")
        for row in csv.reader(source):
            if not row[0].startswith("2026-04") or row[1] not in history.FUNDS:
                continue
            d,f = row[:2]
            n,a = int(row[2]),int(row[3])
            require(d in DAYS and (d,f) not in stats and 0 < a <= n,"Invalid author inventory")
            stats[d,f] = n,a
    return groups,stats


def day_rec(funds,groups):
    return {"mentions":dict.fromkeys(funds,0),"queries":dict.fromkeys(groups,0),
            "observed":0,"records":0,"originals":0,"multiple":0}


def add_post(row,kind,symbols):
    require(kind in ("original","quote","reply") and symbols,"Unknown record type")
    row["records"] += 1
    row["originals"] += int(kind == "original")
    row["multiple"] += int(len(symbols)>1)
    for f in symbols:
        row["mentions"][f] += 1
        if "units" in row:
            row["units"][f] += 60 // len(symbols)


def from_partition(plan):
    request = Request(history.BASE+SOURCE,headers={"User-Agent":"TheDailyConsensus/1.0 (https://thedailyconsensus.com)"})
    with urlopen(request,timeout=45) as response:
        require(response.status==200 and urlsplit(response.geturl()).scheme=="https","Incomplete public file")
        raw=response.read(plan["bytes"]+1)
    return count_partition(raw,plan["bytes"],plan["sha256"],plan["rows"],plan["funds"],DAYS,QUERIES)



def check_utc(keys, clock):
    """Cross-check the UTC day of each row. Do not materialize individual keys in Python."""
    import pyarrow as pa
    import pyarrow.compute as pc
    require(pc.all(pc.match_substring_regex(keys, "^[1-9][0-9]{18}$")).as_py(), "Unexpected key format")
    epoch = pc.add_checked(pc.shift_right_checked(pc.cast(keys, pa.int64()), 22), 1288834974657)
    day = pc.divide_checked(epoch, 86400000)
    expected = pc.cast(pc.cast(clock, pa.date32()), pa.int32())
    require(pc.all(pc.equal(day, expected)).as_py(), "Source dates disagree with UTC")


def count_partition(data, expected_size, expected_hash, expected_rows, funds, days, groups, *, split=False):
    """Check cardinality. Only the separate shared-attention study checks key timestamps."""
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.parquet as pq
    if len(data) != expected_size or hashlib.sha256(data).hexdigest() != expected_hash:
        raise ValueError("Changed X inventory")
    f = pq.ParquetFile(pa.BufferReader(data))
    fields = [(a.name,str(a.type)) for a in f.schema_arrow]
    if split and expected_rows is None:
        # Hash and size are pinned for the entire file, including its row count.
        expected_rows = f.metadata.num_rows
        require(0 < expected_rows < 5000000 and len(funds) == len(set(funds)) == 5,
                "Unexpected source population")
    if f.metadata.num_rows != expected_rows or fields != [
            ("tweet_id","string"), ("date","string"), ("cashtags","list<element: string>"),
            ("type","string"), ("lang","string"), ("collection","list<element: string>")]:
        raise ValueError("Unexpected X partition")
    keys = f.read(columns=["tweet_id"],use_threads=False).column(0)
    if keys.null_count or pc.count_distinct(keys).as_py() != expected_rows:
        raise ValueError("Missing or repeated post key")
    if split:
        check_utc(keys, f.read(columns=["date"],use_threads=False).column(0))
    del keys
    result = {day: day_rec(funds,groups) for day in days}
    if split:
        for row in result.values():
            row["units"] = dict.fromkeys(funds, 0)
    choices = pa.array(funds)
    for batch in f.iter_batches(batch_size=32768,columns=["date","cashtags","type","collection"],
                                use_threads=False):
        clock, tags, kind, origins = (batch.column(batch.schema.get_field_index(k))
                                      for k in ("date","cashtags","type","collection"))
        if any(col.null_count for col in (clock,tags,kind,origins)):
            raise ValueError("Missing post metadata")
        # Do not create a row-level table. Aggregate source families and sessions
        # first. A single post may come from multiple source searches.
        for item in pc.value_counts(clock).to_pylist():
            result[item["values"]]["observed"] += item["counts"]
        group_names = pc.list_flatten(origins)
        group_days = clock.take(pc.list_parent_indices(origins))
        if group_names.null_count or not pc.all(pc.greater(pc.list_value_length(origins),0)).as_py():
            raise ValueError("Unidentified collection")
        group_keys = pc.binary_join_element_wise(group_days,group_names,":")
        for item in pc.value_counts(group_keys).to_pylist():
            day,group = item["values"].split(":")
            result[day]["queries"][group] += item["counts"]
        labels = pc.list_flatten(tags)
        if labels.null_count:
            raise ValueError("Unidentified tag")
        match = pc.is_in(labels,value_set=choices)
        indexes = pc.list_parent_indices(tags).filter(match)
        relevant = {}
        for pos,symbol in zip(indexes.to_pylist(),labels.filter(match).to_pylist()):
            pair = relevant.setdefault(pos,set())
            if symbol in pair:
                raise ValueError("A single post repeats one fund")
            pair.add(symbol)
        if not relevant:
            continue
        positions = pa.array(list(relevant),type=pa.int64())
        selected = zip(clock.take(positions).to_pylist(),kind.take(positions).to_pylist(),relevant.values())
        for day,post_type,symbols in selected:
            add_post(result[day],post_type,symbols)
    return result


def reconcile(plan, days, groups, stats):
    """Reconcile all days, including those that will be suppressed."""
    require(list(days)==DAYS and sum(r["observed"] for r in days.values())==plan["rows"],
            "Mismatched month or count")
    eligible=[]
    for day,r in days.items():
        require(set(r["queries"])==set(QUERIES) and
                all(r["queries"][q]==groups.get((day,q),0) for q in QUERIES),"Search totals differ")
        totals,authors=zip(*(stats.get((day,f),(0,0)) for f in plan["funds"]))
        mentions=sum(totals)
        require(r["mentions"]==dict(zip(plan["funds"],totals)), "Fund counts differ")
        require(0 < r["observed"] <= sum(r["queries"].values()) and
                r["observed"] >= r["records"] >= max(totals) and 0<=r["originals"]<=r["records"] and
                0 <= r["multiple"] <= r["records"] and
                r["multiple"] <= mentions-r["records"] <= 4*r["multiple"],"Invalid coverage")
        if min(authors) >= MINIMUM:
            eligible.append((day,r["records"],r["multiple"],r["originals"],sum(n>0 for n in r["queries"].values()),*totals))
    require(sum(v[1] for v in eligible) >= 10000 and sum(v[3] for v in eligible)>=10000,
            "Insufficient five-fund coverage")
    return eligible


def report(plan, rows):
    total=sum(r[1] for r in rows)
    original=sum(r[3] for r in rows)
    multiple=sum(r[2] for r in rows)
    by_fund={f:sum(r[i+5] for r in rows) for i,f in enumerate(plan["funds"])}
    counted=sum(by_fund.values())
    return {"method":plan["method"], "credit":plan["attribution"],"source":"https://huggingface.co/datasets/"+plan["source"],
            "revision":plan["revision"],"license":plan["license"],"range":[plan["from"],plan["through"]],
            "sourceRows":plan["rows"],"eligibleDays":len(rows),"withAllQueries":sum(r[4]==len(QUERIES) for r in rows),
            "fundMentions":by_fund,"summedMentions":counted,"uniquePosts":total,"originals":original,
            "multipleFundPosts":multiple,"excessMentions":counted-total,
            "postTextRead":False,"directionLabels":0,"trainingSessionsAdded":0}


SCHEMA = """CREATE TABLE coverage (
    day TEXT PRIMARY KEY, posts INTEGER NOT NULL, multiple INTEGER NOT NULL,
    originals INTEGER NOT NULL, active_queries INTEGER NOT NULL, SPY INTEGER NOT NULL,
    QQQ INTEGER NOT NULL, IWM INTEGER NOT NULL, DIA INTEGER NOT NULL, TLT INTEGER NOT NULL
) WITHOUT ROWID"""
SELECT = "SELECT day,posts,multiple,originals,active_queries,SPY,QQQ,IWM,DIA,TLT FROM coverage ORDER BY day"


def check_rows(plan,rows,groups,stats):
    require(rows and all(len(row)==10 and all(type(n)==int and n>=0 for n in row[1:]) for row in rows),
            "Private coverage data malformed")
    days=[d for d in DAYS if all(stats.get((d,f),(0,0))[1]>=MINIMUM for f in plan["funds"])]
    require([r[0] for r in rows]==days,"Ineligible dates")
    for d,count,multiple,original,queries,*nums in rows:
        require(nums==[stats[d,f][0] for f in plan["funds"]] and
                queries==sum((d,q) in groups for q in QUERIES) and
                0 <= original <= count and max(nums)<=count<=sum(nums) and
                0<=multiple<=count and multiple<=sum(nums)-count<=4*multiple,
                "Daily metadata check failed")
    require(sum(r[3] for r in rows)>=10000,"Fewer than ten thousand originals")


def raw_db(path):
    file = read_file(path)
    require(file.startswith(b"SQLite format 3") and len(file)<100_000,"Invalid aggregate file")
    return file


def read_rows(path):
    con=sqlite3.connect(path.resolve().as_uri()+"?mode=ro&immutable=1",uri=True)
    try:
        con.execute("PRAGMA trusted_schema=OFF")
        require(con.execute("PRAGMA integrity_check").fetchall()==[("ok",)] and
                con.execute("SELECT sql FROM sqlite_master").fetchall()==[(SCHEMA,)],"Unexpected private tables")
        return con.execute(SELECT).fetchall()
    finally:
        con.close()


def persist(folder,plan,rows):
    # Only the aggregate rows enter SQLite. No Parquet file on disk, even as
    # a temporary file. Recovery only accepts a database with identical rows.
    db,proof=folder/FILE,folder/"verification.json"
    if not db.exists():
        require(not proof.exists(),"Original database is missing")
        with TemporaryDirectory(prefix=".capture-", dir=folder) as tmp:
            fresh=Path(tmp)/FILE
            con=sqlite3.connect(fresh)
            try:
                with con:
                    con.execute(SCHEMA)
                    con.executemany("INSERT INTO coverage VALUES (?,?,?,?,?,?,?,?,?,?)",rows)
            finally:
                con.close()
            fresh.chmod(0o600)
            require(read_rows(fresh)==rows,"Coverage write mismatch")
            seal(db,raw_db(fresh))
    require(read_rows(db)==rows,"Coverage has changed")
    if not proof.exists():
        stamp={"checkedAt":datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
               "plan":HASH,"database":hashlib.sha256(raw_db(db)).hexdigest(),"report":report(plan,rows)}
        seal(proof,json.dumps(stamp,indent=2).encode())


def replay(folder,plan,groups,stats):
    proof=json.loads(read_file(folder/"verification.json"))
    checked=datetime.fromisoformat(proof["checkedAt"])
    path=folder/FILE
    require(set(proof)=={"plan","checkedAt","database","report"} and proof["plan"]==HASH and
            datetime(2026,11,16,tzinfo=timezone.utc)<=checked<=datetime.now(timezone.utc) and
            hashlib.sha256(raw_db(path)).hexdigest()==proof["database"], "Check original coverage evidence")
    rows=read_rows(path)
    check_rows(plan,rows,groups,stats)
    result=report(plan,rows)
    require(proof["report"]==result and hashlib.sha256(raw_db(path)).hexdigest()==proof["database"],
            "Monthly summary mismatch")
    return result


def run(collect):
    plan=policy()
    folder=private(FOLDER,collect)
    fd=os.open(folder,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        fcntl.flock(fd,(fcntl.LOCK_EX if collect else fcntl.LOCK_SH)|fcntl.LOCK_NB)
        groups,stats=controls()
        if collect and not (folder/"verification.json").exists():
            days=from_partition(plan)
            rows=reconcile(plan,days,groups,stats)
            check_rows(plan,rows,groups,stats)
            persist(folder,plan,rows)
        return replay(folder,plan,groups,stats)
    finally:
        os.close(fd)


if __name__=="__main__":
    os.umask(0o077)
    if sys.argv[1:] not in ([],["--collect"]):
        raise SystemExit("Use --collect for a first check or no flags for offline verification")
    try:
        print(json.dumps(run(bool(sys.argv[1:])),indent=2))
    except Exception as err:
        # Provider error bodies may carry signed redirect URLs or user content.
        print("Unable to reconcile the historical X metadata ("+type(err).__name__+").",file=sys.stderr)
        raise SystemExit(1)
