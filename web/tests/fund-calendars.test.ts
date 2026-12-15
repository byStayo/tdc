import test from "node:test";
import assert from "node:assert/strict";
import {protocol,type FundHistory} from "../lib/consensus/fund-calendar-data.ts";
import {origins,projections,withoutLabels} from "../lib/consensus/fifteen-walk.ts";
import {checkCalendar,fitCalendar,include,type FundPredictions} from "../lib/consensus/fund-calendar-fit.ts";
import {calendarOutcomes,clears,fundBounds} from "../lib/consensus/fund-calendar-score.ts";

// The synthetic fixture exercises chronological checks, not exchange eligibility.
function sample():FundHistory {
  const at=(day:string,i:number)=>new Date(Date.parse(day)+86400000*i).toISOString().slice(0,10);
  const days:string[]=[],extra:string[]=[];
  function interval(first:string,total:number,common:number){
    for(let i=0;i<total;i++){
      days.push(at(first,i));
      if(i>=common)extra.push(at(first,i));
    }
  }
  interval("2024-01-04",149,125);
  protocol.boundaries.forEach((d,i)=>interval(d,i<3?37:38,25));
  return {fund:"SPY",extra,ties:[],data:days.map((d,i)=>({
    id:"SPY:"+d,issuedAt:d+"T12:00:00.000Z",labelKnownAt:d+"T20:00:00.000Z",
    engineVersion:"synthetic",features:Array.from({length:15},(_,j)=>(j+i)%7),up:i%2?1:0,
  }))};
}

function fake(s:FundHistory):FundPredictions {
  return {fund:s.fund,folds:protocol.boundaries.map((first,i)=>{
    const days=s.data.map(r=>r.issuedAt.slice(0,10)).filter(d=>include(i,d));
    const past=s.data.filter(r=>r.issuedAt.slice(0,10)<first);
    function fit(h:FundHistory["data"]){
      return {start:h.length,fitEnds:h.at(-26)!.labelKnownAt,selectStarts:h.at(-25)!.issuedAt,selectEnds:h.at(-1)!.labelKnownAt,
        prevalence:h.filter(row=>row.up).length/h.length,equal:days.map(()=>.5),votes:days.map(()=>0),
        fits:projections.map(({id})=>({id,forecasts:days.map(()=>.5),losses:[.5,.5,.6,.6],penalty:.01}))};
    }
    return {days,fixed:fit(past.filter(r=>!s.extra.includes(r.issuedAt.slice(0,10)))),extended:fit(past)};
  })};
}

test("the extra history never moves the split or changes a matched forecast date",()=>{
  const s=sample(),packet=fake(s);
  checkCalendar(s);
  const rows=calendarOutcomes(s,packet);
  assert.equal(rows.length,225);
  assert.equal(rows.filter(r=>r.extra).length,75);
  for(const [i,n] of origins.entries()){
    assert.equal(rows.filter(r=>r.fold===i && !r.extra).length,25);
    assert.equal(packet.folds[i].fixed.start,n);
    assert.ok(packet.folds[i].extended.start>n);
  }
  assert.ok(rows.every(row=>row.votes===0));
});

test("invalid clocks, missing families, unseen dates and test labels must be rejected before a fit",()=>{
  const g=sample();
  for(const edit of [(v:FundHistory)=>v.data[1].labelKnownAt=v.data[2].issuedAt,
    (v:FundHistory)=>v.data.splice(2,1),(v:FundHistory)=>v.extra.reverse(),
    (v:FundHistory)=>v.ties.push(v.data[1].issuedAt.slice(0,10)),(v:FundHistory)=>v.data[67].features.pop(),
    (v:FundHistory)=>v.data[120].features[3]=NaN,(v:FundHistory)=>v.data.reverse()]){
    const s=structuredClone(g);
    edit(s);assert.throws(()=>checkCalendar(s));
  }
  const h=g.data.slice(0,125),upcoming=g.data.slice(125,150);
  assert.throws(()=>fitCalendar(h,upcoming));
  assert.throws(()=>fitCalendar(h,withoutLabels(g.data.slice(124,149))));
  assert.throws(()=>fitCalendar(h,withoutLabels(g.data.slice(125,149))));
});

test("daily predictions require every sealed feature set, training frequency and validation choice",()=>{
  const g=sample(),p=fake(g);
  for(const edit of [(f:FundPredictions)=>f.folds[1].days.reverse(),(f:FundPredictions)=>f.folds[2].fixed.votes[0]=1,
    (f:FundPredictions)=>f.folds[2].fixed.fits.reverse(),(f:FundPredictions)=>f.folds[4].extended.selectEnds="",
    (f:FundPredictions)=>f.folds[2].fixed.fits[4].penalty=.1,
    (f:FundPredictions)=>f.folds[0].extended.prevalence=1,
    (f:FundPredictions)=>f.folds[3].extended.fits[7].forecasts[7]=NaN,
    (f:FundPredictions)=>f.folds[3].extended.equal[3]=.9]){
    const q=structuredClone(p);edit(q);assert.throws(()=>calendarOutcomes(g,q));
  }
});

test("paired bounds truncate the last block and require all simultaneous controls",()=>{
  const fn=fundBounds(13);
  assert.throws(()=>fn(Array(12).fill(.5)));
  assert.throws(()=>fn(Array(13).fill(NaN)));
  assert.deepEqual(fn(Array(13).fill(-.25)),{gain:-.25,lower:-.25});
  const sample=Array.from({length:13},(_,i)=>i/16);
  const values:number[]=[];
  let seed=20261215n;
  for(let d=0;d<50000;d++){
    const simulated:number[]=[];
    for(let n=0;n<2;n++){
      seed=(1664525n*seed+1013904223n)%(2n**32n);
      const start=Number((seed*13n)>>32n);
      simulated.push(...sample.slice(start).concat(sample).slice(0,10));
    }
    values.push(simulated.slice(0,13).reduce((a,b)=>a+b,0)/13);
  }
  assert.equal(fn(sample).lower,values.sort((a,b)=>a-b)[8]);
  const valid=Array.from({length:6},()=>({gain:.011,lower:.0001}));
  assert.ok(clears(valid,6)&&clears(valid.slice(0,3),3));
  assert.ok(!clears(valid.slice(0,5),6));
  for(const change of [{gain:.01},{lower:0},{lower:Infinity},{gain:NaN}])
    assert.ok(!clears([{...valid[0],...change},...valid.slice(1)],6));
});
