"""Independent private download replay. Emits counts and dates, no prices or forecast answers."""
import csv
from datetime import datetime, timezone, timedelta
from decimal import Decimal as D
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import re
import subprocess
import sys
from zoneinfo import ZoneInfo
from private_source_comparison import ARCHIVE, DAYS, compare, source_controls
from trading_commodity_source import STORE, FUNDS, private, read_file, capture_review, extract, source

PIN = "f1d65df86087f1c6cd29b44370093d1acb66023d1ba47326e10328b4481f1ad2"
DAY = "2026-12-14"
MINUTES = DAYS[-19:]
NY = ZoneInfo("America/New_York")
EARLY = "2026-11-27"
KEYS = {"fund","stamp","url","file","timeframe","days","extended","retrieved","bytes","sha256"}


def check_plan():
    data=Path(__file__).with_name("trading-commodity-files.json").read_bytes()
    if sha256(data).hexdigest()!=PIN:
        raise ValueError("Price comparison plan changed")
    plan=json.loads(data)
    if (plan["capture"]!=DAY or plan["through"]!=DAYS[-1] or plan["from"]!=DAYS[0] or
            plan["sessions"]!=len(DAYS) or plan["short"]!=EARLY or EARLY!=ARCHIVE["SHORT"] or
            tuple(plan["funds"])!=FUNDS or MINUTES[0]!="2026-11-16"):
        raise ValueError("Unexpected comparison dates")


def timestamp(raw):
    if not re.fullmatch(r"2026-12-14T\d\d:\d\d:\d\d\.\d{3}Z",raw):
        raise ValueError("Unexpected capture clock")
    return datetime.fromisoformat(raw[:-1]+"+00:00")


def original(fund,mode):
    if mode not in ("daily","intraday") or fund not in FUNDS:
        raise ValueError("Unreviewed file or symbol")
    path=private(private(STORE)/(mode+"-"+DAY))
    meta=json.loads(read_file(path/(fund+".json")))
    attempt=read_file(path/(fund+".attempt")).decode()
    raw=ARCHIVE["owner_bytes"](path/(fund+".csv"))
    clock=timestamp(meta["stamp"])
    end=timestamp(meta["retrieved"])
    if (set(meta)!=KEYS or meta["fund"]!=fund or meta["stamp"]!=attempt or meta["url"]!=source(fund) or
            meta["extended"] is not False or not 1000<len(raw)<=9_000_000 or meta["bytes"]!=len(raw) or
            not clock<=end<=datetime.now(timezone.utc) or end-clock>timedelta(minutes=3) or
            clock.astimezone(NY).date().isoformat()!=DAY or end.astimezone(NY).date().isoformat()!=DAY or
            meta["sha256"]!=sha256(raw).hexdigest() or
            (mode=="intraday" and (meta["timeframe"]!="1m" or meta["days"]!=30 or
                                   meta["file"]!=fund+"_1m_30d_regular-session.csv")) or
            (mode=="daily" and (meta["timeframe"]!="1d" or meta["days"] is not None or
                                not re.fullmatch(fund+r"_[a-zA-Z0-9_-]+\.csv",meta["file"])))):
        raise ValueError("Receipt identity, interval or delivery changed")
    return raw,meta["sha256"],end


def rows(raw,minute):
    table = csv.reader(StringIO(raw.decode("utf-8-sig")), strict=True)
    if next(table,None)!=["datetime_et" if minute else "date","open","high","low","close","volume"]:
        raise ValueError("Unverified price columns")
    previous = ""
    for row in table:
        if (len(row)!=6 or row[0]<=previous or
                any(not re.fullmatch(r"(?:0|[1-9]\d{0,5})(?:\.\d{1,8})?",n) for n in row[1:5]) or
                not re.fullmatch(r"0|[1-9]\d{0,12}",row[5])):
            raise ValueError("Malformed, repeated or out-of-order price")
        o,h,l,c=map(D,row[1:5])
        if not 0<l<=min(o,c)<=max(o,c)<=h:
            raise ValueError("Inconsistent ETF levels")
        when=row[0]
        fmt="%Y-%m-%d %H:%M" if minute else "%Y-%m-%d"
        if datetime.strptime(when,fmt).strftime(fmt)!=when:
            raise ValueError("Bad timestamp")
        previous=when
        yield when,(o,h,l,c,int(row[5]))


def intraday(raw,end):
    # Times denote the start of each minute in US Eastern. Do not fill gaps or
    # treat 13:00 as the final 12:59 bar on a half day.
    grid={d:{} for d in MINUTES}
    partial=0
    late={}
    for when,values in rows(raw,True):
        day=when[:10]
        start=int(when[11:13])*60+int(when[14:])-570
        if not 0<=start<390 or when>end.astimezone(NY).strftime("%Y-%m-%d %H:%M"):
            raise ValueError("Minutes outside the requested daytime interval")
        if day==DAY:
            partial+=1
            continue
        if day not in grid:
            raise ValueError("Unexpected trading date")
        if day==EARLY and start>=210:
            late[start]=values
            continue
        grid[day][start]=values
    if not all(grid.values()):
        raise ValueError("A complete session is missing")
    absent={}
    empty={}
    endpoints={}
    for d,tape in grid.items():
        length=210 if d==EARLY else 390
        missing=length-len(tape)
        if missing:
            absent[d]=missing
        nontrading=sum(not v[-1] for v in tape.values())
        if nontrading:
            empty[d]=nontrading
        if 0 in tape and length-1 in tape and tape[0][-1] and tape[length-1][-1]:
            endpoints[d]=(tape[0][0],tape[length-1][3])
    info={"completeSessionGrids":len(grid)-len(set(absent)|set(empty)), "missingMinutes":absent,
          "zeroVolume":empty, "endpoints":len(endpoints), "earlyCloseMinutes":len(grid[EARLY]),
          "afterEarlyCloseExcluded":len(late), "activeDateExcluded":partial}
    return info,endpoints


def equal(sample,reference,dates):
    return {"dates":len(dates), **{label:sum(sample[d][i]==reference[d][i] for d in dates)
               for i,label in enumerate(("exactOpens","exactCloses"))}}


def review_minutes():
    check_plan()
    pages=capture_review()
    references=source_controls()
    reports={}
    for fund in FUNDS:
        raw,pin,end=original(fund,"intraday")
        result,tape=intraday(raw,end)
        table=extract(fund,pages[fund][0],DAYS[-15:])
        controls,_=references[fund]
        result["download"]=pin
        result["vsTable"]=equal(tape,table,[day for day in table if day in tape])
        for label,(reference,_) in zip(("vsKibot","vsMarketHistory"),controls):
            result[label]=equal(tape,reference,list(tape))
        reports[fund]=result
    return summary("intraday",reports,MINUTES)


ISSUES = "18362780a44cdf2ef5dc4e9a057a55f8678f4be1c0ea7e1c78beb49b00fe390c"


def original_windows():
    # Only dates, release identities and previously approved identities. No
    # scores, signed outcomes or private partitions enter this comparison.
    issues=json.loads((ARCHIVE["BASE"] / "public/consensus/index.json").read_bytes())[:67]
    keys=ARCHIVE["packet"](ARCHIVE["RESULT"] / "reviewed-identities.json")
    if (len(issues)!=67 or ARCHIVE["digest"](issues)!=ISSUES or
            any(set(i)!={"id","issuedAt","engineVersion","sha256"} for i in issues) or
            ARCHIVE["digest"](keys)!="8872ba99c9718823521a65e9f67495c0ba8e44674d0164febc13782d532846ef"):
        raise ValueError("Original comparison identities changed")
    accepted={(r["instrument"],r["snapshotId"],r["engineVersion"],r["horizon"]) for r in keys}
    bells=[datetime.fromisoformat(d+"T09:30").replace(tzinfo=NY) for d in DAYS]
    entries=[(r["id"],r["engineVersion"],sum(t<=ARCHIVE["SOURCE"]["stamp"](r["issuedAt"]) for t in bells))
             for r in issues]
    return entries,accepted


def by_issue(fund,tape,checks,controls,cash,entries,accepted):
    totals={}
    bad=set(checks["differences"])
    for name,length in ARCHIVE["LENGTHS"].items():
        results=[]
        distinct=set()
        for edition,engine,start in entries:
            window=DAYS[start:start+length]
            if len(window)!=length:
                continue
            direction=ARCHIVE["SOURCE"]["window_sign"](tape,window,cash)
            same=all(ARCHIVE["direction"](raw,window,cash)==direction for raw,_ in controls)
            within=(same and bad.isdisjoint(window) and
                    all(checks["cashChecks"].get(day) for day in window[1:] if day in cash))
            results.append(((fund,edition,engine,name) in accepted, same, within, EARLY in window))
            distinct.add(start)
        totals[name]={**ARCHIVE["tally"](results),"distinct":len(distinct),"pending":len(entries)-len(results)}
    return totals


def daily(raw):
    pairs={}
    for day,(o,h,l,c,volume) in rows(raw,False):
        if day>DAYS[-1]:
            raise ValueError("Unexpected later date")
        if day>=DAYS[0]:
            if not volume:
                raise ValueError("No qualifying trade volume")
            pairs[day]=(o,c)
    if list(pairs)!=DAYS:
        raise ValueError("Full exchange calendar required")
    return pairs


def review_daily():
    check_plan()
    pages=capture_review()
    references=source_controls()
    entries,accepted=original_windows()
    results={}
    inputs=[]
    for fund in FUNDS:
        raw,pin,_=original(fund,"daily")
        tape=daily(raw)
        inputs.append({"fund":fund,"prices":[{"session":d,"open":o,"close":c} for d,(o,c) in tape.items()]})
        table=extract(fund,pages[fund][0],DAYS[-15:])
        controls,cash=references[fund]
        checks=compare(tape,controls,cash)
        checks["vsTable"]=equal(tape,table,list(table))
        checks["tableDisagreements"]=[d for d in table if table[d]!=tape[d]]
        checks["beyondDisplayPrecision"]=[d for d in table if any(abs(x-y)>D("0.005")
                                             for x,y in zip(table[d],tape[d]))]
        checks["download"]=pin
        checks["asIssued"]=by_issue(fund,tape,checks,controls,cash,entries,accepted)
        results[fund]=checks
    fields=("elapsed","approved","sameDirection","within","unresolved","unresolvedWithin","unresolvedAuction",
            "distinct","pending")
    counts={key:sum(group[key] for v in results.values() for group in v["asIssued"].values()) for key in fields}
    if (counts["elapsed"]!=740 or counts["approved"]!=615 or counts["unresolved"]!=125 or
            counts["pending"]+counts["elapsed"]!=len(entries)*len(FUNDS)*3):
        raise ValueError("Incorrect session mapping")
    return {**summary("daily",results,DAYS),"issues":ISSUES,"coverage":counts,"agreement":secondary(inputs)}


def secondary(inputs):
    # No writes and no network. Pass only the five series through a private pipe.
    script=Path(__file__).with_name("verify-trading-sources.ts")
    completed=subprocess.run(["node","--experimental-strip-types",str(script),"--private-pipe"],
                             input=json.dumps(inputs,default=float).encode(), capture_output=True,
                             timeout=90,check=False)
    if completed.returncode or len(completed.stdout)>32000:
        raise ValueError("Secondary controls failed. Check the original private records.")
    doc=json.loads(completed.stdout)
    if (doc["dates"]!=28 or doc["settlements"]!=0 or doc["training"] is not False or
            tuple(r["fund"] for r in doc["results"])!=FUNDS):
        raise ValueError("Unverified fund coverage")
    return doc

def summary(method,reports,dates):
    return {"method":method, "scope":"private_file_review", "source":"trading-commodity.com","protocol":PIN,
            "from":dates[0],"through":dates[-1],"byFund":reports,"settlements":0,"trained":False}


if __name__=="__main__":
    if sys.argv[1:] not in (["intraday"],["daily"]):
        raise SystemExit("Expected intraday or daily")
    reader=review_minutes if sys.argv[1]=="intraday" else review_daily
    print(json.dumps(reader(),indent=2))
