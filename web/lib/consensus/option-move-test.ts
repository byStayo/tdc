import { STUDY_ETFS } from "./cftc-release-clocks.ts";
import { extendedResearchSession } from "./extended-research-calendar.ts";
import { weeklyBound } from "./futures-study.ts";
import { digest } from "./history.ts";
import { exposureSign, optionMoveHash, type OptionMoveInputs } from "./option-move-inputs.ts";
import { boundary, prelaunchPrices } from "./prelaunch-domestic-prices.ts";

export const optionMoveDirectory = ".consensus/private-research/option-move-v1";
export const optionMovePolicy = "be26986c5a04f4be8891b85e56b9eb82833e51735e0580b4894f091452b1b8ee";
const anchor = "440ff093044c0bf6135300d9fe451be1f7cd6b32ca78e7038df88bb38331d09f";
const sum = (values:number[]) => values.reduce((a,b)=>a+b,0);
export function checkOptionInputs(panel: OptionMoveInputs) {
  if (panel.inputs.length !== 195 || optionMoveHash(panel) !== anchor)
    throw Error("Different options comparison dates or positions");
}

export function settleDirection(change:number, futures:number, open:number, close:number) {
  if (![open,close].every(x=>Number.isFinite(x)&&x>0) || ![-1,0,1].includes(futures))
    throw Error("Invalid comparison or regular session");
  const direction = exposureSign(change), up = close>open;
  const hit = (value:number) => value===0 ? 0.5 : Number((value===1)===up);
  return {direction, up, tie:open===close, futures, hit:direction ? hit(direction) : null,
    comparison:direction ? [hit(1),0.5,hit(futures)] : [0,0,0]};
}

export function scorePeriod(rows:ReturnType<typeof settleDirection>[], final:boolean) {
  if (rows.length!==39 && (final || rows.length!==117))
    throw Error("Different period size");
  const calls = rows.filter(r=>r.hit!==null).length;
  const controls = ["alwaysUp","coin","futures"].map((name,i)=>{
    const differences = rows.map(r=>r.hit===null ? 0 : r.hit-r.comparison[i]);
    return {name,hits:sum(rows.map(r=>r.comparison[i])),gain:sum(differences)/rows.length,
      lower: final ? weeklyBound(differences) : null};
  });
  return {dates:rows.length,calls,correct:sum(rows.map(r=>r.hit??0)),ties:rows.filter(r=>r.tie).length,
    abstentions:rows.length-calls,controls,
    pass:final ? controls.every(x=>x.gain>0.01 && x.lower!==null && x.lower>0) : null};
}

export async function evaluateOptionMove(root:string,panel:OptionMoveInputs) {
  checkOptionInputs(panel);
  const prices = await prelaunchPrices(root);
  if (prices.length!==STUDY_ETFS.length) throw Error("Missing domestic control");
  const results = STUDY_ETFS.map((fund,i)=>{
    const book=prices[i], bars=new Map(book.prices.map(b=>[b.session,b]));
    if (book.fund!==fund || bars.size!==book.prices.length) throw Error("Different ETF or repeated date");
    const rows=panel.inputs.map(row=>{
      const s=row.signals[i], bar=bars.get(row.day), clock=extendedResearchSession(row.day);
      if (!s || s.fund!==fund || !bar || !clock || clock.openAt!==bar.openAt || clock.closeAt!==bar.closeAt ||
          bar.openAt<=row.at || Date.parse(bar.closeAt)-Date.parse(bar.openAt)!==390*60000 ||
          bar.closeAt>=boundary || s.direction!==exposureSign(s.change))
        throw Error("Invalid option or price pairing on "+row.day);
      return {day:row.day,...settleDirection(s.change,s.futures,bar.open,bar.close)};
    });
    return {fund,priceHash:book.hash,early:scorePeriod(rows.slice(0,117),false),
      validation:scorePeriod(rows.slice(117,156),false),test:scorePeriod(rows.slice(156),true),rows};
  });
  return {method:panel.method,inputs:digest(panel),policy:optionMovePolicy,boundary,eligibleForPromotion:false,results};
}
