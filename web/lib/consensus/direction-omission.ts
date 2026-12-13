import {FAMILIES} from "./registry.ts";
import type {Family,Instrument} from "./types.ts";

// Descriptive only, using the exact locked inputs from evaluateDirectionalPanel.
// Neither an outcome reader nor the candidate or production scoring mechanism.
type Totals={withFamily:number;withoutFamily:number;funds:number};
const epsilon=1e-12;

export function omissionReplay(){
  const series=new Map(FAMILIES.map(({id})=>[id,new Map<string,Totals>()]));
  const seen=new Set<string>();
  const dates=new Set<string>();
  function observe(session:string,instrument:Instrument,scores:ReadonlyMap<Family,number|null>,up:0|1){
    const key=session+"/"+instrument;
    if(instrument==="MARKET" || seen.has(key) || scores.size!==series.size || scores.get("social")!==null ||
       (up!==0 && up!==1) || !/^\d{4}-\d\d-\d\d$/.test(session))throw Error("Invalid fund or duplicate omission comparison");
    let sum=0,count=0;
    for(const id of series.keys()){
      const x=scores.get(id);
      if(x===null)continue;
      if(x!==-1 && x!==0 && x!==1)throw Error("Missing family or non-discrete reading");
      sum+=x;
      count++;
    }
    seen.add(key);
    dates.add(session);
    if(count<2)return;
    const loss=(mean:number)=>(mean-(up===1?1:-1))**2;
    const full=loss(sum/count);
    for(const [id,days] of series){
      const x=scores.get(id)??null;
      if(x===null)continue;
      const day=days.get(session)??{withFamily:0,withoutFamily:0,funds:0};
      day.withFamily+=full;
      day.withoutFamily+=loss((sum-x)/(count-1));
      day.funds++;
      days.set(session,day);
    }
  }
  function report(){
    const rows=FAMILIES.map(({id})=>{
      const days=series.get(id)!;
      let pairs=0,added=0,omitted=0,lower=0,higher=0;
      for(const d of days.values()){
        pairs+=d.funds;
        const full=d.withFamily/d.funds, reduced=d.withoutFamily/d.funds;
        added+=full;
        omitted+=reduced;
        if(reduced-full>epsilon)lower++;
        else if(full-reduced>epsilon)higher++;
      }
      const sessions=days.size;
      return {family:id,sessions,pairs,lower,higher,equal:sessions-lower-higher,
        withFamily:sessions?added/sessions:null,withoutFamily:sessions?omitted/sessions:null,
        reduction:sessions?(omitted-added)/sessions:null};
    });
    return {method:"direction-balance-omission-v1" as const,eligibleSessions:dates.size,
      eligibleFundSessions:seen.size,rows};
  }
  return {observe,report};
}
