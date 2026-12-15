/** Retrospective only. The last target predates every public issue and reservation. */
import {extendedResearchSession,extendedResearchSessions} from "./extended-research-calendar.ts";
import {trendDates} from "./etfiq-technical-reader.ts";
import type {SessionPrice} from "./evaluation.ts";

export const rsiSession="2026-12-14";
export const firstRsiTarget="2025-12-15";
const final="2026-11-02",initial=100,draws=50_000;
const source=trendDates(rsiSession),targets=extendedResearchSessions(firstRsiTarget,final);
export const rsiDirection=(value:number)=>value>=55?1:value<=45?-1:0;
export function rsiCases(values:number[],bars:SessionPrice[]){
  if(values.length!==252||values.some(x=>!Number.isFinite(x)||x<0||x>100)||
    source[0]!=="2025-12-12"||bars.length!==222||targets.length!==bars.length)
    throw Error("Different ETFIQ historical sample");
  return targets.map((target,i)=>{
    const clock=extendedResearchSession(target)!,bar=bars[i];
    if(source[i+1]!==target||extendedResearchSession(source[i])!.closeAt>=clock.openAt||
      !bar||bar.session!==target||bar.openAt!==clock.openAt||bar.closeAt!==clock.closeAt||
      ![bar.open,bar.close].every(x=>Number.isFinite(x)&&x>0))throw Error("Unverified next-session comparison");
    return {target,decision:rsiDirection(values[i]),up:bar.close>bar.open,tie:bar.close===bar.open};
  });
}

type Cases=ReturnType<typeof rsiCases>;
function bounds(mask:number[],fixedGain:number[],upGain:number[]){
  let state=20261215;
  const n=mask.length, fixed=new Float64Array(draws),up=new Float64Array(draws);
  for(let k=0;k<draws;k++){
    let a=0,b=0,d=0;
    for(let offset=0;offset<n;offset+=10){
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      const start=Math.floor(state*n/4294967296);
      for(let j=0;j<10&&offset+j<n;j++){
        const i=(start+j)%n;
        d+=mask[i];a+=fixedGain[i];b+=upGain[i];
      }
    }
    fixed[k]=d?a/d:-1;
    up[k]=d?b/d:-1;
  }
  return {fixed:fixed.sort()[250],alwaysUp:up.sort()[250]};
}

export function rsiEvidence(rows:Cases){
  if(rows.length!==targets.length||!rows.every((row,i)=>row.target===targets[i]))
    throw Error("Different ETFIQ price calendar");
  const trainingRises=rows.slice(0,initial).filter(x=>x.up).length;
  const test=rows.slice(initial),pick=trainingRises>initial/2;
  const mask=test.map(c=>Number(c.decision!==0));
  const correct=test.map(c=>Number(c.decision!==0&&(c.decision>0)===c.up));
  const fixed=test.map((c,i)=>mask[i]*Number(c.up===pick));
  const up=test.map((c,i)=>mask[i]*Number(c.up));
  const total=(ns:number[])=>ns.reduce((s,x)=>s+x,0);
  const lowerBounds=bounds(mask,correct.map((x,i)=>x-fixed[i]),correct.map((x,i)=>x-up[i]));
  const higher=test.filter(c=>c.decision>0).length,lower=test.filter(c=>c.decision<0).length;
  const decided=higher+lower;
  return {trainingRises,firstTest:test[0].target,lastTest:test.at(-1)!.target,testDates:test.length,
    decided,skipped:test.length-decided,ties:test.filter(c=>c.tie).length,
    higher,lower,higherCorrect:test.filter(c=>c.decision>0&&c.up).length,
    lowerCorrect:test.filter(c=>c.decision<0&&!c.up).length,
    correct:total(correct),fixedCorrect:total(fixed),upCorrect:total(up),lowerBounds,
    researchPass:decided>=60&&higher>=20&&lower>=20&&lowerBounds.fixed>0&&lowerBounds.alwaysUp>0};
}
