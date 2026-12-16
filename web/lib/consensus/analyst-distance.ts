import { publicDate } from "../public-normalization.ts";
import { exchangeSession, exchangeSessions, hasReviewedCalendarRange } from "./exchange-calendar.ts";
import { disclosureFunds, type DisclosureFund } from "./fund-current-reports.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { newYorkDate } from "./time.ts";
import type { Signal } from "./types.ts";

export const targetCsv = "https://dalsnafin.com/analysts/data.csv";
export const targetMethod = "https://dalsnafin.com/analysts/methodology#download";
export const distanceId = (fund: DisclosureFund) => "analyst-target-distance-" + fund.toLowerCase();
export const isDistance = (s: Signal) => s.id.startsWith("analyst-target-distance-");
const day = 86_400_000;
const shift = (d: string, n: number) => new Date(Date.parse(d) + day*n).toISOString().slice(0, 10);

// A late price cannot select a different week. A Friday holiday moves
// the final comparison day back by a session, never into the new week.
export function distanceWindow(at: string) {
  if (!rangeInstant(at)) return null;
  const date = newYorkDate(at);
  const monday = shift(date, -((new Date(date).getUTCDay()+6)%7));
  if (!hasReviewedCalendarRange(shift(monday,-145),shift(monday,4))) return null;
  const current = exchangeSessions(monday,shift(monday,4));
  const days = exchangeSessions(shift(monday,-145),shift(monday,-3)).slice(-84);
  if (!current.length || days.length !== 84 || days[83] < shift(monday,-7)) return null;
  const expires = exchangeSession(current.at(-1)!)!.closeAt;
  return at < expires ? { monday, days, from: days[0], through: days[83], expires } : null;
}

export type AnalystDistance = {
  fund: DisclosureFund; holdings: string; latest: string; firms: number; pairs: number;
  wider: number; narrower: number; tied: number; checkedAt: string; proof: string;
};

export function distanceSignal(row: AnalystDistance): Signal {
  const {fund, holdings, latest, firms, pairs, wider, narrower, tied, checkedAt, proof} = row;
  const companies = wider+narrower+tied;
  const w = distanceWindow(checkedAt);
  if (!w || !disclosureFunds.includes(fund) || !holdings || publicDate(holdings) !== holdings ||
      holdings >= w.through || Date.parse(newYorkDate(checkedAt))-Date.parse(holdings)>155*day ||
      !w.days.includes(latest) || latest === w.from ||
      ![firms, pairs, wider, narrower, tied].every(n=>Number.isSafeInteger(n) && n>=0) ||
      companies < 5 || companies > 5000 || firms < 3 || pairs < Math.max(companies, firms) ||
      pairs > Math.min(25_000, firms*companies) || !/^[a-f0-9]{64}$/.test(proof) || /^0+$/.test(proof))
    throw Error("Invalid matched analyst comparison");
  return {
    id:distanceId(fund), family:"analysts", instruments:[fund], directionalInstruments:[], status:"available",
    title:fund+" · Analyst targets relative to prices", shortLabel:"Targets vs. closes",
    summary:"Across "+companies+" companies in "+fund+"’s reported holdings, the target relative to the share price rose for "+
      wider+", fell for "+narrower+" and had no net change for "+tied+". The latest paired report was dated "+latest+".",
    methodology:"For each firm and company, compare its last two reported one-year targets in the 84 sessions from "+
      w.from+" to "+w.through+". Divide each target by that day’s closing price. Count each firm once per company, then each company once.",
    limitation:"A price drop alone can widen the gap. Firms may change analysts. The sample covers part of the portfolio reported on "+
      holdings+". It carries no forecast weight.",
    unit:"companies", scores:{daily:null,weekly:null,monthly:null}, staleAfterDays:(Date.parse(w.expires)-Date.parse(w.through)-1)/day,
    series:[{date:w.through,value:wider-narrower}],
    metrics:[
      {label:"Wider",value:wider,unit:"companies",date:w.through},
      {label:"Narrower",value:narrower,unit:"companies",date:w.through},
      {label:"No net change",value:tied,unit:"companies",date:w.through},
      {label:"Research firms",value:firms,unit:"firms",date:latest},
      {label:"Matched reports",value:pairs,unit:"pairs",date:latest},
      {label:"Holdings in sample",value:companies,unit:"companies",date:holdings},
    ],
    source:{
      name:"Dalsna Finance · Analyst targets",url:targetMethod,observedAt:w.through,releasedAt:null,
      retrievedAt:checkedAt,sha256:proof,frequency:"Weekly",
      attribution:"Dalsna Finance (dalsnafin.com), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). "+
        "The Daily Consensus matched and aggregated targets using Market History closing prices and SEC holdings.",
      usage:"The end of the weekly window can follow the last matched report. The data reflect the copy checked for this edition.",
    },
  };
}

export function validateDistance(signals: Signal[], cutoff:string, issuedAt:string) {
  const samples = signals.filter(isDistance);
  if (!samples.length) return;
  const w = distanceWindow(cutoff);
  if (!w || !rangeInstant(issuedAt) || issuedAt < cutoff || issuedAt >= w.expires ||
      new Set(samples.map(x=>x.id)).size !== samples.length)
    throw Error("Invalid weekly analyst window or duplicate fund");
  for (const s of samples) {
    const [up,down,tie,houses,paired,basket] = s.metrics;
    const {retrievedAt,sha256} = s.source;
    if (!basket || !sha256 || retrievedAt > cutoff || distanceWindow(retrievedAt)?.through !== w.through ||
        Date.parse(newYorkDate(issuedAt))-Date.parse(basket.date)>155*day)
      throw Error("Expired analyst comparison");
    const rebuilt = distanceSignal({fund:s.instruments[0] as DisclosureFund,holdings:basket.date,
      latest:houses.date,firms:houses.value,pairs:paired.value,wider:up.value,narrower:down.value,tied:tie.value,
      checkedAt:retrievedAt,proof:sha256});
    if (JSON.stringify(rebuilt)!==JSON.stringify(s)) throw Error("Changed analyst comparison");
  }
}
