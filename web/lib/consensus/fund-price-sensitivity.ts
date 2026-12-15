import {isDeepStrictEqual} from "node:util";
import {allChannels} from "../../scripts/fifteen-calendar.ts";
import {archiveDates} from "./prelaunch-bar-history.ts";
import {protocol,type FundHistory} from "./fund-calendar-data.ts";
import {checkCalendar,fitCalendar,include} from "./fund-calendar-fit.ts";
import {withoutLabels} from "./fifteen-walk.ts";
import type {Bar,ComparisonInput} from "./fund-price-inputs.ts";

const technical=allChannels.indexOf("technicals");
const date=(r:{issuedAt:string})=>r.issuedAt.slice(0,10);
const label=(r:Bar)=>r.close>r.open?1 as const:0 as const;
const logReturn=(r:Bar)=>Math.log(r.close/r.open);
const valid=(r:Bar)=>Number.isFinite(r.open)&&Number.isFinite(r.close)&&r.open>0&&r.close>0;
const cent=(a:number,b:number)=>Math.abs(a-b)<=.01+Number.EPSILON*Math.max(a,b);

export function measurement(first:Bar,second:Bar){
  if(first.session!==second.session||!valid(first)||!valid(second))
    throw Error("Price comparison needs a shared session and positive finite prices");
  const sign=(r:Bar)=>Math.sign(r.close-r.open);
  return {session:first.session,open:first.open===second.open,close:first.close===second.close,
    bothWithinCent:cent(first.open,second.open)&&cent(first.close,second.close),
    sameSign:sign(first)===sign(second),sameLabel:label(first)===label(second),
    firstTie:sign(first)===0,secondTie:sign(second)===0};
}
type Measurement=ReturnType<typeof measurement>;

function summary(pairs:Measurement[]){
  const count=(k:Exclude<keyof Measurement,"session">)=>pairs.filter(p=>p[k]).length;
  return {n:pairs.length,open:count("open"),close:count("close"),bothWithinCent:count("bothWithinCent"),
    sameSign:count("sameSign"),sameLabel:count("sameLabel"),firstTies:count("firstTie"),secondTies:count("secondTie")};
}

export function replaceSeries({g,prices,prior,bars,days}:ComparisonInput){
  checkCalendar(g);
  const dates=g.data.map(date);
  const tests=days.map(d=>d.day);
  if(technical<0||!isDeepStrictEqual(tests,dates.filter(d=>d>=protocol.boundaries[0]))||
     !isDeepStrictEqual(prices.map(b=>b.session),archiveDates)||!isDeepStrictEqual(bars.map(b=>b.session),archiveDates)
     ||prior.length!==dates.length)throw Error("Different opening or forecast calendar");
  const pairs=bars.map((bar,i)=>measurement(prices[i],bar));
  const where=new Map(archiveDates.map((d,i)=>[d,i]));
  const ties:string[]=[];
  let changedTechnicals=0;
  const data=g.data.map((row,j)=>{
    const day=dates[j],i=where.get(day);
    if(!i||prior[j]!==archiveDates[i-1]||prices[i-1].closeAt>=row.issuedAt||
        prices[i].openAt<=row.issuedAt||prices[i].closeAt!==row.labelKnownAt||
        row.features[technical]!==logReturn(prices[i-1])||row.up!==label(prices[i])||
        g.ties.includes(day)!==pairs[i].firstTie)
      throw Error("Changed price, label, or date of the prior technical input");
    const features=[...row.features];
    features[technical]=logReturn(bars[i-1]);
    if(features[technical]!==row.features[technical])changedTechnicals++;
    if(pairs[i].secondTie)ties.push(day);
    return {...row,features,up:label(bars[i])};
  });
  const replacement={...g,data,ties};
  checkCalendar(replacement);
  const model=dates.map(d=>pairs[where.get(d)!]);
  const separate=model.length-tests.length;
  const evidence={fund:g.fund,all:summary(pairs),model:summary(model),initial:summary(model.slice(0,separate)),
    test:summary(model.slice(separate)),changedTechnicals,
    mismatches:pairs.filter(p=>!p.open||!p.close).map(p=>({...p,
      segment:tests.includes(p.session)?"test":dates.includes(p.session)?"initial":"outside"}))};
  return {replacement,evidence};
}

type Probabilities=Record<string,number>;
export const predictors=["joint","equal","majority",...allChannels.map(s=>"only-"+s),"always-up","coin"];
function probabilities(values:Probabilities,votes:number){
  const singles=allChannels.map(k=>values["only-"+k]);
  if(singles.length!==15||votes!==singles.filter(p=>p>.5).length||
    values.equal!==singles.reduce((s,p)=>s+p,0)/15)throw Error("Changed single-family forecasts");
  const all:Probabilities={...values,majority:votes/15,"always-up":1,coin:.5};
  if(!predictors.every(k=>Number.isFinite(all[k])&&all[k]>=0&&all[k]<=1))
    throw Error("Incomplete or invalid forecast");
  return Object.fromEntries(predictors.map(k=>[k,all[k]]));
}

/** The only source for a forward fit is the earlier portion of this fund's
 * replacement history. The prediction runner cannot see the test labels. */
export function refitSeries(g:FundHistory){
  checkCalendar(g);
  return protocol.boundaries.flatMap((day,i)=>{
    const history=g.data.filter(r=>date(r)<day);
    const next=withoutLabels(g.data.filter(r=>include(i,date(r))));
    const fit=fitCalendar(history,next);
    return next.map((row,j)=>({day:date(row),fold:i,
      predictions:probabilities({...Object.fromEntries(fit.fits.map(f=>[f.id,f.forecasts[j]])),
        equal:fit.equal[j]},fit.votes[j])}));
  });
}

export function metrics(p:number[],y:number[]){
  if(!y.length||p.length!==y.length||![...y].every(v=>v===0||v===1)||
    ![...p].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw Error("Invalid probability or outcome series");
  return {hits:p.filter((v,i)=>Number(v>.5)===y[i]).length,
    brier:p.reduce((s,v,i)=>s+(v-y[i])**2,0)/p.length};
}

export function compareScores(input:ComparisonInput,replacement:FundHistory,retrained:ReturnType<typeof refitSeries>){
  const old=input.days;
  const next=replacement.data.filter(r=>date(r)>=protocol.boundaries[0]);
  const y=old.map(r=>r.up),z=next.map(r=>r.up);
  if(replacement.fund!==input.g.fund||next.length!==old.length||retrained.length!==old.length||
    old.some(({day,fold},i)=>date(next[i])!==day||retrained[i].day!==day||retrained[i].fold!==fold))
    throw Error("Different second-source forecast dates");
  const frozen=old.map(r=>probabilities(r.extended,r.votes));
  const fits=predictors.map(id=>{
    const p=frozen.map(set=>set[id]),q=retrained.map(r=>r.predictions[id]);
    return {id,original:metrics(p,y),rescored:metrics(p,z),refit:metrics(q,z),
      changedCalls:p.filter((v,i)=>(v>.5)!==(q[i]>.5)).length,
      meanProbabilityChange:p.reduce((s,v,i)=>s+Math.abs(v-q[i]),0)/p.length};
  });
  return {fund:input.g.fund,n:y.length,firstUp:y.filter(Boolean).length,secondUp:z.filter(Boolean).length,fits};
}
