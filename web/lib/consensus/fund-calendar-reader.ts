import {allChannels,type FifteenEvidence} from "../../scripts/fifteen-calendar.ts";
import {digest} from "./history.ts";
import {walkProtocol} from "./fifteen-walk-data.ts";
import {type FundHistory} from "./fund-calendar-data.ts";
import type {FundPredictions} from "./fund-calendar-fit.ts";
import {calendarOutcomes,type scoreFund} from "./fund-calendar-score.ts";

export type CalendarScore=ReturnType<typeof scoreFund>;

/** Only aggregate scores, modeled probabilities and binary direction are
 * included in the offline reader. No prices or source-level feature values. */
export function displayDates(panel:FifteenEvidence["panel"],groups:FundHistory[],predictions:FundPredictions[]) {
  if(digest(panel)!==walkProtocol.panel||groups.length!==5||predictions.length!==5)
    throw Error("Different exclusion record");
  const days=[...panel.rows,...panel.excluded].map(d=>d.day).sort();
  const flags=days.map(day=>{
    const excluded=panel.excluded.find(d=>d.day===day);
    return {day,missing:excluded?.premarket??[],social:excluded?.social??false};
  });
  return {
    flags,
    channels:allChannels,
    funds:groups.map((g,k)=>{
      const rows=calendarOutcomes(g,predictions[k]);
      const expected=flags.filter(r=>!r.social&&!r.missing.includes(g.fund));
      if(digest(expected.map(r=>r.day))!==digest(g.data.map(r=>r.issuedAt.slice(0,10))))
        throw Error("Incomplete eligible calendar");
      return {
        fund:g.fund,
        windows:predictions[k].folds.map(({fixed,extended,days})=>({
          first:days[0],last:days.at(-1)!,earlier:fixed.start,training:extended.start,prevalence:extended.prevalence,
          selectStarts:extended.selectStarts,through:extended.selectEnds,
        })),
        tests:rows.map(({day,fold,extra,tie,up,fixed,extended,votes})=>({
          day,fold,extra,tie,up,votes,
          fixed:fixed.joint,joint:extended.joint,equal:extended.equal,
          calls:allChannels.map(key=>extended["only-"+key]),
        })),
      };
    }),
  };
}
export type ReaderData=ReturnType<typeof displayDates>&{results:CalendarScore[]};
