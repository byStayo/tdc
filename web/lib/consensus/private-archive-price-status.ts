import { resolve } from "node:path";
import type { ArchiveCoverage } from "./archive-price-coverage.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { digest } from "./history.ts";
import { RANGE_FUNDS, rangeInstant } from "./regular-session-range.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { HORIZONS } from "./types.ts";

type Stamp={sha256:string;checkedAt:string};
type Report={method:string;coverage:ArchiveCoverage};
type Counts=ArchiveCoverage["rows"][number]["targets"];
const count=(n:number,limit:number)=>Number.isSafeInteger(n) && n>=0 && n<=limit;
function valid(c:Counts) {
  return c && count(c.approved,c.elapsed) && count(c.sameDirection,c.elapsed) && count(c.within,c.sameDirection) &&
    c.unresolved===c.elapsed-c.approved && count(c.unresolvedWithin,Math.min(c.within,c.unresolved)) &&
    c.within-c.unresolvedWithin<=c.approved && count(c.unresolvedAuction,c.unresolved);
}

// Expose only recomputed counts. The source report stays on the publishing host.
export function archivePriceSummary(r:Report, stamp:Stamp, asOf:string) {
  const t=r.coverage;
  if (!rangeInstant(asOf) || !rangeInstant(stamp.checkedAt) || stamp.checkedAt>asOf ||
      r.method!=="archive-regular-price-review-v1" || stamp.sha256!==digest(r) ||
      t.from!=="2026-11-03" || t.through!=="2026-12-11" || stamp.checkedAt<=exchangeSession(t.through)!.closeAt ||
      t.settlementsAdded!==0 || t.training!==false || !count(t.editions,100000) || t.editions===0 ||
      !Array.isArray(t.rows) || t.rows.length!==15) throw Error("Unverified archive price comparison");
  const cells=t.rows.map(({fund,horizon,targets:a,distinct:b,open},i)=>{
    if (fund!==RANGE_FUNDS[Math.floor(i/3)] || horizon!==HORIZONS[i%3] ||
        !count(open,t.editions) || !count(a.elapsed,t.editions) || a.elapsed+open!==t.editions ||
        !count(b.elapsed,Math.min(a.elapsed,28)) || !valid(a) || !valid(b) ||
        b.within>a.within || b.approved>a.approved || b.sameDirection>a.sameDirection ||
        b.unresolved>a.unresolved || b.unresolvedWithin>a.unresolvedWithin || b.unresolvedAuction>a.unresolvedAuction)
      throw Error("Invalid archived cohort counts");
    return {fund,horizon,elapsed:a.elapsed,approved:a.approved,unresolved:a.unresolved,
      within:a.within,unresolvedWithin:a.unresolvedWithin,auction:a.unresolvedAuction,
      agree:a.sameDirection,distinct:b.elapsed,distinctWithin:b.within};
  });
  const sum=(key:Exclude<keyof typeof cells[number],"fund"|"horizon">)=>cells.reduce((v,c)=>v+c[key],0);
  const totals={elapsed:sum("elapsed"),open:15*t.editions-sum("elapsed"),settled:sum("approved"),
    agree:sum("agree"),within:sum("within"),unresolvedWithin:sum("unresolvedWithin"),
    unresolvedAuction:sum("auction"),distinct:sum("distinct"),distinctWithin:sum("distinctWithin")};
  if (digest(totals)!==digest(t.totals)) throw Error("Inconsistent aggregate comparison");
  return {through:t.through,editions:t.editions,totals,cells};
}

export async function privateArchivePriceStatus(root:string,asOf:string) {
  const dir=resolve(root,".consensus/private-research/archive-prices-v1");
  const saved=await readResearchReceipt<Stamp>(resolve(dir,"verified.json"));
  if (!saved) return null;
  if (!/^[0-9a-f]{64}$/.test(saved.sha256)) throw Error("Unknown archive comparison reference");
  const doc=await readResearchReceipt<Report>(resolve(dir,saved.sha256+".json"));
  if (!doc) throw Error("Reviewed archive comparison is missing");
  return archivePriceSummary(doc,saved,asOf);
}
