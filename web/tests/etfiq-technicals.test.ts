import test from "node:test";
import assert from "node:assert/strict";
import {readTechnicalFund,trendDates,validateTechnicalPage} from "../lib/consensus/etfiq-technical-reader.ts";
import {etfiqTechnicals,replaceTechnicals,validateTechnicals,technicalPage} from "../lib/consensus/etfiq-technicals.ts";
import {RANGE_FUNDS} from "../lib/consensus/regular-session-range.ts";
import type {Snapshot} from "../lib/consensus/types.ts";
import {extendedResearchSessions} from "../lib/consensus/extended-research-calendar.ts";

const day="2026-12-14",cutoff="2026-12-15T12:45:00.000Z",stamp={retrievedAt:"2026-12-15T12:38:00.000Z",sha256:"a".repeat(64)};
const dates=extendedResearchSessions("2025-12-12",day);
function data(){
  const c=dates.map((_,i)=>100+i);
  const vote="Bullish";
  const ma=[10,20,50,100,200].flatMap(n=>["SMA","EMA"].map(kind=>{
    const value=351-(n-1)/2;
    return {kind,n,name:kind+" "+n,value,pct:+((351/value-1)*100).toFixed(2),vote};
  }));
  const osc=[
    {name:"RSI 14",value:62,vote},
    {name:"Stochastic 14,3,3",value:{k:65,d:45},vote},
    {name:"MACD 12,26,9",value:{macd:3,signal:2,hist:1},vote},
    {name:"ADX 14",value:{adx:30,pdi:40,mdi:34},vote},
    {name:"CCI 20",value:123,vote},
    {name:"ROC 12",value:3.54,vote},
    {name:"Bollinger %b 20,2",value:.912,vote},
  ];
  const total=(n:number)=>({bullish:n,bearish:0,neutral:0,n,net:1,band:"Strongly bullish"});
  const labels=["short","intermediate","long"].map((horizon,i)=>{
    const n=[20,50,200][i],back=[5,10,20][i],average=ma.find(a=>a.kind==="SMA"&&a.n===n)!;
    return {horizon,n,back,label:vote,ma:average.value,maBack:average.value-back,pct:average.pct,note:null};
  });
  const daily={bars:750,unit:"day",asOf:day,hl:{used:true,bars:120},ma,osc,labels,
    series:{d:[...dates],c,rsi:c.map(()=>62),macd:c.map(()=>3),signal:c.map(()=>2),hist:c.map(()=>1)},
    votes:{ma:total(10),osc:total(7),all:total(17)}};
  return {ticker:"SPY",asOf:day,sessions:750,quoted:351,adjusted:true,adjustedWhy:null,badPrints:[],
    rules:"2026-11-19 v1",basis:"daily closes adjusted for distributions",tf:{daily}};
}
const read=(d=data())=>readTechnicalFund(JSON.stringify(d),"SPY",day);
const row={fund:"SPY" as const,bullish:17,neutral:0,bearish:0,rsi:62,short:1,intermediate:1,long:1};

test("check adjusted closes, 17 classifications and the complete trading calendar before projection",()=>{
  assert.deepEqual(trendDates(day),dates);
  assert.deepEqual(trendDates("2027-01-04").slice(-2),["2026-12-31","2027-01-04"]);
  const record=read();
  assert.deepEqual(record.row,row);
  assert.equal(record.rsi.length,252);
  assert.doesNotMatch(JSON.stringify(record),/quoted|351|maBack|expir|assets|close|signal|holdings/);
});

test("bad clocks, overwritten bars, wrong labels, nonfinite data and contradictory calculations are rejected",()=>{
  type D=ReturnType<typeof data>;
  for(const mutate of [
    (d:D)=>d.ticker="QQQ",(d:D)=>d.asOf="2026-12-11",(d:D)=>d.adjusted=false,
    (d:D)=>d.quoted++,(d:D)=>d.tf.daily.asOf="2026-12-11",(d:D)=>d.tf.daily.series.d.splice(5,1),
    (d:D)=>d.tf.daily.series.d[13]=d.tf.daily.series.d[12],(d:D)=>d.tf.daily.series.c[200]=0,
    (d:D)=>d.tf.daily.series.c[234]+=1,(d:D)=>d.tf.daily.series.rsi[21]=101,(d:D)=>d.tf.daily.series.rsi.pop(),
    (d:D)=>d.tf.daily.labels[1].label="Neutral",(d:D)=>d.tf.daily.labels[0].maBack--,
    (d:D)=>d.tf.daily.osc[3].value={adx:17,pdi:13,mdi:11},(d:D)=>d.tf.daily.osc[4].value=Number.NaN,
    (d:D)=>d.tf.daily.votes.ma.bullish=9,(d:D)=>d.tf.daily.votes.all.band="Neutral",
    (d:D)=>d.tf.daily.ma[1].kind="SMA",(d:D)=>d.tf.daily.ma[1].pct=0,(d:D)=>d.tf.daily.ma.pop(),
  ]){const d=data();mutate(d);assert.throws(()=>read(d),String(mutate));}
  for(const section of [data().tf.daily.ma,data().tf.daily.osc]){
    for(let i=0;i<section.length;i++){
      const d=data();
      (section.length===10?d.tf.daily.ma:d.tf.daily.osc)[i].vote="Neutral";
      assert.throws(()=>read(d));
    }
  }
});

test("match the fund's daily reading to its own dated technical page, not a weekly or monthly figure",()=>{
  const url=technicalPage("SPY"),as_of="Dec 14, 2026";
  const p={url,section:"funds",as_of,truncated:false,publisher:{name:"ETFIQ",url:"https://etfiq.com"},
    license:"https://etfiq.com/license/",citation:"ETFIQ, SPY technical analysis, data as of "+as_of+". "+url,
    content:"ETFIQ / SPY / Technical\nAs of "+as_of+".\n"+
      "Short term: close against the 20-day average Bullish\nIntermediate term: close against the 50-day average Bullish\n"+
      "Long term: close against the 200-day average Bullish\n17 Bullish, 0 Neutral, 0 Bearish of 17 votes: Strongly bullish .\n"};
  const validate=(overrides={})=>validateTechnicalPage(JSON.stringify({...p,...overrides}),row,day);
  validate();
  for(const value of [{url:technicalPage("QQQ")},{license:""},{as_of:"Dec 11, 2026"},{truncated:true},
    {content:p.content.replace("20-day average Bullish","20-day average Neutral")},
    {content:p.content.replace("17 Bullish","5 Bullish")+p.content}]){
    assert.throws(()=>validate(value));
  }
});

test("market breadth excludes bonds and every new reading is nonvoting with a common dated receipt",()=>{
  const input=RANGE_FUNDS.map(fund=>({...row,fund,...(fund==="TLT"?{bullish:1,bearish:16,short:-1}: {})}));
  const list=etfiqTechnicals(input,day,stamp,cutoff);
  assert.equal(list.length,6);
  assert.ok(list.every(s=>s.directionalInstruments?.length===0&&Object.values(s.scores).every(v=>v===null)));
  assert.equal(list.find(s=>s.instruments[0]==="MARKET")?.series[0].value,4);
  assert.equal(list.find(s=>s.instruments[0]==="TLT")?.series[0].value,-15);
  const base={cutoff,signals:[],sourcesAttempted:0} as unknown as Snapshot;
  const withRows=replaceTechnicals(base,list);
  validateTechnicals(withRows.signals,cutoff);
  assert.deepEqual(replaceTechnicals(withRows,[]).signals,[]);
  assert.throws(()=>validateTechnicals(list.slice(1),cutoff));
  assert.throws(()=>validateTechnicals(list,"2026-12-15T21:00:00.000Z"));
  assert.throws(()=>validateTechnicals(list,"2026-12-15T12:37:59.000Z"));
  for(const change of ["hash","scope","score","metric","title","extra","clock"]){
    const rows=structuredClone(list), first=rows[0];
    if(change==="hash")first.source.sha256="9".repeat(64);
    if(change==="scope")first.directionalInstruments=[first.instruments[0]];
    if(change==="score")first.scores.daily=1;
    if(change==="metric")first.metrics[1].value++;
    if(change==="title")first.title="other";
    if(change==="extra")Object.assign(first,{raw:1024});
    if(change==="clock")first.source.retrievedAt="2026-12-15T12:40:00.000Z";
    assert.throws(()=>validateTechnicals(rows,cutoff));
  }
});
