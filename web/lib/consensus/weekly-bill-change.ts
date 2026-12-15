/** For billed terms, compare the current share and offering to four prior sales of the same tenor. */
import { publicDate } from "../public-normalization.ts";

export const terms = ["4-Week", "6-Week", "8-Week", "13-Week", "17-Week", "26-Week"];
export type WeeklyAward = { date:string; term:string; offered:number; issued:number; retail:number };
function check(ok:unknown,reason:string):asserts ok {
  if (!ok) throw Error("Bill auction: "+reason);
}
const day = 86400000;
const mean = (v:number[]) => v.reduce((a,b) => a+b,0)/v.length;

export function weeklyChange(auctions: WeeklyAward[]) {
  check(auctions.length === 5, "need the current and previous four sales");
  const last = auctions[4];
  for (const [i, r] of auctions.entries()) {
    const gap = i && (Date.parse(r.date) - Date.parse(auctions[i-1].date))/day;
    check(terms.includes(last.term) && r.term === last.term && publicDate(r.date) === r.date && (!i || gap >= 6 && gap <= 8) &&
      [r.offered, r.issued, r.retail].every(v=>Number.isSafeInteger(v) && v>0) && r.issued >= r.retail, "weekly sequence");
  }
  const change = (fn:(a:WeeklyAward) => number) => Math.log(fn(last)) - mean(auctions.slice(0,4).map(b => Math.log(fn(b))));
  return { participation:change(r => r.retail/r.issued), supply:change(r => r.offered) };
}
