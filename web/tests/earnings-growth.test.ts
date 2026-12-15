import {strict as assert} from "node:assert";
import test from "node:test";
import {earningsChanges,earningsPanel,earningsWindow,full, type Pair} from "../scripts/earnings-pair-window.ts";
import {earningsTestInputs} from "../scripts/research-earnings-growth.ts";
import {extendedResearchSession} from "../lib/consensus/extended-research-calendar.ts";
import {evaluateAddition} from "../scripts/evaluate-historical-addition.ts";

const cik=(n:number)=>String(n).padStart(10,"0");
const doc=(n:number,y:string,i:number)=>cik(n)+"-"+y+"-"+String(i).padStart(6,"0");
function pair(id:number):Pair[]{
  return [
    [cik(id),doc(id,"21",1),"2021-01-07","2020-12-31",2021,"Q1",100,500,450,doc(id,"21",2),"2021-01-05"],
    [cik(id),doc(id,"22",1),"2022-01-10","2021-12-31",2022,"Q1",id===1?80:110,600,500,doc(id,"22",2),"2022-01-06"],
  ];
}
const panel=()=>[...pair(1), ...pair(2), ...pair(3)];
const changed=(x:Pair,i:number,v:number|string)=>x.map((val,j)=>j===i?v:val) as Pair;

test("the later SEC filing starts a five-session window, even when all three announcements are already available",()=>{
  const sample=earningsPanel(panel());
  assert.equal(sample.compared,3);
  assert.deepEqual(sample.rows.map(r=>r.target),["2022-01-11","2022-01-12","2022-01-13","2022-01-14","2022-01-18"]);
  assert.deepEqual(sample.rows.map(r=>[r.profit,r.sales,r.firms]),Array(5).fill([1,3,3]));
  assert.equal(sample.rows[0].at,"2022-01-11T13:00:00.000Z");
  assert.equal(sample.rows.at(-1)?.from,"2022-01-10");
  assert.deepEqual(earningsPanel(panel().reverse()),sample);
});

test("multiple announcements about a single filing cannot multiply the contribution",()=>{
  const current=pair(1)[1], duplicate=changed(current,9,doc(1,"22",5));
  const rows=earningsPanel(panel());
  assert.deepEqual(earningsPanel([...panel(),duplicate]).rows,rows.rows);
  const conflict=earningsPanel([...panel(),changed(duplicate,6,117)]);
  assert.equal(conflict.conflicts,1);
  assert.equal(conflict.rows.length,0);
  const later=changed(changed(duplicate,2,"2022-01-20"),1,doc(1,"22",6));
  assert.deepEqual(earningsPanel([...panel(),later]).rows,rows.rows);
  const daily=earningsChanges(panel()).rows;
  assert.equal(earningsWindow([...daily,daily[0]]),null);
});

test("only same-quarter, like-period, exactly matched sales comparisons qualify",()=>{
  const [before,after]=pair(1);
  for(const [index,item] of [[3,"2021-12-24"],[4,2023],[5,"Q2"],[8,501]] as const){
    assert.equal(earningsChanges([before,changed(after,index,item)]).rows.length,0);
  }
  const tie=earningsChanges([before,changed(changed(after,6,100),7,500)]).rows;
  assert.equal(tie[0].sales,0);
  assert.equal(tie[0].profit,0);
  for(const [index,item] of [[10,"2022-01-11"],[10,"2021-12-31"],[2,"2022-03-08"],[5,"FY"],[7,0],[8,2.1],[6,Infinity]] as const){
    assert.throws(()=>earningsChanges([before,changed(after,index,item)]));
  }
  assert.throws(()=>earningsChanges([before,after,after]));
});

test("model features are known by 8 a.m. and the bond test has the registered opposite sign",()=>{
  const first=earningsPanel(panel()).rows.slice(0,1);
  const bars=full.slice(0,7).map((date,i)=>({...extendedResearchSession(date)!,open:100,close:i===6?99:101}));
  const equity=earningsTestInputs("SPY", first,bars)[0];
  assert.equal(equity.up,0);
  assert.deepEqual(equity.features.slice(-2),[1/3,1]);
  const bond=earningsTestInputs("TLT",first,bars)[0];
  assert.deepEqual(bond.features.slice(-2),[-1/3,-1]);
  const other=bars.map((r,i)=>i===6?{...r,close:102}:r);
  assert.deepEqual(earningsTestInputs("SPY",first,other),[{...equity,up:1}]);
  assert.throws(()=>earningsTestInputs("SPY",[{...first[0],through:"2022-01-07"}],bars));
  assert.throws(()=>earningsTestInputs("SPY",[{...first[0],firms:2}],bars));
  assert.deepEqual(earningsTestInputs("SPY",first,bars.slice(1)),[equity]);
  assert.throws(()=>earningsTestInputs("SPY",first,bars.slice(2)));
  assert.throws(()=>earningsTestInputs("SPY",first,[...bars,bars[0]]));
  assert.throws(()=>evaluateAddition([equity],"SPY",equity.engineVersion));
});
