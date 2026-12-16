import {isDeepStrictEqual} from "node:util";
import {fitLogisticModel,predict,type TrainingRow} from "./learning.ts";
import {RANGE_FUNDS,type RangeFund} from "./regular-session-range.ts";
import {extendedResearchSession} from "./extended-research-calendar.ts";
import {researchDays,type FedCase} from "./fed-expectations-research.ts";
import type {SessionPrice} from "./evaluation.ts";

export const fedMethod="prelaunch-fed-expectations-v1";
export const fedStart=425;
const size=660,total=size+fedStart;
const average=(v:number[])=>v.reduce((a,b)=>a+b,0)/v.length;
type Predictions={actual:number[];frequency:number[];control:number[];extended:number[]};
type Group={fund:RangeFund;predictions:Predictions};

export function fedFeatures(prices:Pick<SessionPrice,"open"|"close">[],row:FedCase){
  const {i,target,earlier,later,yieldChange,easing}=row;
  if(!Number.isInteger(i)||i<21||i>=prices.length||researchDays[i]!==target||researchDays[i-2]!==later||
    researchDays[i-3]!==earlier||!Number.isSafeInteger(yieldChange)||!Number.isFinite(easing)) throw Error("Inconsistent prior window");
  const past=prices.slice(i-21,i-1);
  if(!past.every(p=>p.open>0 && p.close>0 && Number.isFinite(p.open) && Number.isFinite(p.close)))
    throw Error("Invalid historical ETF quote");
  const up=past.filter(p=>p.close>p.open).length/20;
  const rms=Math.sqrt(average(past.map(p=>(100*(p.close/p.open-1))**2)));
  return [up,rms,yieldChange,Math.abs(yieldChange),easing];
}

export function fedSamples(fund:RangeFund,prices:SessionPrice[],rows:FedCase[]):TrainingRow[]{
  if(!RANGE_FUNDS.includes(fund) || prices.length!==researchDays.length || rows.length!==total ||
    prices.some((p,i)=>{
      const s=extendedResearchSession(researchDays[i]);
      return !s || p.session!==researchDays[i] || p.openAt!==s.openAt || p.closeAt!==s.closeAt ||
        !Number.isFinite(p.open)||!Number.isFinite(p.close)||p.open<=0||p.close<=0;
    }))throw Error("Missing historical ETF control");
  return rows.map(row=>{
    const p=prices[row.i];
    return {id:fund+":"+p.session,engineVersion:fedMethod,issuedAt:p.openAt,labelKnownAt:p.closeAt,
      features:fedFeatures(prices,row),up:p.close>p.open?1:0};
  });
}

export function fedFolds(){
  return Array.from({length:33},(_,i)=>({train:fedStart-1+20*i,first:fedStart+20*i,end:fedStart+20*i+20}));
}
export function predictFed(rows:TrainingRow[]):Predictions{
  if(rows.length!==total || rows.some((r,i)=>r.engineVersion!==fedMethod||r.features.length!==5||
    !r.features.every(Number.isFinite)||![0,1].includes(r.up)||r.issuedAt>=r.labelKnownAt||
    i>0&&rows[i-1].labelKnownAt>=r.issuedAt))throw Error("Invalid Fed test schedule");
  const p:Predictions={actual:[],frequency:[],control:[],extended:[]};
  for(const {train,first,end} of fedFolds()){
    const past=rows.slice(0,train);
    const share=average(past.map(r=>r.up));
    if(share<=0 || share>=1)throw Error("One-sided sample");
    const full=fitLogisticModel(past,10);
    const base=fitLogisticModel(past.map(r=>({...r,features:r.features.slice(0,4)})),10);
    for(const row of rows.slice(first,end)){
      p.actual.push(row.up);
      p.frequency.push(share);
      p.control.push(predict(base,row.features.slice(0,4)));
      p.extended.push(predict(full,row.features));
    }
  }
  return p;
}

export function fedBound(changes:number[]){
  if(changes.length!==size||!changes.every(Number.isFinite))throw Error("Invalid Fed comparison window");
  const blocks=changes.map((_,i)=>{
    let v=0;
    for(let k=0;k<10;k++)v+=changes[(i+k)%size];
    return v;
  });
  const values=new Float64Array(100_000);
  let seed=20261215;
  for(let draw=0;draw<values.length;draw++){
    let sum=0;
    for(let i=0;i<66;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      sum+=blocks[Math.floor(seed*size/4294967296)];
    }
    values[draw]=sum/size;
  }
  return values.sort()[415];
}

export function scoreFed(group:Group[]){
  if(!(group.length===1 && RANGE_FUNDS.includes(group[0].fund)) &&
    !isDeepStrictEqual(group.map(g=>g.fund),RANGE_FUNDS))throw Error("Expected one or all five Fed study funds");
  for(const {predictions:p} of group){
    if(p.actual.length!==size||!p.actual.every(y=>y===0||y===1)||
      [p.frequency,p.control,p.extended].some(a=>a.length!==size||!a.every(v=>v>=0&&v<=1&&Number.isFinite(v))))
      throw Error("Incomplete Fed comparisons");
  }
  function measure(model:"frequency"|"control"|"extended"){
    const losses=group[0].predictions.actual.map((_,i)=>
      average(group.map(({predictions:p})=>(p[model][i]-p.actual[i])**2)));
    return {losses,brier:average(losses),correct:group.reduce((n,{predictions:p})=>
      n+p.actual.filter((y,i)=>y===Number(p[model][i]>.5)).length,0)};
  }
  const {losses,correct,brier}=measure("extended");
  const comparisons=(["control","frequency"] as const).map(name=>{
    const ref=measure(name),improvements=ref.losses.map((v,i)=>v-losses[i]);
    return {name,brier:ref.brier,correct:ref.correct,gain:average(improvements),lower:fedBound(improvements)};
  });
  return {scope:group.length===1?group[0].fund:"all",targets:size*group.length,
    positive:group.reduce((n,g)=>n+g.predictions.actual.filter(Boolean).length,0),
    brier,correct,comparisons,passed:comparisons.every(c=>c.lower>0&&c.gain>0)};
}
