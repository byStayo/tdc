import {execFile} from "node:child_process";
import {lstat} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual, promisify} from "node:util";
import {exchangeSession} from "./exchange-calendar.ts";
import {FIRST_RATE_LOCAL_REPLAY_MS, FIRST_RATE_SYMBOLS} from "./firstrate-technicals.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {sessionSignal} from "./session-signals.ts";
import {nextPremarketOpen} from "./tlt-premarket-signal.ts";
import type {Signal} from "./types.ts";

const prefix = "fr-observed-premarket-";
const run = promisify(execFile);
const decoder = fileURLToPath(new URL("../../scripts/first_rate_recorded.py",import.meta.url));
type Fund = typeof FIRST_RATE_SYMBOLS[number];
type Reading = {vintageAt:string;retrievedAt:string;sha256:string;values:number[]};
const covered = (rows:Signal[],fund:Fund) => rows.some(s=>s.status==="available" &&
  (s.id==="mh-session-premarket-"+fund || s.id==="firstrate-premarket-"+fund));
const has = (s:Signal) => s.id.startsWith(prefix);

/** This fallback never supplies the missing 04:00 price or enters the fixed-window comparison. */
export function observedFirstRate(fund:Fund,day:string,reading:Reading,cutoff:string):Signal {
  const clock=exchangeSession(day);
  const {vintageAt,retrievedAt,sha256,values}=reading;
  if (!FIRST_RATE_SYMBOLS.includes(fund) || !clock || priorRegularDay(cutoff)!==day ||
      !rangeInstant(vintageAt) || vintageAt<clock.closeAt || vintageAt>retrievedAt ||
      values[1]<=240 || values[2]!==569 || Math.floor(values[1]/5)===Math.floor(values[2]/5))
    throw Error("Invalid recorded premarket interval");
  const s=sessionSignal("premarket",fund,day,retrievedAt,sha256,cutoff,values);
  return {...s,id:prefix+fund, title:fund+" · First recorded premarket trade",shortLabel:"Recorded premarket change",
    source:{...s.source,name:"FirstRate Data",url:"https://firstratedata.com/i/etf/"+fund,vintageAt,
      attribution:"FirstRate Data. Recorded trading intervals calculated by The Daily Consensus.",
      usage:"Attributed aggregate research only. Original files remain private."},
    methodology:"Compare the first recorded opening price after 4 a.m. with the close of the 9:29 a.m. bar. Check every reported minute against the five-minute file, including volume.",
    limitation:"There was no 4 a.m. bar. This shorter interval stays outside the fixed-window comparison and carries no forecast vote."};
}

async function read(root:string, fund:Fund, day:string, cutoff:string) {
  const file=join(root,".consensus/private-firstrate/captures",day,"sample-"+fund+".json");
  try {await lstat(file);} catch (e) {
    if ((e as NodeJS.ErrnoException).code==="ENOENT") return null;
    throw e;
  }
  const {stdout}=await run("python3",["-B",decoder,fund,day,exchangeSession(day)!.closeAt],
    {cwd:root,timeout:FIRST_RATE_LOCAL_REPLAY_MS,maxBuffer:2000});
  const result:Reading|null=JSON.parse(stdout);
  return result ? observedFirstRate(fund,day,result,cutoff) : null;
}

export async function replaceObservedFirstRate(root:string,signals:Signal[],cutoff:string,refresh:boolean,warn:(fund:Fund)=>void) {
  if (!refresh && !signals.some(has)) return signals;
  const next=signals.filter(s=>!has(s));
  const day=priorRegularDay(cutoff);
  if (cutoff>=nextPremarketOpen(day)) return next;
  for (const fund of FIRST_RATE_SYMBOLS) {
    if (covered(next,fund) || (!refresh && !signals.some(r=>r.id===prefix+fund))) continue;
    try {
      const row=await read(root,fund,day,cutoff);
      if (row) next.push(row);
    } catch {warn(fund);}
  }
  return next;
}

export function validateObservedFirstRate(signals:Signal[],cutoff:string,issuedAt:string) {
  const seen=new Set<string>();
  for (const s of signals.filter(has)) {
    const fund=s.id.slice(prefix.length) as Fund, day=s.metrics[0]?.date;
    const reading={vintageAt:s.source.vintageAt!,retrievedAt:s.source.retrievedAt,sha256:s.source.sha256!,
      values:s.metrics.map(m=>m.value)};
    if (day!==priorRegularDay(cutoff) || seen.has(fund) || covered(signals,fund) || !rangeInstant(issuedAt) || issuedAt<cutoff ||
        issuedAt>=nextPremarketOpen(day) || !isDeepStrictEqual(s,observedFirstRate(fund,day,reading,cutoff)))
      throw Error("Conflicting or expired recorded premarket change");
    seen.add(fund);
  }
}

export async function verifyObservedFirstRate(root:string,signals:Signal[],cutoff:string) {
  for (const row of signals.filter(has)) {
    const current=await read(root,row.id.slice(prefix.length) as Fund,priorRegularDay(cutoff),cutoff);
    if (!isDeepStrictEqual(row,current)) throw Error("Recorded premarket change differs from its original");
  }
}
