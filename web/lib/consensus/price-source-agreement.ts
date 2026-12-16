import { createHash } from "node:crypto";
import { type CashDistribution } from "./corporate-adjustment.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { compareHoldingPeriods } from "./holding-periods.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { parseSentiSenseEod } from "./sentisense-eod.ts";
import { newYorkDate } from "./time.ts";

type Bar = {session: string; open: number; close: number};
export type ChartReceipt = {path: string; retrievedAt: string; sha256: string};
type Tape = {regular: Bar[]; split: Bar[]; chart: Bar[]; summary: Bar[]};
type Closes = {symbol: "QQQ"|"TLT"; from: string; through: string;
  rows: {session:string; price:number; earlyClose:boolean}[]; shortVolumeMatched: boolean};
const bp = (x:number,y:number) => Math.abs(x/y - 1)*10000;
const sign = (bar:Bar) => Math.sign(bar.close - bar.open);
const same = (a:Bar,b:Bar) => a.open===b.open && a.close===b.close;

export function decodeChartReceipt(
  fund:RangeFund, receipt:ChartReceipt, bytes:Buffer, sessions:string[], cutoff:string,
) {
  if (!RANGE_FUNDS.includes(fund) || !rangeInstant(cutoff) || !rangeInstant(receipt.retrievedAt) ||
      receipt.retrievedAt > cutoff || receipt.path !== `stocks/chart?ticker=${fund}&timeframe=1Y` ||
      !bytes.length || bytes.length>2000000 || createHash("sha256").update(bytes).digest("hex")!==receipt.sha256)
    throw Error("Unverified chart source or capture date for "+fund);
  const original = JSON.parse(new TextDecoder("utf8",{fatal:true}).decode(bytes));
  return parseSentiSenseEod(original,sessions,newYorkDate(receipt.retrievedAt)).bars;
}

// Private source diagnostics. Two daily feeds can both use a consolidated sale.
// Agreement between them cannot authenticate a listing auction or confer rights.
// Emit only date-level exceptions and counts. Never emit a return or a target.
export function compareSourceAgreement(
  fund:RangeFund, days:string[], tape:Tape, cash:CashDistribution[], listing:Closes|null,
) {
  if (!RANGE_FUNDS.includes(fund) || days.length!==21 ||
      days.join()!==exchangeSessions(days[0],days.at(-1)!).join())
    throw Error("Expected 21 complete sessions for a single ETF");
  const clocks = days.map(d=>exchangeSession(d)!);
  const early = clocks.filter(c=>Date.parse(c.closeAt)-Date.parse(c.openAt)<390*60000).map(c=>c.session);
  const isNasdaq = fund==="QQQ" || fund==="TLT";
  if (isNasdaq !== !!listing || (listing && (listing.symbol!==fund || !days.includes(listing.from) ||
      listing.through!==days.at(-1) || typeof listing.shortVolumeMatched!=="boolean" ||
      listing.rows.length!==days.length-days.indexOf(listing.from) ||
      listing.rows.some((r,i)=>r.session!==days[days.indexOf(listing.from)+i] ||
        r.earlyClose!==early.includes(r.session) || !Number.isFinite(r.price) || r.price<=0) ||
      early.some(day=>!listing.rows.some(r=>r.session===day)))))
    throw Error("Missing or mismatched Nasdaq closing executions");
  const stamped = (bars:Bar[]) => {
    if (!Array.isArray(bars) || bars.length!==days.length || bars.some((bar,i)=>
        bar?.session!==days[i] || ![bar.open,bar.close].every(v=>Number.isFinite(v) && v>0)))
      throw Error("Incomplete or invalid ETF observations");
    return bars.map(({open,close},i)=>({...clocks[i],open,close}));
  };
  const a=stamped(tape.regular), b=stamped(tape.split), c=stamped(tape.chart), d=stamped(tape.summary);
  const payments = cash.map(({session,amount},i)=>{
    const pos=days.indexOf(session);
    if (pos<1 || (i && cash[i-1].session>=session) || !Number.isFinite(amount) || amount<=0)
      throw Error("Cash checks require a unique, ordered ex-date with a preceding session");
    const prior=pos-1, closes=[a,b,c,d].map(rows=>rows[prior].close);
    if (amount>=Math.min(...closes)) throw Error("Cash event is larger than the preceding close");
    return {session, basisMatches:same(a[prior],b[prior]) && same(c[prior],d[prior]) &&
      Math.max(...closes)-Math.min(...closes)<amount/2};
  });
  const pairs=days.map((session,i)=>{
    const faults:string[]=[];
    if(!same(a[i],b[i])) faults.push("regular_split_mismatch");
    if(c[i].open!==d[i].open) faults.push("daily_open_mismatch");
    if(c[i].close!==d[i].close) faults.push("daily_close_mismatch");
    if([c,d].some(rows=>bp(rows[i].open,a[i].open)>3)) faults.push("open_limit");
    if([c,d].some(rows=>bp(rows[i].close,a[i].close)>15)) faults.push("close_limit");
    if([b,c,d].some(rows=>sign(rows[i])!==sign(a[i]))) faults.push("direction_mismatch");
    if(payments.some(x=>x.session===session && !x.basisMatches)) faults.push("cash_basis");
    const cross=listing?.rows.find(r=>r.session===session);
    if(cross && (cross.price!==c[i].close || cross.price!==d[i].close)) faults.push("closing_execution");
    return {session,faults};
  });
  const first=compareHoldingPeriods(days,a,c,cash), second=compareHoldingPeriods(days,a,d,cash);
  function score(horizon:"weekly"|"monthly"){
    const windows=first.filter(r=>r.horizon===horizon);
    const other=second.filter(r=>r.horizon===horizon);
    const n=horizon==="weekly"?17:1;
    if(windows.length!==n || other.length!==n)throw Error("Incomplete price review period");
    let sameDirection=0, withinLimits=0;
    for (const [i,w] of windows.entries()){
      const y=other[i];
      if(w.from!==y.from || w.through!==y.through || w.vendorDirection!==y.vendorDirection)
        throw Error("Unaligned price windows");
      if(w.vendorDirection!==w.referenceDirection || w.vendorDirection!==y.referenceDirection)continue;
      sameDirection++;
      if (w.cashBasisVerified && y.cashBasisVerified &&
          !pairs.some(p=>p.session>=w.from && p.session<=w.through && p.faults.length))withinLimits++;
    }
    return {checked:n,sameDirection,withinLimits};
  }
  const matches=(fault:string)=>pairs.filter(p=>!p.faults.includes(fault)).length;
  return {
    fund, sessions:days.length, regularSplitEqual:matches("regular_split_mismatch"),
    equalDailyOpens:matches("daily_open_mismatch"),equalDailyCloses:matches("daily_close_mismatch"),
    alignedDirections:matches("direction_mismatch"),withinLimits:pairs.filter(p=>!p.faults.length).length,
    exceptions:pairs.filter(p=>p.faults.length), payments,
    weekly:score("weekly"),monthly:score("monthly"),
    listing:listing ? {checked:listing.rows.length,matched:listing.rows.length-(days.length-matches("closing_execution")),
      shortVolumeMatched:listing.shortVolumeMatched,openingExecutionsVerified:0,earlySessions:early,
      regularCloseDiffersOnEarlyDays:early.filter(day=>a[days.indexOf(day)].close!==listing.rows.find(r=>r.session===day)!.price)} : null,
    settlements:0, eligibleForTraining:false,
  };
}
