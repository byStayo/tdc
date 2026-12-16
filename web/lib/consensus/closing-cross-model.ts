import {type CrossSeries,type Execution,method} from "./closing-cross-source.ts";
import {extendedResearchSession} from "./extended-research-calendar.ts";
import {type Bar} from "./fund-price-inputs.ts";
import {fitLogisticModel,predict,type TrainingRow} from "./learning.ts";
import {archiveDates} from "./prelaunch-bar-history.ts";
import type {RangeFund} from "./regular-session-range.ts";

const clip=(n:number,bound:number)=>Math.min(bound,Math.max(-bound,n));
const mean=(values:number[])=>values.reduce((s,n)=>s+n,0)/values.length;
const quarter=(d:string)=>d.slice(0,4)+"Q"+Math.ceil(+d.slice(5,7)/3);
const positivity=(v:number)=>Number.isFinite(v)&&v>0;
const higher=(r:Bar)=>r.close>r.open?1 as const:0 as const;

export function crossFeatures(window:(Execution|null)[],last:Bar) {
  if(window.length!==21||!positivity(last.open)||!positivity(last.close))throw Error("Invalid closing auction window");
  if(window.some(r=>r===null))return null;
  const complete=window as Execution[], end=complete[20];
  if(end.session!==last.session||complete.some((r,i)=>!positivity(r.price)||!Number.isSafeInteger(r.shares)||r.shares<100||
      (i>0&&r.session<=complete[i-1].session)))throw Error("Unverified closing execution sequence");
  const prior=complete.slice(0,20).map(r=>r.shares).sort((a,b)=>a-b);
  const typical=(prior[9]+prior[10])/2;
  const move=clip(10_000*Math.log(end.price/last.close),10);
  const size=clip(Math.log(end.shares/typical),2);
  return [Math.log(last.close/last.open),move,size,move*size];
}

function verifyCalendar(bars:Bar[]){
  if(bars.length!==archiveDates.length||bars.some((r,i)=>r.session!==archiveDates[i]||!positivity(r.open)||!positivity(r.close)))
    throw Error("Changed regular-session comparison");
}

export function crossCalendar(bars:Bar[],source:CrossSeries){
  verifyCalendar(bars);
  if(source.rows.length!==bars.length||source.rows.some((r,i)=>r!==null&&r.session!==archiveDates[i]))
    throw Error("Listing executions and regular sessions must align");
  const included:TrainingRow[]=[], omitted:string[]=[];
  for(let i=21;i<bars.length;i++){
    const day=bars[i].session;
    const features=crossFeatures(source.rows.slice(i-21,i),bars[i-1]);
    if(!features){omitted.push(day);continue;}
    const {openAt,closeAt}=extendedResearchSession(day)!;
    included.push({id:source.fund+"/"+day,engineVersion:method,
      issuedAt:new Date(Date.parse(openAt)-90*60_000).toISOString(),labelKnownAt:closeAt,features,up:higher(bars[i])});
  }
  return {fund:source.fund,coverage:source.coverage,included,omitted};
}

export type CrossCall={day:string;augmented:number;control:number;rate:number};
type Panel={fund:RangeFund;coverage:CrossSeries["coverage"];omitted:string[];
  calls:CrossCall[];fits:{quarter:string;train:number;through:string;from:string;count:number}[]};

function fold(training:TrainingRow[],test:Pick<TrainingRow,"issuedAt"|"features">[]){
  if(!test.length||training.length<400||training.at(-1)!.labelKnownAt>=test[0].issuedAt)
    throw Error("Inadequate or unseparated auction training block");
  const base=fitLogisticModel(training.map(r=>({...r,features:[r.features[0]]})),25);
  const full=fitLogisticModel(training,25);
  const rate=mean(training.map(r=>r.up));
  return test.map(({issuedAt,features})=>({day:issuedAt.slice(0,10),control:predict(base,[features[0]]),
    augmented:predict(full,features),rate}));
}

export function crossForecasts(calendar:ReturnType<typeof crossCalendar>):Panel{
  const {fund,coverage,included,omitted}=calendar;
  if(included.some((r,i)=>r.id!==fund+"/"+r.issuedAt.slice(0,10)||r.engineVersion!==method||
      r.features.length!==4||!r.features.every(Number.isFinite)||![0,1].includes(r.up)||
      r.issuedAt>=r.labelKnownAt||(i>0&&included[i-1].labelKnownAt>=r.issuedAt)))throw Error("Invalid auction training calendar");
  let start=included.findIndex(r=>r.issuedAt>="2024-01-01");
  if(start!==480||included.length-start!==691||omitted.length!==21)throw Error("Unexpected closing auction cohort");
  const calls:CrossCall[]=[],fits:Panel["fits"]=[];
  while(start<included.length){
    const at=quarter(included[start].issuedAt);
    let stop=start+1;
    while(stop<included.length&&quarter(included[stop].issuedAt)===at)stop++;
    const test=included.slice(start,stop).map(({issuedAt,features})=>({issuedAt,features}));
    const values=fold(included.slice(0,start),test);
    fits.push({quarter:at,train:start,through:included[start-1].labelKnownAt.slice(0,10),from:values[0].day,count:values.length});
    calls.push(...values);start=stop;
  }
  if(fits.length!==12||calls.some(r=>[r.augmented,r.control,r.rate].some(v=>!Number.isFinite(v)||v<0||v>1)))
    throw Error("Invalid closing auction forecast");
  return {fund,coverage,omitted,calls,fits};
}

const diff=(p:number,y:number)=>(p-y)**2;
type Scored=CrossCall&{label:0|1;tie:boolean};
function scores(rows:Scored[]){
  const score=(name:"control"|"augmented"|"rate")=>{
    const brier=mean(rows.map(r=>diff(r[name],r.label)));
    return {brier,hits:rows.filter(r=>Number(r[name]>=.5)===r.label).length};
  };
  const control=score("control"),augmented=score("augmented"),rate=score("rate");
  const ups=rows.filter(r=>r.label===1).length;
  return {n:rows.length,ups,ties:rows.filter(r=>r.tie).length,control,augmented,rate,flat:{brier:.25,hits:ups},
    improvement:control.brier-augmented.brier};
}

/** Matched block starts for each fund's alternate price label. Circular blocks, not IID ETF rows. */
export function crossLowerBound(changes:number[]){
  const n=changes.length;
  if(n<20||changes.some(d=>!Number.isFinite(d)))throw Error("Invalid auction score differences");
  const blocks=changes.map((_,i)=>{
    let v=0;
    for(let j=0;j<20;j++)v+=changes[(i+j)%n];
    return v;
  });
  const estimates:number[]=[];
  let seed=20261216;
  for(let i=0;i<10_000;i++){
    let total=0;
    for(let t=0;t<n;t+=20){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const start=Math.floor(seed/4294967296*n);
      if(n-t>=20)total+=blocks[start];
      else for(let j=0;j<n-t;j++)total+=changes[(start+j)%n];
    }
    estimates.push(total/n);
  }
  return estimates.sort((a,b)=>a-b)[99];
}

function label(calls:CrossCall[],prices:Bar[]):Scored[] {
  verifyCalendar(prices);
  const byDate=new Map(prices.map(r=>[r.session,r]));
  return calls.map(v=>{
    const r=byDate.get(v.day);
    if(!r)throw Error("Missing comparison session");
    return {...v,label:higher(r),tie:r.open===r.close};
  });
}
function evaluate(rows:Scored[]){
  const annual=["2024","2025","2026"].map(year=>({year,...scores(rows.filter(r=>r.day.startsWith(year)))}));
  const overall=scores(rows);
  const lower=crossLowerBound(rows.map(r=>diff(r.control,r.label)-diff(r.augmented,r.label)));
  const passes=overall.n>=600&&overall.improvement>0&&overall.augmented.brier<Math.min(overall.rate.brier,.25)&&
    overall.augmented.hits>overall.ups&&annual.every(r=>r.n>=100&&r.improvement>0)&&lower>0;
  return {annual,overall,lower,passes};
}

export function crossScores(panel:Panel,regular:Bar[],alternate:Bar[]) {
  const expected=archiveDates.filter(d=>d>="2024-01-01"&&!panel.omitted.includes(d));
  if(expected.length!==691||panel.calls.length!==expected.length||
      panel.calls.some((r,i)=>r.day!==expected[i]||[r.control,r.augmented,r.rate].some(p=>!(p>=0&&p<=1))))
    throw Error("Unexpected scored closing auction cohort");
  const primary=label(panel.calls,regular);
  const secondary=label(panel.calls,alternate);
  const different=primary.filter((r,i)=>r.label!==secondary[i].label).map(r=>r.day);
  const marketHistory=evaluate(primary),kibot=evaluate(secondary);
  return {fund:panel.fund,coverage:panel.coverage,omitted:panel.omitted,fits:panel.fits,different,
    marketHistory,kibot,canReview:panel.coverage==="complete"&&marketHistory.passes&&kibot.passes};
}
