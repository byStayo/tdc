import {isDeepStrictEqual} from "node:util";
import {brierScore,fitLogisticModel,predict,type TrainingRow} from "./learning.ts";
import {origins,projections,width,withoutLabels,type WalkPanel} from "./fifteen-walk.ts";
import {protocol,type FundHistory} from "./fund-calendar-data.ts";
import {RANGE_FUNDS} from "./regular-session-range.ts";
import {boundary} from "./prelaunch-domestic-prices.ts";

type Features=ReturnType<typeof withoutLabels>;
const penalties=[0.01,0.1,1,10];
const mean=(v:number[])=>v.reduce((sum,n)=>sum+n,0)/v.length;
const iso=(s:string)=>Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const date=(r:Pick<TrainingRow,"issuedAt">)=>r.issuedAt.slice(0,10);
export const include=(i:number,day:string)=>day>=protocol.boundaries[i]&&
  (i===5 || day<protocol.boundaries[i+1]);
const fullFeatures=(r:Features[number])=>r.features.length===15&&Array.from(r.features).every(Number.isFinite);

export function checkCalendar({fund,data,extra,ties}:FundHistory) {
  const k=RANGE_FUNDS.indexOf(fund);
  const dates=data.map(date);
  if(k<0||data.length!==protocol.counts[k]||new Set(dates).size!==data.length||
     !isDeepStrictEqual(extra,dates.filter(day=>extra.includes(day)))||extra.length+275!==dates.length||
     !isDeepStrictEqual(ties,dates.filter(day=>ties.includes(day)))||
     dates.filter(day=>day>=protocol.boundaries[0]).length!==protocol.forecasts[k]||
     dates.some(d=>d<"2024-01-04"||d>"2026-05-01")||
     data.some((r,i)=>!iso(r.issuedAt)||!iso(r.labelKnownAt)||r.id!==fund+":"+date(r)||
       !r.engineVersion||r.engineVersion!==data[0].engineVersion||!fullFeatures(r)||![0,1].includes(r.up)||
       r.labelKnownAt.slice(0,10)!==date(r)||r.issuedAt>=r.labelKnownAt||r.labelKnownAt>=boundary||
       (ties.includes(date(r)) && r.up!==0)||(i>0&&data[i-1].labelKnownAt>=r.issuedAt)))
    throw Error("Invalid fund calendar or label chronology");
  const common=dates.filter(d=>!extra.includes(d));
  if(origins.some((n,i)=>common[n]!==protocol.boundaries[i]||common.filter(d=>include(i,d)).length!==width))
    throw Error("Changed fold boundary");
}

// Next contains only the date, case identity, version and visible inputs.
// Both runs use these exact rows. The second adds earlier fund-specific dates.
export function fitCalendar(history:TrainingRow[],next:Features) {
  const end=history.length-width;
  if(history.length<125||next.length<width||history.some((r,i)=>!fullFeatures(r)||
      !iso(r.issuedAt)||!iso(r.labelKnownAt)||r.issuedAt>=r.labelKnownAt||![0,1].includes(r.up)||
      r.engineVersion!==history[0].engineVersion||r.labelKnownAt>=(history[i+1]??next[0]).issuedAt)||
     next.some((r,i)=>"up" in r||"labelKnownAt" in r||!iso(r.issuedAt)||!fullFeatures(r)||
       r.engineVersion!==history[0].engineVersion||(i>0&&next[i-1].issuedAt>=r.issuedAt)))
    throw Error("A calendar fit saw a target, missing data or an overlapping outcome");
  const fits=projections.map(({id,columns})=>{
    const vector=(r:Features[number])=>columns.map(c=>r.features[c]);
    const known=history.map(r=>({...r,features:vector(r)}));
    const train=known.slice(0,end),choose=known.slice(end);
    if(columns.some((_,j)=>new Set(train.map(r=>r.features[j])).size<2))throw Error("Constant predictor");
    const losses=penalties.map(p=>{
      const model=fitLogisticModel(train,p);
      return brierScore(choose,r=>predict(model,r.features));
    });
    const penalty=penalties[losses.indexOf(Math.min(...losses))];
    if(!penalty||!losses.every(Number.isFinite))throw Error("Invalid selection result");
    const selected=fitLogisticModel(known,penalty);
    const forecasts=next.map(r=>predict(selected,vector(r)));
    if(forecasts.some(p=>!(p>=0&&p<=1)))throw Error("Invalid probability");
    return {id,penalty,losses,forecasts};
  });
  const singles=fits.filter(f=>f.id.startsWith("only-"));
  if(singles.length!==15||fits.length!==34)throw Error("Missing family");
  return {start:history.length,fitEnds:history[end-1].labelKnownAt,selectStarts:history[end].issuedAt,
    selectEnds:history.at(-1)!.labelKnownAt,prevalence:mean(history.map(r=>r.up)),fits,
    equal:next.map((_,i)=>mean(singles.map(f=>f.forecasts[i]))),
    votes:next.map((_,i)=>singles.filter(f=>f.forecasts[i]>.5).length)};
}

type Fit=ReturnType<typeof fitCalendar>;
function checkReference(fit:Fit,next:Features,extra:string[],old:WalkPanel["folds"][number]) {
  const days=next.map(date);
  const prior=next.filter(r=>!extra.includes(date(r))).map(r=>r.issuedAt);
  const aligned=(xs:number[])=>xs.filter((_,i)=>!extra.includes(days[i]));
  const projected={...fit,first:prior[0],last:prior.at(-1),
    fits:fit.fits.map(f=>({...f,forecasts:aligned(f.forecasts)})),equal:aligned(fit.equal),votes:aligned(fit.votes)};
  if(!isDeepStrictEqual(projected,old))throw Error("Fixed training did not reproduce the original block");
}

export function predictCalendar(g:FundHistory,reference:WalkPanel) {
  checkCalendar(g);
  const {fund,data,extra}=g;
  if(reference.fund!==fund||!isDeepStrictEqual(reference.days,
      data.map(date).filter(d=>d>=protocol.boundaries[0]&&!extra.includes(d))))
    throw Error("Wrong forecast schedule");
  const folds=protocol.boundaries.map((day,i)=>{
    const history=data.filter(r=>date(r)<day);
    const next=withoutLabels(data.filter(r=>include(i,date(r))));
    const days=next.map(date);
    const fixed=fitCalendar(history.filter(r=>!extra.includes(date(r))),next);
    checkReference(fixed,next,extra,reference.folds[i]);
    const extended=fitCalendar(history,next);
    return {days,fixed,extended};
  });
  return {fund,folds};
}
export type FundPredictions=ReturnType<typeof predictCalendar>;
