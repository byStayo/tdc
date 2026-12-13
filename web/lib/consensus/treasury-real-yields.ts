import { isDeepStrictEqual } from "node:util";
import { publicDate } from "../public-normalization.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";
import type { Signal } from "./types.ts";

export const REAL_YIELDS_ID = "treasury-real-nominal-tlt";
export const REAL_YIELDS_URL = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_real_yield_curve";

// Treasury curve dates, not equity sessions or Federal Reserve Bank dates.
// Matched both Treasury XML calendars for 2025 and 2026 to date. SIFMA US
// closures through 2027: https://www.sifma.org/resources/guidelines/holiday-schedule
// Good Friday 2026 was a half day. July 3, Columbus Day and Veterans Day closed.
const closed = new Set([
  "2025-01-01","2025-01-20","2025-02-17","2025-04-18","2025-05-26","2025-06-19",
  "2025-07-04","2025-09-01","2025-10-13","2025-11-11","2025-11-27","2025-12-25",
  "2026-01-01","2026-01-19","2026-02-16","2026-05-25","2026-06-19","2026-07-03",
  "2026-09-07","2026-10-12","2026-11-11","2026-11-26","2026-12-25",
  "2027-01-01","2027-01-18","2027-02-15","2027-03-26","2027-05-31","2027-06-18",
  "2027-07-05","2027-09-06","2027-10-11","2027-11-11","2027-11-25","2027-12-24",
]);

export function isCurveDate(date: string) {
  if (publicDate(date) !== date || date < "2025-01-01" || date > "2027-12-31")
    throw Error("Treasury curve calendar needs review");
  return new Date(date).getUTCDay() % 6 !== 0 && !closed.has(date);
}

// Fix the target independently of what the providers returned. Treasury's
// normal 6 p.m. availability time is a conservative cutoff, not a release stamp.
export function realYieldDates(at: string): string[] {
  if (!rangeInstant(at)) throw Error("Invalid Treasury curve cutoff");
  const today = newYorkDate(at);
  const deadline = newYorkTimestamp(today.replaceAll("-", "") + "T180000");
  if (!deadline || today < "2026-01-01" || today > "2027-12-31")
    throw Error("Treasury curve calendar needs review");
  const dates: string[] = [];
  for (let i = at >= deadline ? 0 : 1; i <= 14 && dates.length < 6; i++) {
    const d = new Date(Date.parse(today) - i * 86_400_000).toISOString().slice(0, 10);
    if (isCurveDate(d)) dates.unshift(d);
  }
  if (dates.length !== 6) throw Error("Incomplete Treasury calendar");
  return dates;
}

export type CurveLevels = [nominal20: number, real20: number, nominal30: number, real30: number];
const labels = ["20-year nominal", "20-year real", "30-year nominal", "30-year real"];
const describe = (bp: number) => bp === 0 ? "held steady" :
  (bp > 0 ? "rose " : "fell ") + Math.abs(bp) + (Math.abs(bp) === 1 ? " basis point" : " basis points");

export function realYieldSignal(
  first: CurveLevels, last: CurveLevels, real30: number[], boardPairs: number,
  retrievedAt: string, sha256: string, cutoff: string,
): Signal {
  const dates = realYieldDates(cutoff);
  const observedAt = dates[5];
  if (realYieldDates(retrievedAt)[5] !== observedAt || retrievedAt > cutoff ||
      !/^[a-f0-9]{64}$/.test(sha256) || first.length !== 4 || last.length !== 4 ||
      real30.length !== 6 || first[3] !== real30[0] || last[3] !== real30[5] ||
      [...first, ...last, ...real30].some(bp => !Number.isSafeInteger(bp) || Math.abs(bp) > 10000) ||
      (boardPairs !== 4 && boardPairs !== 5))
    throw Error("Invalid Treasury real yield evidence");
  const changes = last.map((v, i) => v - first[i]);
  const metrics = changes.map((value, i) => ({label:labels[i] + " change", value, unit:"bp", date:observedAt}));
  for (const i of [0, 2]) {
    metrics.push({label:(i ? "30-year" : "20-year") + " spread change",
      value:changes[i] - changes[i+1], unit:"bp", date:observedAt});
  }
  for (const [side, values] of [first, last].entries()) {
    values.forEach((bp, i) => metrics.push({
      label:labels[i] + (side ? " yield" : " starting yield"),
      value:bp / 100, unit:"%", date:side ? observedAt : dates[0],
    }));
  }
  metrics.push({label:"Dates matched to both H.15 curves",value:boardPairs,unit:"days",date:observedAt});
  return {
    id:REAL_YIELDS_ID, family:"rates", title:"Long Treasury yields and inflation compensation",
    shortLabel:"20- and 30-year yields", instruments:["TLT"], directionalInstruments:[],
    status:"available", unit:"%", staleAfterDays:5,
    series:real30.map((bp,i) => ({date:dates[i],value:bp / 100})), metrics,
    summary:`From ${dates[0]} to ${observedAt}, the 30-year nominal yield ${describe(changes[2])} and the real yield ${describe(changes[3])}. The 20-year nominal yield ${describe(changes[0])} and the real yield ${describe(changes[1])}.`,
    methodology:"Compare the two Treasury par curves over five Treasury trading days. The series shows the 30-year real yield. Each spread is the nominal yield minus the same maturity’s inflation-indexed yield. We check the earlier nominal observations against the Federal Reserve’s H.15 and match both curves on overlapping dates.",
    limitation:"The spreads reflect inflation expectations, risk premiums and liquidity. H.15 republishes Treasury data with a lag. The latest observation can precede that check.",
    source:{name:"U.S. Treasury · Nominal and real par yields", url:REAL_YIELDS_URL,
      observedAt, releasedAt:null, retrievedAt, sha256, frequency:"Treasury trading days",
      attribution:"U.S. Department of the Treasury and Federal Reserve Board H.15. Calculations by The Daily Consensus.",
      usage:"U.S. government interest rate statistics. https://www.federalreserve.gov/disclaimer.htm"},
    scores:{daily:null,weekly:null,monthly:null},
  };
}

function fromPercent(v: number) {
  const bp = Math.round(v * 100);
  if (!Number.isSafeInteger(bp) || bp / 100 !== v) throw Error("Invalid Treasury yield precision");
  return bp;
}

export function validateRealYields(signals: Signal[], cutoff: string) {
  const rows = signals.filter(s => s.id === REAL_YIELDS_ID);
  if (!rows.length) return;
  const s = rows[0];
  const {sha256,retrievedAt} = s.source;
  if (rows.length !== 1 || s.metrics.length !== 15 || !sha256)
    throw Error("Invalid Treasury real yield record");
  const levels = (start: number) => s.metrics.slice(start,start+4).map(m => fromPercent(m.value)) as CurveLevels;
  const expected = realYieldSignal(levels(6), levels(10), s.series.map(p => fromPercent(p.value)),
    s.metrics[14].value, retrievedAt, sha256, cutoff);
  if (!isDeepStrictEqual(s,expected)) throw Error("Altered Treasury real yield comparison");
}
