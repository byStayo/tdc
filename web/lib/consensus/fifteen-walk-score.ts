import { isDeepStrictEqual } from "node:util";
import { allChannels } from "../../scripts/fifteen-calendar.ts";
import { origins, projections, validateWalk, width, type WalkCohort, type WalkPanel } from "./fifteen-walk.ts";
import { RANGE_FUNDS } from "./regular-session-range.ts";

const total=width*origins.length, draws=50_000, block=10;
const recipes=["joint","equal"] as const;
const controls=["twelve","macro","only-technicals","prevalence","coin"] as const;
const mean=(xs:number[])=>xs.reduce((sum,n)=>sum+n,0)/xs.length;
const valid=(p:number)=>Number.isFinite(p)&&p>=0&&p<=1;
const bit=(p:number)=>Number(p>.5);
const offsets=()=>{
  const index=new Uint8Array(draws*(total/block));
  let state=20261215;
  for (let i=0;i<index.length;i++){
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    index[i]=Math.floor(state*total/0x100000000);
  }
  return index;
};
let boot:Uint8Array|undefined;

/** Paired draws on dates. Never treat five correlated ETFs as five calendar days. */
export function pairedWalkGain(deltas:number[],n:60|276) {
  if(deltas.length!==total || !deltas.every(d=>Number.isFinite(d)&&Math.abs(d)<=1) || (n!==60 && n!==276))
    throw Error("Missing dates for paired error comparison");
  const starts=boot??=offsets(),samples=new Float64Array(draws);
  const sums=deltas.map((_,i)=>{
    let x=0;
    for(let k=0;k<block;k++)x+=deltas[(i+k)%total];
    return x;
  });
  let at=0;
  for(let i=0;i<draws;i++){
    let x=0;
    for(let k=0;k<total/block;k++)x+=sums[starts[at++]];
    samples[i]=x/total;
  }
  return {gain:mean(deltas),lower:samples.sort()[Math.floor(draws*.05/n)]};
}
export function passedGains(values:{gain:number;lower:number}[],length:3|5){
  return values.length===length&&values.every(({gain,lower})=>Number.isFinite(gain)&&gain>.01&&
    gain<=1&&Number.isFinite(lower)&&lower>0&&lower<=1);
}

/** Check the realized dates, fold boundaries, model specifications and equality of
 * the 15 reported individual estimates to the decision made for each observation. */
export function walkDays(panel:WalkPanel,source:WalkCohort){
  const rows=source.data.slice(origins[0]);
  if (panel.fund!==source.fund || !isDeepStrictEqual(panel.days,rows.map(r=>r.issuedAt.slice(0,10))) ||
      !isDeepStrictEqual(panel.up,rows.map(r=>r.up)) ||
      !isDeepStrictEqual(panel.ties,source.ties.filter(d=>panel.days.includes(d))) ||
      !isDeepStrictEqual(panel.folds.map(f=>f.start),origins)) throw Error("Wrong dates or outcomes");
  return panel.folds.flatMap(fold=>{
    const start=fold.start,history=source.data;
    if (fold.fitEnds!==history[start-width-1].labelKnownAt || fold.selectStarts!==history[start-width].issuedAt ||
        fold.selectEnds!==history[start-1].labelKnownAt || fold.first!==history[start].issuedAt ||
        fold.last!==history[start+width-1].issuedAt || fold.prevalence!==mean(history.slice(0,start).map(r=>r.up)) ||
        fold.fitEnds>=fold.selectStarts || fold.selectEnds>=fold.first ||
        !isDeepStrictEqual(fold.fits.map(f=>f.id),projections.map(p=>p.id)) ||
        fold.fits.some(f=>f.forecasts.length!==width||!Array.from(f.forecasts).every(valid) ||
          f.losses.length!==4 || !Array.from(f.losses).every(valid) ||
          f.penalty!==[.01,.1,1,10][f.losses.indexOf(Math.min(...f.losses))]) ||
        fold.equal.length!==width || fold.votes.length!==width)
      throw Error("Changed fit or selection period");
    return fold.votes.map((votes,i)=>{
      const p:Record<string,number>={coin:.5,prevalence:fold.prevalence,equal:fold.equal[i]};
      for (const fit of fold.fits) p[fit.id]=fit.forecasts[i];
      const singles=allChannels.map(name=>p["only-"+name]);
      if (votes!==singles.filter(n=>n>.5).length || mean(singles)!==p.equal)
        throw Error("Family forecasts and aggregate differ");
      const j=start+i-origins[0];
      return {day:panel.days[j],up:panel.up[j],tie:panel.ties.includes(panel.days[j]),votes,p};
    });
  });
}
type Day=ReturnType<typeof walkDays>[number];

function compare(fund:string,series:Day[][]){
  const all=series.flat(),days=series[0].map(d=>d.day);
  if(series.some(s=>s.length!==total || s.some((r,i)=>r.day!==days[i])))
    throw Error("Unmatched dates in pooled panel");
  function paired(ref:string,candidate:string,n:60|276){
    const losses=days.map((_,i)=>mean(series.map(s=>{
      const {up,p}=s[i];
      return (p[ref]-up)**2-(p[candidate]-up)**2;
    })));
    return pairedWalkGain(losses,n);
  }
  function basic(id:string,rows=all) {
    return {id,brier:mean(rows.map(r=>(r.p[id]-r.up)**2)),
      hits:rows.filter(r=>bit(r.p[id])===r.up).length,up:rows.filter(r=>r.p[id]>.5).length};
  }
  const omitted=(id:string)=>{
    const delta=paired(id,"joint",276);
    return {...delta,changed:all.filter(r=>bit(r.p[id])!==bit(r.p.joint)).length};
  };
  const measures=recipes.map(id=>{
    const comparisons=controls.map(c=>({...basic(c),...paired(c,id,60)}));
    const bins=Array.from({length:5},(_,i)=>{
      const rows=all.filter(r=>Math.min(4,Math.floor(r.p[id]*5))===i);
      return {n:rows.length,estimated:rows.length?mean(rows.map(r=>r.p[id])):null,
        observed:rows.length?mean(rows.map(r=>r.up)):null};
    });
    return {...basic(id),controls:comparisons,pass:passedGains(comparisons,5),bins};
  });
  const families=allChannels.map(id=>{
    const key="only-"+id;
    const frequency=paired("prevalence",key,276),coin=paired("coin",key,276),omission=omitted("omit-"+id);
    return {...basic(key),id,frequency,coin,omission,pass:passedGains([frequency,coin,omission],3)};
  });
  const folds=origins.map((start,k)=>{
    const rows=series.flatMap(s=>s.slice(k*width,(k+1)*width));
    return {start,first:days[k*width],last:days[(k+1)*width-1],count:rows.length,
      measures:[...recipes,"macro","prevalence"].map(id=>basic(id,rows))};
  });
  const majority={hits:all.filter(r=>Number(r.votes>=8)===r.up).length,up:all.filter(r=>r.votes>=8).length,
    disagreed:all.filter(r=>Number(r.votes>=8)!==bit(r.p.joint)).length,
    counts:Array.from({length:16},(_,i)=>all.filter(r=>r.votes===i).length)};
  return {fund,n:all.length,up:all.filter(r=>r.up).length,ties:all.filter(r=>r.tie).length,
    measures,families,majority,noCftc:omitted("noCftc"),folds};
}
export function scoreWalk(panel:WalkPanel[],group:WalkCohort[]){
  validateWalk(group);
  if(!isDeepStrictEqual(panel.map(f=>f.fund),RANGE_FUNDS))throw Error("Unexpected fund list");
  const series=panel.map((p,i)=>walkDays(p,group[i]));
  return {first:series[0][0].day,last:series[0].at(-1)!.day,dates:total,folds:origins.length,
    rows:[...series.map((s,i)=>compare(RANGE_FUNDS[i],[s])), compare("ALL",series)]};
}
export type WalkScore=ReturnType<typeof scoreWalk>;
