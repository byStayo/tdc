import {allFunds,type RuleFund} from "./daily-rule-protocol.ts";
import type {DailyRuleBoard} from "./daily-rule-board.ts";
import {exchangeSession} from "./exchange-calendar.ts";
import {recentOpenings,type OpeningHistory} from "./opening-history.ts";
import type {PriceWindowReview} from "./private-price-windows.ts";
import type {Family} from "./types.ts";

type Window=Pick<NonNullable<PriceWindowReview>["windows"][number],"symbol"|"from"|"through"|"horizon"|"editions">;
type TrialPrice={session:string;fund:RuleFund;editions:number;market:Family[];direct:Family[]};
export type TrialImpact={records:TrialPrice[];comparisons:number;market:number;families:number;editions:number};

function requireMatch(ok:unknown):asserts ok {
  if(!ok)throw Error("Daily trials and pending price windows need review");
}

// Read just the additional opening receipts which can have unsettled comparisons.
// Never search outcome values or enroll a study from a later archive snapshot.
export function requestedTrialCloses(windows:readonly Window[],registered:string,asOf:string) {
  requireMatch(new Date(asOf).toISOString()===asOf && new Date(registered).toISOString()===registered && registered<=asOf);
  const days=new Set<string>(),seen=new Set<string>();
  for(const w of windows){
    if(w.horizon!=="daily")continue;
    const clock=exchangeSession(w.from),key=w.symbol+"/"+w.from;
    requireMatch(w.from===w.through && clock && !seen.has(key) && Number.isSafeInteger(w.editions) && w.editions>0);
    seen.add(key);
    if(clock.openAt>registered && clock.closeAt<asOf)days.add(w.from);
  }
  return days;
}

const size=(r:TrialPrice)=>r.market.length+r.direct.length;
export function trialPriceImpact(windows:readonly Window[],needed:ReadonlySet<string>,history:OpeningHistory):TrialImpact {
  requireMatch(history!=="review");
  const records:TrialPrice[]=[];
  const active=new Set<Family>();
  const visited=new Set<string>();
  for(const row of history){
    if(!needed.has(row.session))continue;
    requireMatch(row.proof!=="review" && row.phase==="closed" && !visited.has(row.session));
    visited.add(row.session);
    if(row.proof!=="confirmed"){
      requireMatch(!row.entries.length);
      continue;
    }
    // The window count may include superseded forecasts. Only the selected
    // issue and its own witnessed records can make a price useful to a trial.
    for(const f of row.funds){
      if(f.settled)continue;
      const outstanding=row.entries.filter(e=>e.fund===f.fund && e.status==="witnessed");
      if(!outstanding.length)continue;
      const price=windows.find(w=>w.horizon==="daily" && w.from===row.session && w.symbol===f.fund);
      requireMatch(price);
      const market:Family[]=[],direct:Family[]=[];
      for(const e of outstanding){
        requireMatch(e.family!=="social" && (e.scope==="MARKET" || e.scope===f.fund));
        const list=e.scope==="MARKET"?market:direct;
        requireMatch(!list.includes(e.family));
        list.push(e.family);
        active.add(e.family);
      }
      records.push({session:row.session,fund:f.fund,editions:price.editions,market:market.sort(),direct:direct.sort()});
    }
  }
  requireMatch(visited.size===needed.size);
  records.sort((a,b)=>size(b)-size(a)||a.session.localeCompare(b.session)||allFunds.indexOf(a.fund)-allFunds.indexOf(b.fund));
  return {records,comparisons:records.reduce((n,r)=>n+size(r),0),market:records.reduce((n,r)=>n+r.market.length,0),
    families:active.size,editions:records.reduce((n,r)=>n+r.editions,0)};
}

type Queue={edition:string;asOf:string;windows:PriceWindowReview};
export async function openingPriceReview(root:string,board:DailyRuleBoard,queue:Queue|"review") {
  const registered=board.groups.flatMap(g=>g.checks.flatMap(c=>c.registeredAt?[c.registeredAt]:[])).sort()[0];
  let days: Set<string>|undefined;
  if(queue!=="review" && queue.windows && queue.edition===board.edition && queue.asOf===board.asOf && registered){
    try{days=requestedTrialCloses(queue.windows.windows,registered,queue.asOf);}
    catch{ /* Still return the ordinary last three opening checks. */ }
  }
  const history=await recentOpenings(root,board,days).catch(()=>"review" as const);
  const recent=history==="review"?history:history.slice(0,3);
  let impact:TrialImpact|"review"="review";
  if(queue!=="review" && queue.windows && days) {
    try{impact=trialPriceImpact(queue.windows.windows,days,history);}
    catch{ /* A partial list would understate demand. */ }
  }
  return {recent,impact};
}
