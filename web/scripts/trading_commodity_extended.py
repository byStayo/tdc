"""Private one-time comparison for the 30-day extended-hours file. No predictions or prices are output."""
from datetime import datetime, timedelta, timezone
from io import StringIO
from itertools import groupby
import csv
from decimal import Decimal
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from first_rate_recorded import FR, NY, first_rate_sessions
from private_source_comparison import BASE, DAYS, source_controls
import trading_commodity_files as prior
from trading_commodity_files import KEYS, rows
from trading_commodity_source import STORE, FUNDS, capture_review, extract, private, read_file, source

PIN = "e759bb2add8b5ee081cf8a19c93126a04eeb5c32d30c5e738195b6f5bae9f0d9"
TODAY, THROUGH, EARLY = "2026-12-15", "2026-12-14", "2026-11-27"
SESSIONS = DAYS[-19:] + [THROUGH]
SAMPLE_DAYS = (EARLY, "2026-12-11")


def instant(s):
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", s):
        raise ValueError("Unexpected extended-hours receipt time")
    stamp = datetime.fromisoformat(s[:-1] + "+00:00")
    if stamp.astimezone(NY).date().isoformat() != TODAY or stamp > datetime.now(timezone.utc):
        raise ValueError("Incorrect delivery date")
    return stamp


def original(folder, fund):
    if fund not in FUNDS:
        raise ValueError("Unknown fund")
    attempt, manifest, path = (folder / (fund + suffix) for suffix in (".attempt", ".json", ".csv"))
    if not os.path.lexists(attempt):
        if os.path.lexists(path) or os.path.lexists(manifest):
            raise ValueError("Unknown collection attempt")
        return "not_attempted"
    start = read_file(attempt).decode()
    first = instant(start)
    if not os.path.lexists(path) and not os.path.lexists(manifest):
        return "no_file"
    record = json.loads(read_file(manifest))
    end = instant(record["retrieved"])
    raw = FR["owner_read"](path, 9_000_000)
    if (set(record) != KEYS or record["stamp"] != start or record["fund"] != fund or
            record["url"] != source(fund) or record["timeframe"] != "1m" or record["days"] != 30 or
            record["extended"] is not True or not first <= end <= first + timedelta(minutes=3) or
            record["bytes"] != len(raw) or record["sha256"] != sha256(raw).hexdigest() or
            record["file"] != fund + "_1m_30d.csv"):
        raise ValueError("Unknown extended-hours source, settings or file")
    return raw, end, record["sha256"]


def exclude_evening_repeats(raw, end):
    """Both copies of a repeated final evening minute are out of scope.
    Never pick a preferred print. The original and its digest remain unchanged."""
    table = csv.reader(StringIO(raw.decode("utf-8-sig")), strict=True)
    header = next(table,None)
    if header != ["datetime_et","open","high","low","close","volume"]:
        raise ValueError("Invalid extended-hours columns")
    stream = StringIO()
    output = csv.writer(stream)
    output.writerow(header)
    exceptions = []
    previous = ""
    through = end.astimezone(NY).strftime("%Y-%m-%d %H:%M")
    for stamp, group in groupby(table, key=lambda row: row[0] if row else ""):
        block = list(group)
        if stamp <= previous or (exceptions and exceptions[-1]["minute"][:10] == stamp[:10]):
            raise ValueError("Unordered or repeated interior minute")
        previous = stamp
        if len(block)==1:
            output.writerow(block[0])
            continue
        if (len(block) != 2 or stamp[:10] not in SESSIONS + [TODAY] or stamp > through or
                not "19:00" <= stamp[11:] < "20:00"):
            raise ValueError("Ambiguous source minute")
        # Still require a valid clock, OHLCV and encoding on *both* lines.
        for record in block:
            segment = StringIO()
            csv.writer(segment).writerows([header, record])
            list(rows(segment.getvalue().encode(), True))
        exceptions.append({"minute": stamp, "different": block[0] != block[1]})
    return stream.getvalue().encode(), exceptions


def grid(raw, end):
    calendar = {s: {} for s in SESSIONS}
    excluded = 0
    for when, bar in rows(raw, True):
        session = when[:10]
        minute = int(when[11:13])*60 + int(when[14:16])
        if when > end.astimezone(NY).strftime("%Y-%m-%d %H:%M") or not 240 <= minute < 1200:
            raise ValueError("Out-of-session or future minute")
        if session == TODAY:
            excluded += 1
            continue
        if session not in calendar:
            raise ValueError("Unexpected extended-hours session")
        calendar[session][minute] = bar
    return calendar, excluded


def morning(tape):
    return {t: bar for t, bar in tape.items() if 240 <= t < 570 and bar[-1] > 0}


def compare_mornings(before, reference):
    exact_open = 240 in before and 240 in reference
    exact_last = 569 in before and 569 in reference
    shared = set(before) & set(reference)
    same_clock = bool(shared) and before.keys() == reference.keys()
    return dict(openEligible=exact_open, lastEligible=exact_last,
                firstObservedMatch=same_clock and before[min(before)][0] == reference[min(reference)][0],
                equalOHLC=sum(before[t][:4] == reference[t][:4] for t in shared),
                equalVolume=sum(before[t][-1] == reference[t][-1] for t in shared),
                moreVolume=sum(before[t][-1] > reference[t][-1] for t in shared),
                lessVolume=sum(before[t][-1] < reference[t][-1] for t in shared),
                openMatch=exact_open and before[240][0] == reference[240][0],
                lastMatch=exact_last and before[569][3] == reference[569][3],
                sameClock=same_clock, sameTotal=bool(shared) and
                sum(b[-1] for b in before.values()) == sum(b[-1] for b in reference.values()),
                sameBars=same_clock and before == reference, commonMinutes=len(shared),
                equalMinutes=sum(before[t] == reference[t] for t in shared))


def checked_equity(fund):
    dates = {}
    for day in SAMPLE_DAYS:
        clock = datetime.fromisoformat(day).replace(hour=13 if day == EARLY else 16, tzinfo=NY)
        packet, _ = first_rate_sessions(BASE, fund, day, clock)
        for d, bars in packet.items():
            if d not in SESSIONS:
                continue
            if d in dates and dates[d] != bars:
                raise ValueError("FirstRate revised an overlapping morning")
            dates[d] = bars
    if list(dates) != SESSIONS[:-1]:
        raise ValueError("Incomplete primary ZIP calendar")
    return dates


def versus_map(sample, profile):
    offsets = [t - 240 for t in sample]
    if not sample:
        return dict(minutes=0, matched=False, sameMove=False)
    move = 100 * (sample[max(sample)][3] / sample[min(sample)][0] - 1)
    return dict(minutes=len(sample), matched=offsets == profile["offsets"],
                sameMove=round(move, 1) == Decimal(str(profile["change"])))


def references():
    return json.loads(subprocess.check_output(["node","--experimental-strip-types","--input-type=module","-e", """
import {readPremarketMinuteOffsets,loadPriorPremarketEvidence} from "./lib/consensus/prior-premarket-evidence.ts";
const at="2026-12-14T12:55:00.000Z", rows=await loadPriorPremarketEvidence(".",at);
const summary={};
for (const r of rows) {
 if(r.status!=="observed"||r.session!=="2026-12-11")throw Error("Missing premarket witness");
 const offsets=await readPremarketMinuteOffsets(".", r.fund, r.session, at);
 if(!offsets || offsets.length!==r.activeMinutes)throw Error("Missing premarket slots");
 summary[r.fund]={offsets,change:r.changePct,sha256:r.sha256};
}
console.log(JSON.stringify(summary));
"""], cwd=BASE, timeout=35))


def regular_intervals(tapes, dates):
    """Use New York bar starts. Core trading stops before 13:00 on the short date."""
    return {(d,t):bar for d in dates for t,bar in tapes[d].items()
            if 570 <= t < (780 if d == EARLY else 960)}


def same_vendor(fund, tapes):
    """Revisions within the same product are never an independent confirmation."""
    prior.check_plan()
    raw, fingerprint, end = prior.original(fund, "intraday")
    prior.intraday(raw, end)
    recorded = {d: {} for d in SESSIONS[:-1]}
    for stamp, bar in rows(raw, True):
        if stamp[:10] in recorded:
            recorded[stamp[:10]][int(stamp[11:13])*60 + int(stamp[14:])] = bar
    regular = regular_intervals(recorded, recorded)
    extended = regular_intervals(tapes, recorded)
    shared = extended.keys() & regular.keys()
    return dict(priorOriginal=fingerprint, sameClock=regular.keys() == extended.keys(),
                commonMinutes=len(shared), equalMinutes=sum(regular[k] == extended[k] for k in shared),
                changedDates=sorted({d for d,t in extended.keys() | regular.keys()
                                     if regular.get((d,t)) != extended.get((d,t))}))


def summary(tapes, standard, controls, profile):
    pre = {date: morning(tape) for date,tape in tapes.items()}
    early = tapes[EARLY]
    result = dict(minutes=sum(map(len, pre.values())), active=sum(bool(a) for a in pre.values()),
                  exactWindow=sum(240 in a and 569 in a for a in pre.values()),
                  nonTrading=sum(t < 570 and b[-1] == 0 for v in tapes.values() for t,b in v.items()),
                  noTradeEvidence=[d for d,m in pre.items() if not m],
                  excludedAfterShortClose=sum(t >= 780 for t in early),
                  vsMap=versus_map(pre[SAMPLE_DAYS[1]],profile))
    if standard:
        paired = [compare_mornings(pre[d], s) for d,s in standard.items()]
        result["comparison"] = {k:sum(p[k] for p in paired) for k in paired[0]}
        result["differences"] = [d for d,p in zip(standard,paired) if not p["sameBars"]]
    result["throughMorning"] = {
        "reported": sum(t < 570 for t in tapes[THROUGH]),
        "positiveVolume": len(pre[THROUGH])
    }
    regular = {}
    for d in SESSIONS[:-1]:
        tape = tapes[d]
        last = 779 if d == EARLY else 959
        if 570 in tape and last in tape and tape[570][-1] and tape[last][-1]:
            regular[d] = tape[570][0], tape[last][3]
    result["regular"] = {"withBoth":len(regular),
                         "throughDayMinutes":sum(570<=t<960 and values[-1]>0 for t,values in tapes[THROUGH].items())}
    for name,pair in zip(("Kibot","MarketHistory"),controls):
        for basis,table in zip(("Raw","Split"),pair):
            result["regular"][name+basis] = sum(v == table[d] for d,v in regular.items())
            result["regular"][name+basis+"Differences"] = [d for d,v in regular.items() if v != table[d]]
    return result


def main():
    plan = Path(__file__).with_name("trading-commodity-extended.json").read_bytes()
    if len(sys.argv) != 1 or sha256(plan).hexdigest() != PIN or len(SESSIONS) != 20 or SESSIONS[0] != "2026-11-16":
        raise ValueError("Expected the pinned extended-hours test")
    folder = private(private(STORE)/("extended-"+TODAY))
    pages = capture_review(False, THROUGH)
    maps = references()
    material = {}
    controls = None
    for fund in FUNDS:
        extract(fund, pages[fund][0], SESSIONS[-15:])
        profile = maps[fund]
        standard = checked_equity(fund) if fund in FR["EQUITY_SAMPLES"] else None
        report = {}
        if standard:
            report["firstRate"] = dict(sessions=len(standard), minutes=sum(map(len, standard.values())),
                withoutBoundary=[d for d,t in standard.items() if 240 not in t or 569 not in t],
                vsMap=versus_map(standard[SAMPLE_DAYS[1]],profile))
        fetched = original(folder, fund)
        if isinstance(fetched, str):
            report["status"] = fetched
        else:
            raw, end, fingerprint = fetched
            distinct, repeats = exclude_evening_repeats(raw, end)
            tapes, excluded = grid(distinct,end)
            if controls is None:
                controls = source_controls()
            report.update(status="checked", original=fingerprint, excludedRepeatedEvenings=repeats, excludedNewDay=excluded,
                          sameVendorRegular=same_vendor(fund, tapes),
                          extended=summary(tapes,standard,controls[fund][0],profile))
        material[fund] = report
    print(json.dumps({"through":THROUGH,"funds":material}, sort_keys=True, separators=(",",":")))


if __name__ == "__main__":
    main()
