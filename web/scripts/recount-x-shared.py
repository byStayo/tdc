"""Price-free, independent audit on the first, largest and final full file.
No identifiers or text columns are opened. Keep the compressed files in RAM.
"""
from datetime import date
from hashlib import sha256
import json
from pathlib import Path
import sys
from urllib.request import Request, urlopen
from urllib.parse import urlsplit

MAIN = Path(__file__).resolve().parents[1]
ROOT = MAIN/".consensus/private-research/x-shared-attention-five-funds-v1"
FIVE = ("SPY","QQQ","IWM","DIA","TLT")
PIN = "45cca16bdbf688d36f1e421b6e8dafc86c626a42269d0ec73169f9ad9cdfd212"


def check(value):
    if not value:
        raise ValueError("Source allocation could not be reproduced")


def tally(data, days):
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.parquet as pq
    result = {day: [0,0,[0]*5,[0]*5] for day in days}
    source = pq.ParquetFile(pa.BufferReader(data))
    for group in source.iter_batches(columns=["date","cashtags"],batch_size=16384,use_threads=False):
        d,tags = group.column(0),group.column(1)
        # Compare a mask of exact tag matches against the collector's independent
        # row-by-row implementation. The five-bit masks only live in memory.
        sep = "\x1f"
        check(not pc.any(pc.match_substring(pc.list_flatten(tags), sep)).as_py())
        text = pc.binary_join_element_wise(sep,pc.binary_join(tags,sep),sep,"")
        mask = pa.scalar(0,pa.int32())
        for i,fund in enumerate(FIVE):
            mask = pc.add(mask,pc.if_else(pc.match_substring(text,sep+fund+sep),1<<i,0))
        grouped = pa.table({"date":d,"funds":mask}).group_by(["date","funds"],use_threads=False).aggregate(
            [("funds","count")])
        for row in grouped.to_pylist():
            code = row["funds"]
            if not code or row["date"] not in result:
                continue
            counts = result[row["date"]]
            n = row["funds_count"]
            indexes = [i for i in range(5) if (code >> i) & 1]
            counts[0] += n
            counts[1] += n*(len(indexes)>1)
            for i in indexes:
                counts[2][i] += n
                counts[3][i] += n*60//len(indexes)
    return result


def verify():
    manifest = (MAIN/"scripts/x-shared-inventory.json").read_bytes()
    check(sha256(manifest).hexdigest() == PIN)
    cfg = json.loads(manifest)
    files = cfg["months"]
    months = (min(files),max(files,key=lambda m:files[m][0]),max(files))
    check(months == ("2024-01","2025-07","2026-04"))
    from trading_commodity_source import read_file
    total = verified = 0
    for month in months:
        size, expected = files[month]
        data = json.loads(read_file(ROOT/(month+".json")))["payload"]
        check(data["month"] == month and data["sha256"] == expected)
        rows = data["days"]
        days = [r[0] for r in rows]
        check(days == sorted(set(days)) and days and
              all(date.fromisoformat(s).strftime("%Y-%m") == month for s in days))
        url = ("https://huggingface.co/datasets/"+cfg["source"]+"/resolve/"+cfg["revision"]+
               "/tweet_ids/tweets_"+month+".parquet")
        request = Request(url,headers={"User-Agent":"TheDailyConsensus/1.0 (https://thedailyconsensus.com)"})
        with urlopen(request,timeout=90) as res:
            check(res.status == 200 and urlsplit(res.geturl()).scheme == "https")
            blob = res.read(size+1)
        check(len(blob) == size and sha256(blob).hexdigest() == expected)
        counts = tally(blob,days)
        del blob
        for day,n,a,units,posts,shared,_,_ in rows:
            check(min(a) >= 10 and counts[day] == [posts,shared,n,units])
            total += posts
            verified += 1
    print(json.dumps(dict(months=months, verifiedDays=verified, verifiedPosts=total)))


if __name__ == "__main__":
    if sys.argv[1:] != ["--source"]:
        sys.exit("Use --source for the three public historical metadata deliveries")
    try:
        verify()
    except Exception as exc:
        sys.exit("Check the original and local aggregate inventories. " + type(exc).__name__)
