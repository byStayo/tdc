import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { extendedResearchSession, extendedResearchSessions } from "./extended-research-calendar.ts";
import { digest } from "./history.ts";
import { brierScore, fitLogisticModel, predict, type TrainingRow } from "./learning.ts";
import { pairedLossEvidence } from "./learning-audit.ts";
import { oneDay, pairPolicy, readPairs, type FlowPacket } from "./paired-flow-source.ts";
import { boundary, prelaunchPrices } from "./prelaunch-domestic-prices.ts";
import { RANGE_FUNDS, type RangeFund } from "./regular-session-range.ts";

const method="etfiq-pairs-prior-session-body-v1";
const plan="54c3f7cad3ad8f8f451da815546a6895e8e18fb91e253793056de8ea914d99c2";
const sources="93956aaab514e77b8630ef8b4fecd9e53974beb353ba3d87b24af5ef6d8f088f";
const controls=["prior","prevalence","coin"] as const;
const alpha=0.01/(5*3);
const mean=(values:number[])=>values.reduce((a,b)=>a+b,0)/values.length;
const full=(day:string)=>{
  const c=extendedResearchSession(day);
  return !!c&&Date.parse(c.closeAt)-Date.parse(c.openAt)===390*60000;
};

export function flowDifference(plus:number,minus:number){
  const size=Math.abs(plus)+Math.abs(minus);
  if(![plus,minus,size].every(Number.isSafeInteger))throw Error("Invalid paired creation amounts");
  return size===0?0:(plus-minus)/size;
}

// Price-free availability check. Do not use the last 11 days as a substitute
// for the missing direct history. The two designs keep separate counts.
export function eligiblePairWindows(packet:FlowPacket){
  const {series}=packet.data;
  const days=extendedResearchSessions("2025-04-22",pairPolicy.window[1]);
  const dates=days.map(full);
  let possible=0,ordinary=0,original=0;
  const gaps=Object.fromEntries(series.map(s=>[s.ticker,0]));
  const rows=[];
  for(const [i,t] of days.entries()){
    if(t<pairPolicy.window[0])continue;
    possible++;
    if(i<3||!dates.slice(i-3,i+1).every(Boolean))continue;
    ordinary++;
    const [nav,effective,previous]=days.slice(i-3,i);
    const available=series.map(s=>{
      const flow=oneDay(s,effective,nav);
      if(flow===null)gaps[s.ticker]++;
      return flow;
    });
    if(available.every(v=>v!==null))original++;
    if(available.some((x,j)=>j%3!==0&&x===null))continue;
    const values=RANGE_FUNDS.map((f,j)=>{
      if(series[3*j].ticker!==f)throw Error("Reordered flow series");
      return flowDifference(available[3*j+1]!,available[3*j+2]!);
    });
    rows.push({nav,effective,previous,t,values});
  }
  const counts={possible,ordinary,original,alternate:rows.length};
  if(!isDeepStrictEqual(counts,{possible:376,ordinary:364,original:11,alternate:360}))
    throw Error("Revisit coverage before accessing historical prices");
  return {counts,gaps,rows};
}

export function comparePairedFlows(fund:RangeFund,data:TrainingRow[]){
  const train=data.slice(0,200),validate=data.slice(200,260),test=data.slice(260);
  if(test.length!==100||data.some((r,i)=>r.engineVersion!==method||r.id!==fund+":"+r.issuedAt.slice(0,10)||
      r.features.length!==2||!r.features.every(v=>Number.isFinite(v)&&Math.abs(v)<=1)||
      !Number.isInteger(r.features[0])||![0,1].includes(r.up)||
      !(r.issuedAt<r.labelKnownAt&&r.labelKnownAt<boundary)||i>0&&r.issuedAt<=data[i-1].labelKnownAt)||
      [0,1].some(j=>new Set(train.map(r=>r.features[j])).size<2)||new Set(train.map(r=>r.up)).size!==2)
    throw Error("Invalid history or training variation for "+fund);
  const truth=test.map(r=>r.up);
  const loss=(p:number[])=>p.map((n,i)=>(n-truth[i])**2);
  const hits=(p:number[])=>p.filter((n,i)=>Number(n>.5)===truth[i]).length;
  function fit(n:1|2){
    const fitted=train.map(r=>({...r,features:r.features.slice(0,n)}));
    const result=[.01,.1,1,10].map(penalty=>{
      const m=fitLogisticModel(fitted,penalty);
      return {m,error:brierScore(validate,r=>predict(m,r.features.slice(0,n)))};
    }).sort((a,b)=>a.error-b.error)[0].m;
    const predictions=test.map(r=>predict(result,r.features.slice(0,n)));
    return {predictions,weight:result.weights.at(-1)!,penalty:result.regularization};
  }
  const combined=fit(2),prior=fit(1);
  const rate=mean(train.map(r=>r.up));
  const predictions={combined:combined.predictions,prior:prior.predictions,
    prevalence:test.map(()=>rate),coin:test.map(()=>.5)};
  const residual=loss(predictions.combined);
  const comparisons=controls.map(control=>{
    const other=loss(predictions[control]);
    const paired=pairedLossEvidence(other.map((v,i)=>v-residual[i]),[method,plan,fund,control].join(":"),alpha);
    return {control,hits:hits(predictions[control]),brier:mean(other),...paired};
  });
  const pass=combined.weight>0&&comparisons.every(c=>c.meanImprovement>.01&&c.interval95[0]>0&&c.pValue<=alpha);
  const summary={fund,priorPenalty:prior.penalty,penalty:combined.penalty,weight:combined.weight,
    brier:mean(residual),hits:hits(predictions.combined),comparisons,pass};
  return {summary,predictions};
}

export async function pairedFlowReview(root:string,asOf:string){
  const policy=await readFile(join(root,"docs/OPPOSING_FUND_FLOWS.md"));
  const packet=await readPairs(root,"prelaunch",asOf);
  if(!packet||packet.sha256!==sources||createHash("sha256").update(policy).digest("hex")!==plan||
      boundary!==pairPolicy.cutoff)throw Error("Pair panel or policies changed");
  const {counts,gaps,rows}=eligiblePairWindows(packet);
  const prices=await prelaunchPrices(root);
  const checks=prices.map(({fund,prices,hash},i)=>{
    if(fund!==RANGE_FUNDS[i])throw Error("Changed price chronology");
    const tape=new Map(prices.map(p=>[p.session,p]));
    const data=rows.map(({t,previous,values}):TrainingRow=>{
      const current=tape.get(t),prior=tape.get(previous);
      const clock=extendedResearchSession(t)!;
      if(!current||!prior||current.openAt!==clock.openAt||current.closeAt!==clock.closeAt||
          prior.closeAt>=current.openAt||prior.closeAt!==extendedResearchSession(previous)!.closeAt)
        throw Error("Changed split or session basis");
      return {id:fund+":"+t,engineVersion:method,issuedAt:current.openAt,labelKnownAt:current.closeAt,
        up:current.close>current.open?1:0,features:[Math.sign(prior.close-prior.open),values[i]]};
    });
    return {priceControl:hash,...comparePairedFlows(fund,data)};
  });
  const results=checks.map(c=>c.summary);
  const summary={method,plan,sources,counts,gaps,originalScore:null,train:200,validate:60,test:100,
    first:rows[0].t,trainThrough:rows[199].t,testFrom:rows[260].t,last:rows.at(-1)!.t,
    passed:results.filter(r=>r.pass).length,results,promoted:false};
  return {summary,dates:rows.map(({nav,effective,previous,t})=>[nav,effective,previous,t]),
    priceControls:checks.map(c=>c.priceControl),predictions:checks.map(c=>c.predictions)};
}
