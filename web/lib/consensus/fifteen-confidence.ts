/** Private historical sensitivity. Never exported as a production forecaster. */
import {channels} from "./confluence-study.ts";
import {extendedResearchSession} from "./extended-research-calendar.ts";
import {fundBounds} from "./fund-calendar-score.ts";
import {newYorkTimestamp} from "./time.ts";

type Input={day:string;joint:number;calls:readonly number[]};
export type ComparisonDay=Input & {
  up:0|1; equal:number; votes:number; twelve:number; macro:number; prevalence:number;
};
type History={evidence:number;deviation:number};
const slope=(s:History)=>Math.max(0,Math.min(1,s.evidence/(.25+s.deviation)));
const mean=(a:number[])=>a.reduce((s,v)=>s+v,0)/a.length;
const probability=(p:number)=>Number.isFinite(p)&&p>=0&&p<=1;
const validLabel=(y:number)=>y===0||y===1;
const loss=(p:number,y:number)=>(p-y)**2;

export function reliabilityPath(days:Input[],settled:(day:string)=>number){
  if(!days.length)throw Error("No forecasts");
  const history=Array.from({length:16},():History=>({evidence:0,deviation:0}));
  const forecasts:{day:string;joint:number;calls:number[];equal:number}[]=[];
  let prior="";
  for(const row of days){
    const at=newYorkTimestamp(row.day.replaceAll("-","")+"T080000");
    const clock=extendedResearchSession(row.day);
    const values=[row.joint,...row.calls];
    if(!clock||!at||at<=prior||at>=clock.openAt||clock.openAt>=clock.closeAt||
        values.length!==16||!values.every(probability))throw Error("Invalid date or probability");
    const [joint,...calls]=values.map((p,i)=>.5+slope(history[i])*(p-.5));
    forecasts.push({day:row.day,joint,calls,equal:mean(calls)});
    // Only now can this session update the next forecast. Neither the new
    // values nor the label reader are shared across runs or instruments.
    const y=settled(row.day);
    if(!validLabel(y))throw Error("Missing completed outcome");
    for(const [i,p] of values.entries()){
      history[i].evidence+=(p-.5)*(y-.5);
      history[i].deviation+=(p-.5)**2;
    }
    prior=clock.closeAt;
  }
  return {forecasts,final:history.map(slope)};
}

export function confidenceMetrics(p:number[],y:number[]){
  if(!y.length||p.length!==y.length||![...p].every(probability)||![...y].every(validLabel))
    throw Error("Expected a complete scored series");
  const brier=mean(p.map((v,i)=>loss(v,y[i])));
  const confidence=mean(p.map(v=>(v-.5)**2));
  const alignment=2*mean(p.map((v,i)=>(v-.5)*(y[i]-.5)));
  if(Math.abs(brier-(.25+confidence-alignment))>1e-12)throw Error("Probability decomposition failed");
  const abstentions=p.filter(v=>v===.5).length;
  const hits=p.filter((v,i)=>v!==.5&&Number(v>.5)===y[i]).length;
  return {brier,confidence,alignment,abstentions,hits,calls:p.length-abstentions};
}

export function scoreConfidence(data:ComparisonDay[]){
  if(data.some(d=>d.equal!==mean([...d.calls])||d.votes!==d.calls.filter(p=>p>.5).length||
    ![d.twelve,d.prevalence,d.macro].every(probability)))throw Error("Wrong comparison controls");
  const outcomes=new Map(data.map(d=>[d.day,d.up]));
  const {forecasts,final}=reliabilityPath(data.map(({day,joint,calls})=>({day,joint,calls})),d=>outcomes.get(d)!);
  const y=data.map(d=>d.up);
  const bounds=fundBounds(data.length);
  const historical=data.map(d=>({joint:d.joint,equal:d.equal,majority:d.votes/15,
    twelve:d.twelve,macro:d.macro,technicals:d.calls[channels.indexOf("technicals")],prevalence:d.prevalence,coin:.5}));
  const controls=Object.keys(historical[0]) as (keyof typeof historical[number])[];
  const methods=(["joint","equal"] as const).map(name=>{
    const raw=data.map(d=>d[name]);
    const adjusted=forecasts.map(d=>d[name]);
    const comparisons=controls.map(control=>({control,...bounds(historical.map((d,i)=>
      loss(d[control],y[i])-loss(adjusted[i],y[i])))}));
    return {name,raw:confidenceMetrics(raw,y),adjusted:confidenceMetrics(adjusted,y),
      comparisons,cleared:comparisons.every(c=>c.gain>.01&&c.lower>0)};
  });
  const families=final.slice(1).map((factor,k)=>({factor,coin:.25,
    raw:confidenceMetrics(data.map(d=>d.calls[k]),y),
    adjusted:confidenceMetrics(forecasts.map(d=>d.calls[k]),y)}));
  return {forecasts,summary:{n:data.length,methods,families,jointFactor:final[0]}};
}
