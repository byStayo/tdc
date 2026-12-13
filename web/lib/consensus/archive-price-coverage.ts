import { outcomeKey, outcomeWindowSessions } from "./evaluation.ts";
import { exchangeSession, exchangeSessions } from "./exchange-calendar.ts";
import { validateOutcomeIndex } from "./outcome-ledger.ts";
import { RANGE_FUNDS, rangeInstant } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import { HORIZONS, type HistoryEntry, type Horizon } from "./types.ts";
import type { comparePrivatePriceTapes } from "./december-price-review.ts";

type Source = ReturnType<typeof comparePrivatePriceTapes>;
type Window = { entry:string; approved:boolean; within:boolean; sameDirection:boolean; needsAuction:boolean };
type Issue = Pick<HistoryEntry,"id"|"engineVersion"|"issuedAt">;
const count = (rows:Window[]) => ({
  elapsed:rows.length,
  approved:rows.filter(r=>r.approved).length,
  sameDirection:rows.filter(r=>r.sameDirection).length,
  within:rows.filter(r=>r.within).length,
  unresolved:rows.filter(r=>!r.approved).length,
  unresolvedWithin:rows.filter(r=>!r.approved && r.within).length,
  unresolvedAuction:rows.filter(r=>!r.approved && r.needsAuction).length,
});

// This boundary accepts ONLY public identities and source diagnostics. Never pass prices,
// calls, model outputs or labels here. All diagnostics have to cover the same full calendar.
export function archivePriceCoverage(issues:Issue[], approved:unknown, dates:string[], sources:Source[]) {
  validateOutcomeIndex(approved);
  if (!issues.length || new Set(issues.map(e=>e.id)).size!==issues.length ||
      issues.some((e,i)=>!rangeInstant(e.issuedAt) || !/^consensus-rules-\d+\.\d+\.\d+$/.test(e.engineVersion) ||
        !/^[0-9TZ-]{20,30}$/.test(e.id) || (i>0 && issues[i-1].issuedAt>=e.issuedAt)))
    throw Error("Invalid archive sequence");
  if (dates.length<21 || dates.join()!==exchangeSessions(dates[0],dates.at(-1)!).join() ||
      newYorkDate(issues[0].issuedAt)<dates[0] || sources.length!==RANGE_FUNDS.length ||
      sources.some((s,i)=>s.fund!==RANGE_FUNDS[i] || s.checked!==dates.length ||
        s.weekly.checked!==dates.length-4 || s.monthly.checked!==dates.length-20))
    throw Error("Expected one complete comparison per fund");
  const end=dates.at(-1)!;
  const through=exchangeSession(end)!.closeAt;
  const start=newYorkDate(issues[0].issuedAt), last=newYorkDate(issues.at(-1)!.issuedAt);
  // Include future dates only to distinguish a window that has yet to mature from an
  // unreviewed calendar. No data after the last validated bar enter any comparison.
  const horizonEnd=new Date(Date.parse(last>end?last:end)+45*86400000).toISOString().slice(0,10);
  const calendar=exchangeSessions(start,horizonEnd);
  const ledger=new Map(approved.map(r=>[outcomeKey(r),r.engineVersion]));
  const rows = sources.flatMap(s=>HORIZONS.map(horizon=>{
    const completed:Window[]=[];
    let open=0;
    for (const issue of issues) {
      const key=outcomeKey({snapshotId:issue.id,instrument:s.fund,horizon});
      const published=ledger.get(key);
      if (published && published!==issue.engineVersion) throw Error("Outcome engine differs from the archive");
      ledger.delete(key);
      const days=outcomeWindowSessions(issue.issuedAt,horizon,calendar);
      if (!days.length || exchangeSession(days[0])!.openAt<=issue.issuedAt) throw Error("Unresolved outcome clock");
      const entry=days[0], exit=days.at(-1)!;
      if (exit>end) {
        if (published) throw Error("The approved index has advanced beyond this price review");
        open++;
        continue;
      }
      if (entry<dates[0] || exchangeSession(exit)!.closeAt>through) throw Error("Missing elapsed source date");
      const {within,sameDirection}=compareWindow(s,horizon,entry,exit);
      completed.push({entry,approved:!!published,within,sameDirection,
        needsAuction:days.some(d=>s.earlyCloseNeedsExecutionProof.includes(d))});
    }
    // Last edition before each open. This is independent of price differences or approval.
    const distinct=[...new Map(completed.map(r=>[r.entry,r])).values()];
    return {fund:s.fund,horizon,open,targets:count(completed),distinct:count(distinct)};
  }));
  if (ledger.size) throw Error("Settlement does not identify a reviewed edition and ETF");
  return {from:dates[0],through:end,editions:issues.length,latest:issues.at(-1)!.id,
    totals:rows.reduce((a,b)=>({
      elapsed:a.elapsed+b.targets.elapsed, open:a.open+b.open, settled:a.settled+b.targets.approved,
      agree:a.agree+b.targets.sameDirection, within:a.within+b.targets.within,
      unresolvedWithin:a.unresolvedWithin+b.targets.unresolvedWithin,
      unresolvedAuction:a.unresolvedAuction+b.targets.unresolvedAuction,
      distinct:a.distinct+b.distinct.elapsed, distinctWithin:a.distinctWithin+b.distinct.within,
    }),{elapsed:0,open:0,settled:0,agree:0,within:0,unresolvedWithin:0,unresolvedAuction:0,distinct:0,distinctWithin:0}),
    rows, settlementsAdded:0 as const, training:false as const};
}

function compareWindow(s:Source,h:Horizon,entry:string,exit:string) {
  if (h==="daily") {
    const failure=s.exceptions.find(x=>x.session===entry);
    return {within:!failure,sameDirection:!failure?.disagreement.includes("direction")};
  }
  const failure=s[h].exceptions.find(x=>x.from===entry && x.through===exit);
  return {within:!failure,sameDirection:failure?.agrees??true};
}

export type ArchiveCoverage=ReturnType<typeof archivePriceCoverage>;
