import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {analystIndex,authorShares,allChannels,independentCalendarSources} from "../../scripts/fifteen-calendar.ts";
import {sha} from "./confluence-inputs.ts";
import {digest} from "./history.ts";
import {validateJoin} from "./fifteen-study.ts";
import {fifteenHome} from "./fifteen-history.ts";
import {interestForDates,optionsInterest,type Interest} from "./fifteen-interest.ts";
import {validateWalk,type WalkPanel} from "./fifteen-walk.ts";
import {walkPath,walkProtocol} from "./fifteen-walk-data.ts";
import {boundary,prelaunchPrices} from "./prelaunch-domestic-prices.ts";
import {RANGE_FUNDS} from "./regular-session-range.ts";
import {readResearchReceipt} from "./research-price-capture.ts";

export const studyHome=".consensus/private-research/fund-calendars-v1";
export const protocol={
  method:"historical-fund-calendars-v1",
  definition:"0df2475d6e5afff1bee143517f64d77e79b0db0f41163050bed7951f86c4dcd2",
  reference:"dfd277ba3210032f0dad2ed736b7e32a41675427311763ed4faadebc7ee05db3",
  boundaries:["2024-09-19","2024-11-08","2025-01-06","2025-03-17","2025-07-17","2025-09-26"],
  counts:[374,364,361,323,348],
  forecasts:[225,222,221,174,204],
};

// This pass uses no domestic outcome file. An unavailable neighbor can
// only free the premarket restriction on the other fund under test.
export async function individualInputs(root:string) {
  if(sha(await readFile(join(root,"docs/FIFTEEN_FUND_CALENDARS.md")))!==protocol.definition ||
     sha(await readFile(join(root,"docs/FIFTEEN_WALK_FORWARD.md")))!==walkProtocol.definition)
    throw Error("Different calendar policy");
  const {prepared,panel,opportunities,combined,monthly,x}=await independentCalendarSources(root);
  validateJoin({prepared,panel});
  const previous=await readResearchReceipt<Interest>(join(root,fifteenHome,"interest.json"));
  if(!previous||digest(previous)!==walkProtocol.interest||digest(panel)!==walkProtocol.panel ||
     !isDeepStrictEqual(panel,await readResearchReceipt(join(root,fifteenHome,"inputs.json"))) ||
     !isDeepStrictEqual(previous,await optionsInterest(root,{prepared,panel})) ||
     !isDeepStrictEqual(RANGE_FUNDS,combined.map(s=>s.fund)) ||
     !isDeepStrictEqual(protocol.boundaries,panel.rows.slice(125).filter((_,i)=>i%25===0).map(r=>r.day)))
    throw Error("The matched sources or folds differ");
  const selected=opportunities.filter(o=>authorShares(x[o.previous]));
  if(selected.length!==380)throw Error("Unexpected five-fund X coverage");
  const activity=await interestForDates(root,prepared,selected);
  const byDay=new Map(activity.map(o=>[o.day,o]));
  if(!isDeepStrictEqual(previous.rows,panel.rows.map(o=>byDay.get(o.day))))throw Error("Earlier interest mismatch");
  const funds=RANGE_FUNDS.map((fund,k)=>{
    const rows=opportunities.flatMap(({day,previous,at,index},j)=>{
      const social=authorShares(x[previous]),premarket=combined[k].rows[j];
      if(!social||!premarket)return [];
      const analysts=analystIndex(day,monthly);
      const options=byDay.get(day);
      if(!options||index>=416||previous>=day||premarket.first.slice(0,10)!==previous ||
          premarket.last.slice(0,10)!==previous || premarket.last>=at || premarket.last<=premarket.first ||
          !Number.isFinite(premarket.value)||premarket.active<2)throw Error("Ineligible session on "+day);
      return [{day,index,at,previous,analysts,premarket,social:social[k],options:options.values[k]}];
    });
    const extra=panel.excluded.filter(r=>!r.social&&!r.premarket.includes(fund)).map(r=>r.day);
    const days=[...extra,...panel.rows.map(r=>r.day)].sort();
    if(!isDeepStrictEqual(rows.map(r=>r.day),days) || new Set(days).size!==protocol.counts[k] ||
       days.length!==protocol.counts[k] || days.filter(d=>d>=protocol.boundaries[0]).length!==protocol.forecasts[k])
      throw Error("Fund date list conflicts with the original exclusions");
    return {fund,extra,rows};
  });
  const evidence={...protocol,original:digest(panel),interest:digest(previous),inputs:digest(funds),calendars:
    funds.map(({fund,rows,extra})=>({fund,extra,days:rows.map(r=>r.day)}))};
  return {evidence,prepared,funds,engine:previous.method};
}
export type FundCalendar=Awaited<ReturnType<typeof individualInputs>>["evidence"];

// A separate operational phase checks the frozen calendar before loading
// any price. No label beyond the calendar can reach a historical fold.
export async function attachPrices(root:string,checked:Awaited<ReturnType<typeof individualInputs>>,sealed:FundCalendar) {
  const {prepared,evidence,funds,engine}=checked;
  if(!isDeepStrictEqual(sealed,evidence)||digest(funds)!==evidence.inputs||evidence.inputs!=="a6074bf01b72d6844c0bfe3043340e090b7e195379604129666fd115f569bcc9")
    throw Error("Calendar must be sealed before joining outcomes");
  const sources=await prelaunchPrices(root);
  const old=await readResearchReceipt<{identity:{joined:string};code:string[];panel:WalkPanel[]}>(
    join(root,walkPath,"predictions.json"));
  const code=await Promise.all(["fifteen-walk","fifteen-walk-data","learning","model"].map(async name=>
    sha(await readFile(join(root,"lib/consensus/"+name+".ts")))));
  if(!old||digest(old)!==protocol.reference||!isDeepStrictEqual(code,old.code))
    throw Error("Changed reference forecasts");
  const series=sources.map(s=>({fund:s.fund,sha:s.hash}));
  const group=funds.map(({fund,rows,extra},k)=>{
    const source=sources[k],ties:string[]=[];
    const data=rows.map(({day,previous,index,at,analysts,social,premarket,options})=>{
      const entry=prepared.rows[index];
      const price=source.prices[entry.i], prior=source.prices[entry.i-1];
      if(index>=416 || source.fund!==fund || entry.day!==day || entry.previous!==previous ||
         entry.at!==at || price.session!==day || prior.session!==previous || prior.closeAt>=at ||
         price.openAt<=at || price.closeAt<=price.openAt || price.closeAt>=boundary ||
         ![price.open,price.close,prior.open,prior.close].every(n=>Number.isFinite(n)&&n>0))
        throw Error("Invalid historical price or observation time");
      const featuresByName={...entry.common,institutions:entry.positions[k].futuresChange,options,
        technicals:Math.log(prior.close/prior.open),premarket:premarket.value,analysts:analysts.value,social};
      const features=allChannels.map(name=>featuresByName[name]);
      if(!features.every(Number.isFinite)||features.length!==15)throw Error("Incomplete training features");
      if(price.open===price.close)ties.push(day);
      return {id:fund+":"+day,engineVersion:engine,issuedAt:at,labelKnownAt:price.closeAt,features,
        up:price.close>price.open?1 as const:0 as const};
    });
    return {fund,data,ties,extra};
  });
  const reference=group.map(({fund,data,ties,extra})=>({fund,
    data:data.filter(r=>!extra.includes(r.issuedAt.slice(0,10))),ties:ties.filter(day=>!extra.includes(day))}));
  validateWalk(reference);
  const joined=digest(reference);
  if(joined!=="e91bef2d7ef4947c78498f3a2c15adaf5e2c6909a0a2a317d8ed5ddcfcd57495"||
     !isDeepStrictEqual(old.identity,{...walkProtocol,series,joined}))
    throw Error("The original five cohorts did not reproduce");
  return {group,reference:old.panel,identity:{method:protocol.method,calendar:digest(sealed),
    reference:protocol.reference,series,joined:digest(group)}};
}
export type FundHistory=Awaited<ReturnType<typeof attachPrices>>["group"][number];
