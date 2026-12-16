/** CTA Tape B diagnostics for the three Arca ETFs. A late report can
 * refer to more than the previous trading session. No prices or labels. */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { correctionFile, privateBytes } from "./cta-correction-source.ts";
import { CTA_REFERENCE_SYMBOLS, ctaAuctionFlag, ctaPriorReportsForSession, type parseCtaCorrectionReport } from "./cta-reference.ts";
import { exchangeSession, trailingExchangeSessions } from "./exchange-calendar.ts";
import { digest } from "./history.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { newYorkDate } from "./time.ts";

const start = "2026-11-03";
type Report = ReturnType<typeof parseCtaCorrectionReport>;
type Mode = "offline" | "latest" | "fill";

// CTS Pillar, pp. 82–85. One NO takes precedence over a conditional Z
// (out of sequence). The CSV reader trims edge spaces, but internal
// category positions still matter. Reject unknowns, impossible pairs,
// official marks and any leg without an explicit price exclusion.
function volumeCode(raw:string) {
  if(raw.length>4 || !/[BCHIRTUV7]/.test(raw) || /7U/.test(raw))return false;
  const code=raw.trim();
  for(let offset=0;offset<=4-code.length;offset++){
    const fields=(" ".repeat(offset)+code).padEnd(4);
    if(/^[ CR][ 7][ TUZ][ BHIV]$/.test(fields))return true;
  }
  return false;
}
function onlyVolume(row:Report["rows"][number]) {
  return volumeCode(row.condition) &&
    (row.correctedTradeAt ? volumeCode(row.originalCondition) : row.originalCondition==="");
}

export function priorSessionMap(report:Report) {
  if (report.kind!=="PRIORDAY" || !exchangeSession(report.reportDate)) throw Error("Expected a prior-day report");
  type Counts = {fund:typeof CTA_REFERENCE_SYMBOLS[number]; reports:number; regularHours:number; auctionFlags:number; changes:number; flagged:number; volumeOnly:number};
  const dates=new Map<string, Map<Counts["fund"],Counts>>();
  for (const row of report.rows) {
    if (!row.priorTradeAt || !CTA_REFERENCE_SYMBOLS.includes(row.symbol)) throw Error("Missing prior trade identity");
    const tradeDays=new Set([newYorkDate(row.priorTradeAt)]);
    if (row.correctedTradeAt) tradeDays.add(newYorkDate(row.correctedTradeAt));
    // An official mark or auction condition can be reported outside the
    // session. Review either side of a correction even when its time moved.
    const auction=ctaAuctionFlag(row);
    for (const day of tradeDays) {
      if(day>=report.reportDate) throw Error("Prior time must precede report date");
      let funds=dates.get(day);
      if(!funds) { funds=new Map(); dates.set(day,funds); }
      const group=funds.get(row.symbol)??{fund:row.symbol,reports:0,regularHours:0,auctionFlags:0,changes:0,flagged:0,volumeOnly:0};
      const bounds=day<start ? null : exchangeSession(day);
      let flagged=day>=start && (!bounds||auction);
      if (bounds) {
        const matches=ctaPriorReportsForSession([row],bounds);
        if (matches.length!==1) throw Error("Inconsistent CTA trade date");
        group.regularHours+=Number(matches[0].core);
        flagged ||= matches[0].core;
      }
      if(flagged){
        group.flagged++;
        if(onlyVolume(row))group.volumeOnly++;
      }
      group.reports++;
      group.auctionFlags+=Number(auction);
      group.changes+=Number(!!row.action || !!row.correctedTradeAt);
      funds.set(row.symbol,group);
    }
  }
  const days=[...dates.keys()].sort().map(day=>{
    const status=day<start ? "before_archive" : exchangeSession(day) ? "checked" : "calendar_review";
    const funds=CTA_REFERENCE_SYMBOLS.flatMap(s=>dates.get(day)!.get(s)??[]);
    return {day,status,funds};
  });
  return {date:report.reportDate, messages:report.rows.length, days};
}

function datesThrough(through:string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(through) || through<=start || !exchangeSession(through) ||
      through>priorRegularDay(new Date().toISOString())) throw Error("Only prior completed CTA reports are available");
  const dates=trailingExchangeSessions(start,through).filter(day=>day>start).slice(-28);
  if(dates.at(-1)!==through) throw Error("Unverified CTA date range");
  return dates;
}

export async function reviewCtaWindow(root:string, mode:Mode="offline",
  through=priorRegularDay(new Date().toISOString()), request:typeof fetch=fetch) {
  const dates=datesThrough(through).slice(mode==="latest"?-1:0);
  if (!["offline","latest","fill"].includes(mode) ||
      (mode==="latest" && through!==priorRegularDay(new Date().toISOString()))) throw Error("Unexpected CTA intake");
  const dir=join(root,".consensus/private-cta-corrections");
  if (mode!=="offline") await durableDirectory(dir,0o700);
  const info=await lstat(dir);
  if (!info.isDirectory() || (info.mode & 0o077) || (process.getuid && info.uid!==process.getuid()))
    throw Error("Invalid CTA evidence directory");
  const missing:string[]=[], reports:ReturnType<typeof priorSessionMap>[]=[], sources:string[]=[];
  const failed:string[]=[], reasons:Record<string,string>={};
  let requests=0, stop=false;
  for(const day of dates) {
    const name=join(dir,day.replaceAll("-","")+"-PRIORDAY");
    try {
      const pin=await privateBytes(name+".json",4096);
      const exists=async(path:string)=>lstat(path).then(()=>true).catch(error=>{
        if (error.code==="ENOENT") return false;
        throw error;
      });
      const present=await exists(name+".csv") || await exists(name+".csv.gz");
      const allow = mode==="fill" || (mode==="latest" && day===through);
      if (pin && !present) throw Error("Missing sealed original");
      if (!present && (!allow || stop)) {missing.push(day);continue;}
      if (!pin && !allow) {missing.push(day);continue;}
      const report=await correctionFile(dir,day,"PRIORDAY",async(url,init)=>{
        if (!allow || pin || present || stop || requests>=(mode==="latest"?1:dates.length))
          throw Error("Unplanned CTA request");
        if(requests++) await pause(1100);
        const signal=AbortSignal.timeout(mode==="latest"?24_000:150_000);
        return request(url,{...init,signal:init?.signal?AbortSignal.any([init.signal,signal]):signal});
      });
      const seal={source:report.source,date:day,sha256:report.sha256};
      const result=priorSessionMap(report);
      if (!pin) await durableJSON(name+".json",seal,true);
      reports.push(result);
      sources.push(report.sha256);
    } catch (error) {
      failed.push(day);
      const reason = error instanceof Error ? error.message : "";
      reasons[day] = /^(?:Missing sealed original|CTA original changed|Source (?:connection failed|HTTP \d+)|Unbounded or partial prior-day response|Not enough headroom for an archive|Compressed CTA original exceeds storage limit|Invalid CTA correction field count|Invalid CTA correction symbol|Incomplete prior-day archive|CTA row count differs|Unexpected prior-day schema|Invalid CTA original trade time|Prior-day CTA trade must precede its report date|Duplicate target CTA correction record)$/.test(reason) ? reason : "Check original report";
      stop=true; // no retry or further downloads after an integrity or transport failure
    }
  }
  const affected=reports.flatMap(r=>r.days.flatMap(d=>d.status==="calendar_review" ||
    (d.status==="checked" && d.funds.some(f=>f.regularHours || f.auctionFlags))
    ? [{reported:r.date,...d}] : []));
  const messages=reports.reduce((n,r)=>n+r.messages,0);
  const status=failed.length || affected.length ? "review" : missing.length ? "incomplete" : "checked";
  // A correction can move a trade across sessions. Count it once per
  // affected date, keeping the original affected list and exit status.
  const counts=affected.flatMap(d=>d.funds);
  const flagged=counts.reduce((n,f)=>n+f.flagged,0);
  const volumeOnly=counts.reduce((n,f)=>n+f.volumeOnly,0);
  return {status,conditionChecks:{flagged,volumeOnly,inspect:flagged-volumeOnly},through,from:dates[0],expected:dates.length,checked:reports.length,requests,messages,
    missing,failed,reasons,affected,sourceHash:digest(sources),reports,settlements:0};
}
