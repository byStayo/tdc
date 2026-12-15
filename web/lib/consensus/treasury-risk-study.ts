/** Historical research only. No intake, publication or holdout reads. */
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {extendedResearchSession,extendedResearchSessions} from "./extended-research-calendar.ts";
import {fitLogisticModel,predict,type TrainingRow} from "./learning.ts";
import {RANGE_FUNDS,type RangeFund} from "./regular-session-range.ts";
import {measureYieldMovement,type NominalCurve} from "./treasury-rate-risk.ts";
import type {SessionPrice} from "./evaluation.ts";

const key=(rows:unknown)=>createHash("sha256").update(JSON.stringify(rows)).digest("hex");
const final="2026-11-02";
const dates=extendedResearchSessions("2022-01-03",final);
const n=720,first=401,step=20;
export const events=["direction","magnitude"] as const;
export type RiskEvent=typeof events[number];
type Scored={actual:number[]; control:number[]; frequency:number[]; extended:number[]};
type Pair={fund:RangeFund; predictions:Scored};
export const riskDesign="fc9a82b6feb2df96bf5950481912e1eef07baa2dd51b1a38f624214e9ace4c70";

export function priorCurves(levels:NominalCurve[]){
  if(levels.length!==1208 || key(levels)!=="a79c7d0ad71a5840f8ac5726a593be5c903939051ada6f8cf5422b9697f797b5" ||
     dates.length!==1213) throw Error("Different nominal yield or exchange calendar");
  const pos=new Map(levels.map(([date],i)=>[date,i]));
  const rows=dates.flatMap((target,i)=>{
    const prior=dates[i-1],at=pos.get(prior);
    if(i<21 || at===undefined || at<80 || (levels[at+1] && levels[at+1][0]<target))return [];
    const metric=measureYieldMovement(levels.slice(at-80,at+1));
    if(metric.through!==prior||prior>=target)throw Error("Rates must predate the target");
    return [{target,i,metric}];
  });
  if(rows.length!==n+first || key(rows.map(x=>x.target))!=="929621673b7076bcb0adcee9bbb8b3f1e5543b4cdbd5d868362187bce43e683c")
    throw Error("Misaligned rate study targets");
  return rows;
}

// Work in a common decimal unit. For example, 19.80 to 19.602 counts
// as a 1% drop even when the nearest floating-point ratio is below 1%.
function scaled(v:number){
  const fields=/^(\d+)(?:\.(\d{1,12}))?$/.exec(String(v));
  if(!fields || !Number.isFinite(v) || v<=0)throw Error("Invalid private price basis");
  return BigInt(fields[1]+(fields[2]??"").padEnd(12,"0"));
}
export function largeMove(open:number,close:number) {
  const x=scaled(open),y=scaled(close);
  return 100n*(x>y?x-y:y-x)>=x;
}

export function riskInputs(i:number,prices:Pick<SessionPrice,"open"|"close">[],tenChange:number,logRatio:number){
  if(!Number.isInteger(i)||i<21||i>=prices.length || !Number.isSafeInteger(tenChange) || !Number.isFinite(logRatio))
    throw Error("Missing historical inputs");
  const prior=prices.slice(i-21,i-1);
  let up=0,square=0;
  for(const {open,close} of prior) {
    if(![open,close].every(v=>Number.isFinite(v)&&v>0))throw Error("Incomplete prior ETF history");
    up+=Number(close>open);
    square+=(100*(close/open-1))**2;
  }
  return [up/20,Math.sqrt(square/20),tenChange,Math.abs(tenChange),logRatio];
}

export function studyCases(fund:RangeFund,prices:SessionPrice[],curve:ReturnType<typeof priorCurves>,event:RiskEvent):TrainingRow[]{
  if(!RANGE_FUNDS.includes(fund)||!events.includes(event)||prices.length!==dates.length||curve.length!==first+n||
    prices.some((p,i)=>{
      const clock=extendedResearchSession(dates[i])!;
      return p.session!==dates[i]||p.openAt!==clock.openAt||p.closeAt!==clock.closeAt||
        ![p.open,p.close].every(v=>Number.isFinite(v)&&v>0);
    })) throw Error("Unverified ETF history");
  return curve.map(({target,i,metric})=>{
    const p=prices[i];
    if(!p||p.session!==target||dates[i-1]!==metric.through)throw Error("Misdated historical input");
    // These two training-row clock fields are session boundaries for
    // historical ordering. They never enter a witness or published ledger.
    return {id:fund+":"+target,engineVersion:"prelaunch-rate-risk-v1",issuedAt:p.openAt,labelKnownAt:p.closeAt,
      features:riskInputs(i,prices,metric.tenChange,metric.logRatio),
      up:(event==="direction"?p.close>p.open:largeMove(p.open,p.close))?1:0};
  });
}

export function riskFolds() {
  return Array.from({length:n/step},(_,k)=>({train:first-1+k*step,start:first+k*step,end:first+(k+1)*step}));
}
export function riskForecasts(rows:TrainingRow[]):Scored{
  if(rows.length!==n+first||rows.some((r,i)=>r.features.length!==5||!r.features.every(Number.isFinite)||
    ![0,1].includes(r.up)||r.labelKnownAt<=r.issuedAt||(i>0&&rows[i-1].labelKnownAt>=r.issuedAt)))
    throw Error("Invalid risk training window");
  const answers:Scored={actual:[],control:[],frequency:[],extended:[]};
  const control=rows.map(r=>({...r,features:r.features.slice(0,4)}));
  for(const {train,start,end} of riskFolds()){
    const block=rows.slice(0,train), frequency=block.reduce((v,r)=>v+r.up,0)/train;
    if(frequency<=0||frequency>=1)throw Error("Insufficient event variation");
    const base=fitLogisticModel(control.slice(0,train),10),extra=fitLogisticModel(block,10);
    for(let i=start;i<end;i++){
      answers.actual.push(rows[i].up);
      answers.control.push(predict(base,control[i].features));
      answers.frequency.push(frequency);
      answers.extended.push(predict(extra,rows[i].features));
    }
  }
  return answers;
}

// Pre-sum the 10-day blocks. Repeat the same sequence for each comparison
// and keep all five funds on the same historical dates.
export function riskBound(values:number[]) {
  if(values.length!==n||!values.every(Number.isFinite))throw Error("Expected 720 matched losses");
  const blocks=values.map((_,i)=>{
    let v=0;
    for(let k=0;k<10;k++)v+=values[(i+k)%n];
    return v;
  });
  let state=20261215;
  const samples=new Float64Array(100_000);
  for(let draw=0;draw<samples.length;draw++){
    let total=0;
    for(let b=0;b<72;b++){
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      total+=blocks[Math.floor(n*state/4294967296)];
    }
    samples[draw]=total/n;
  }
  return samples.sort()[208];
}

const average=(xs:number[])=>xs.reduce((v,x)=>v+x,0)/xs.length;
export function scoreRisk(group:Pair[]){
  if(!(group.length===1&&RANGE_FUNDS.includes(group[0].fund)) &&
    !isDeepStrictEqual(group.map(row=>row.fund),RANGE_FUNDS))throw Error("Unmatched risk funds");
  for(const {predictions:p} of group){
    if(p.actual.length!==n||!p.actual.every(x=>x===1||x===0)||
        [p.control,p.frequency,p.extended].some(a=>a.length!==n||!a.every(x=>Number.isFinite(x)&&x>=0&&x<=1)))
      throw Error("Incomplete risk comparison");
  }
  type Reference="control"|"frequency"|"extended";
  function metric(k:Reference){
    const daily=group[0].predictions.actual.map((_,i)=>
      average(group.map(({predictions:p})=>(p[k][i]-p.actual[i])**2)));
    const correct=group.reduce((s,{predictions:p})=>
      s+p.actual.filter((x,j)=>Number(p[k][j]>.5)===x).length,0);
    return {daily,correct,brier:average(daily)};
  }
  const {daily,correct,brier}=metric("extended");
  const comparisons=(["control","frequency"] as const).map(name=>{
    const ref=metric(name),delta=ref.daily.map((x,i)=>x-daily[i]);
    return {name,correct:ref.correct,brier:ref.brier,gain:average(delta),lower:riskBound(delta)};
  });
  return {scope:group.length===1?group[0].fund:"all",targets:n*group.length,
    positive:group.reduce((s,r)=>s+r.predictions.actual.filter(Boolean).length,0),correct,brier,
    comparisons,passed:comparisons.every(c=>c.gain>.01&&c.lower>0)};
}
