import {predictStep,steps} from "./family-additions.ts";
import {extendedResearchSessions,extendedResearchSession} from "./extended-research-calendar.ts";
import type {TrainingRow} from "./learning.ts";
import type {parseIex} from "./iex-hours.ts";

type HourDay=ReturnType<typeof parseIex>["sessions"][number];
export function matchHours(sample:TrainingRow[],previous:string[],source:HourDay[]){
  if(sample.length!==165||previous.length!==165||new Set(previous).size!==165||
    !source.length||new Set(source.map(x=>x.day)).size!==source.length) throw Error("Incomplete or repeated IEX dates");
  const entries=new Map(source.map(v=>[v.day,v]));
  const absent:string[]=[];
  const values=sample.map((row,i)=>{
    const prior=previous[i],d=row.issuedAt.slice(0,10),earlier=extendedResearchSession(prior),now=extendedResearchSession(d);
    if(!earlier||!now||extendedResearchSessions(prior,d).length!==2||
        earlier.closeAt>=row.issuedAt||now.openAt<=row.issuedAt||row.labelKnownAt!==now.closeAt)
      throw Error("Misdated IEX input");
    const signal=entries.get(prior);
    if(!signal||signal.value===null){absent.push(prior);return null;}
    if(!Number.isFinite(signal.value))throw Error("Invalid IEX comparison");
    return signal.value;
  });
  if(absent.length) return {absent,rows:null};
  return {absent,rows:sample.map((r,i)=>({...r,features:[...r.features.slice(0,4),values[i]!]}))};
}

const mean=(xs:number[])=>xs.reduce((s,v)=>s+v,0)/xs.length;
export const fit=(rows:TrainingRow[],n:3|4|5)=>steps.flatMap(start=>
  predictStep(rows,start,Array.from({length:n},(_,i)=>i)).probabilities);
export function lower(d:number[]){
  if(d.length!==100||!d.every(Number.isFinite)) throw Error("Expected 100 chronological differences");
  const sums=d.map((_,i)=>Array.from({length:10},(_,k)=>d[(k+i)%100]).reduce((a,b)=>a+b,0));
  let s=20261215;
  const values=new Float64Array(100000);
  for(let i=0;i<values.length;i++){
    let v=0;
    for(let b=0;b<10;b++){
      s=(Math.imul(s,1664525)+1013904223)>>>0;
      v+=sums[Math.floor(s*100/4294967296)];
    }
    values[i]=v/100;
  }
  return values.sort()[Math.floor(values.length*.05/24)];
}
export type MatchedPredictions={fund:string;actual:number[];three:number[];technical:number[];
  frequency:number[];coin:number[];venue:number[]};
export const benchmarks=["three","technical","frequency","coin"] as const;
export function scoreIex(group:MatchedPredictions[]){
  if(!group.length||group.some(p=>p.actual.length!==100||!p.actual.every(x=>x===0||x===1)||
    [...benchmarks,"venue" as const].some(k=>p[k].length!==100||!p[k].every(x=>Number.isFinite(x)&&x>=0&&x<=1))))
    throw Error("Mismatched IEX predictions");
  const series=(key:typeof benchmarks[number]|"venue")=>group[0].actual.map((_,i)=>
    mean(group.map(p=>(p[key][i]-p.actual[i])**2)));
  const right=(key:typeof benchmarks[number]|"venue")=>group.reduce((n,p)=>
    n+p.actual.filter((y,i)=>Number(p[key][i]>.5)===y).length,0);
  const losses=series("venue");
  const controls=benchmarks.map(name=>{
    const values=series(name),diff=values.map((x,i)=>x-losses[i]);
    return {name,right:right(name),loss:mean(values),gain:mean(diff),lower:lower(diff)};
  });
  return {n:100*group.length,right:right("venue"),loss:mean(losses),controls,
    passed:controls.every(r=>r.gain>.01&&r.lower>0)};
}
