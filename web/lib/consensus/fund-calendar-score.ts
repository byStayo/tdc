import {isDeepStrictEqual} from "node:util";
import {allChannels} from "../../scripts/fifteen-calendar.ts";
import {projections,origins,width} from "./fifteen-walk.ts";
import {type FundHistory,protocol} from "./fund-calendar-data.ts";
import {checkCalendar,include,type FundPredictions} from "./fund-calendar-fit.ts";

const draws=50_000,block=10;
const rank=Math.floor(draws*0.05/285);
const probability=(p:number)=>Number.isFinite(p)&&p>=0&&p<=1;
const mean=(v:number[])=>v.reduce((s,n)=>s+n,0)/v.length;
const rise=(p:number)=>Number(p>.5);
const loss=(p:number,y:number)=>(p-y)**2;
const recipes=["joint","equal"] as const;
const benchmarks=["fixed","twelve","macro","only-technicals","prevalence","coin"] as const;

// Reuse identical circular draws within each ETF. The last block is
// truncated so non-multiples of ten have exactly the requested length.
export function fundBounds(n:number) {
  if(!Number.isSafeInteger(n)||n<block||n>398)throw Error("Invalid paired sample length");
  const parts=Math.ceil(n/block),last=n-(parts-1)*block;
  const offsets=new Uint16Array(draws*parts);
  let seed=20261215;
  for(let i=0;i<offsets.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    offsets[i]=Math.floor(seed*n/0x100000000);
  }
  return (diff:number[])=>{
    if(diff.length!==n||!Array.from(diff).every(x=>Number.isFinite(x)&&Math.abs(x)<=1))
      throw Error("Missing paired losses");
    const sums=(length:number)=>diff.map((_,i)=>{
      let s=0;
      for(let k=0;k<length;k++)s+=diff[(i+k)%n];
      return s;
    });
    const whole=sums(block),tail=sums(last),resampled=new Float64Array(draws);
    let index=0;
    for(let d=0;d<draws;d++){
      let value=0;
      for(let k=1;k<parts;k++)value+=whole[offsets[index++]];
      resampled[d]=(value+tail[offsets[index++]])/n;
    }
    return {gain:mean(diff),lower:resampled.sort()[rank]};
  };
}

type Fit=FundPredictions["folds"][number]["fixed"];
function checkedFit(fit:Fit,len:number,history:FundHistory["data"]){
  const end=history.length-width;
  if(fit.start!==history.length||end<100||fit.fitEnds!==history[end-1].labelKnownAt||
      fit.selectStarts!==history[end].issuedAt||fit.selectEnds!==history.at(-1)!.labelKnownAt||
      fit.prevalence!==mean(history.map(r=>r.up))||
      !isDeepStrictEqual(fit.fits.map(f=>f.id),projections.map(p=>p.id))||
      fit.equal.length!==len||fit.votes.length!==len||
      fit.fits.some(f=>f.losses.length!==4||!f.losses.every(probability)||
        f.penalty!==[.01,.1,1,10][f.losses.indexOf(Math.min(...f.losses))]||
        f.forecasts.length!==len||!Array.from(f.forecasts).every(probability)))
    throw Error("Changed forecast manifest, clock or validation results");
  const singles=fit.fits.filter(m=>m.id.startsWith("only-"));
  return Array.from({length:len},(_,i)=>{
    const values=singles.map(m=>m.forecasts[i]);
    if(values.length!==15||mean(values)!==fit.equal[i]||values.filter(p=>p>.5).length!==fit.votes[i])
      throw Error("Incorrect single-family votes");
    const probabilities:Record<string,number>=Object.fromEntries(fit.fits.map(f=>[f.id,f.forecasts[i]]));
    return {...probabilities,coin:.5,prevalence:fit.prevalence,equal:fit.equal[i]} as Record<string,number>;
  });
}

export function calendarOutcomes(g:FundHistory,predictions:FundPredictions) {
  checkCalendar(g);
  if(predictions.fund!==g.fund||predictions.folds.length!==origins.length)
    throw Error("Wrong ETF or fold count");
  return predictions.folds.flatMap(({days,fixed,extended},i)=>{
    const observed=g.data.filter(r=>include(i,r.issuedAt.slice(0,10)));
    if(!isDeepStrictEqual(days,observed.map(r=>r.issuedAt.slice(0,10))))throw Error("Changed test dates");
    const history=g.data.filter(r=>r.issuedAt.slice(0,10)<protocol.boundaries[i]);
    const earlier=checkedFit(fixed,days.length,history.filter(r=>!g.extra.includes(r.issuedAt.slice(0,10))));
    const current=checkedFit(extended,days.length,history);
    return days.map((day,j)=>({day,fold:i,extra:g.extra.includes(day),tie:g.ties.includes(day),
      up:observed[j].up,fixed:earlier[j],extended:current[j],votes:extended.votes[j]}));
  });
}
type Day=ReturnType<typeof calendarOutcomes>[number];

function metrics(days:Day[],model:"fixed"|"extended",name:string) {
  const p=days.map(r=>r[model][name]);
  if(!p.length||!p.every(probability))throw Error("Unknown predictor");
  return {rises:p.filter(v=>v>.5).length,hits:days.filter((r,i)=>r.up===rise(p[i])).length,
    brier:mean(days.map((r,i)=>loss(p[i],r.up)))};
}
function segment(days:Day[]) {
  const results=(fit:"fixed"|"extended")=>({joint:metrics(days,fit,"joint"),equal:metrics(days,fit,"equal")});
  return {days:days.length,up:days.filter(r=>r.up).length,ties:days.filter(r=>r.tie).length,
    fixed:results("fixed"),extended:results("extended"),
    majority:days.filter(r=>Number(r.votes>=8)===r.up).length};
}

export function clears(results:{gain:number;lower:number}[],required:3|6){
  return results.length===required&&results.every(r=>Number.isFinite(r.gain)&&Number.isFinite(r.lower)&&r.gain>.01&&r.lower>0);
}

export function scoreFund(g:FundHistory,p:FundPredictions) {
  const dates=calendarOutcomes(g,p);
  const bounds=fundBounds(dates.length);
  const delta=(control:string,candidate:string)=>bounds(dates.map(r=>{
    const a=control==="fixed"?r.fixed[candidate]:r.extended[control];
    return loss(a,r.up)-loss(r.extended[candidate],r.up);
  }));
  const models=recipes.map(name=>{
    const checks=benchmarks.map(control=>({control,...delta(control,name)}));
    return {name,checks,cleared:clears(checks,6)};
  });
  const families=allChannels.map(family=>{
    const only="only-"+family,without="omit-"+family;
    const removal=delta(without,"joint"),rate=delta("prevalence",only),coin=delta("coin",only);
    const changes=dates.filter(r=>rise(r.extended.joint)!==rise(r.extended[without])).length;
    return {family,...metrics(dates,"extended",only),changes,removal,rate,coin,
      cleared:clears([removal,rate,coin],3)};
  });
  return {fund:g.fund,all:segment(dates),common:segment(dates.filter(r=>!r.extra)),
    added:segment(dates.filter(r=>r.extra)),models,families};
}
