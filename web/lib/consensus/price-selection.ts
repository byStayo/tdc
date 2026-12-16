import type {priceDependencies} from "./price-gaps.ts";

type Groups=NonNullable<ReturnType<typeof priceDependencies>>;
export const recordKey=(fund:string,day:string)=>fund+"/"+day;

/** A forecast may touch many missing dates. Count its full weight once in
 * exactly one category. This simulation never changes the evidence itself. */
export function summarizeSelection(groups:Groups,selected:ReadonlySet<string>) {
  const singles=new Map<string,number>();
  const horizons={daily:0,weekly:0,monthly:0};
  let total=0,one=0,covered=0,partial=0;
  for(const group of groups){
    const {instrument,horizon,sessions,forecasts}=group;
    const keys=sessions.map(d=>recordKey(instrument,d));
    total+=forecasts;
    if(keys.length===1){
      one+=forecasts;
      singles.set(keys[0],(singles.get(keys[0])??0)+forecasts);
    }
    if(keys.every(k=>selected.has(k))){
      covered+=forecasts;
      horizons[horizon]+=forecasts;
    }else if(keys.some(k=>selected.has(k)))partial+=forecasts;
  }
  return {total,one,singles,covered,partial,horizons};
}
