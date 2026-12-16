import test from "node:test";
import assert from "node:assert/strict";
import {dealerPolicySignal,validateDealerPolicy,type DealerPolicyEvidence} from "../lib/consensus/dealer-policy.ts";
import {replaceAnalystPanel} from "../lib/consensus/issuer-analyst.ts";
import {collectSurveyCoverage} from "../lib/consensus/nyfed-desk-survey.ts";
import {calculateConsensus} from "../lib/consensus/engine.ts";
import {missingSignals} from "../lib/consensus/registry.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const at="2026-12-13T15:12:33.100Z";
const example=():DealerPolicyEvidence=>({
  version:1,firstVerifiedAt:"2026-11-23T20:11:00.000Z",
  current:{distributed:"2026-10-14",responsesDue:"2026-10-19",meeting:"2026-10-28",minutes:"2026-11-18",
    posted:"2026-11-19",year:2027,panels:[[300,350,400,60],[325,375,400,22],[300,325,375,38]]},
  previous:{distributed:"2026-09-02",responsesDue:"2026-09-08",meeting:"2026-09-16",minutes:"2026-10-07",
    posted:"2026-10-08",year:2027,panels:[[275,300,400,50],[300,325,400,20],[275,300,350,30]]},
  documents:["oct","sep"].flatMap((month,j)=>["sme-results.pdf","data.xlsx"].map((suffix,i)=>({
    url:"https://www.newyorkfed.org/medialibrary/media/markets/survey/2026/"+month+"-2026-"+suffix,
    sha256:String(2*j+i).repeat(64),
  }))),
});

test("a matched dealer revision uses fixed horizon, dealer medians and distinct clocks",()=>{
  const s=dealerPolicySignal(example(),at,at);
  validateDealerPolicy([s],at);
  assert.deepEqual(s.series,[{date:"2026-10-19",value:50}]);
  assert.match(s.summary,/3.25% to 3.75%/);
  assert.equal(s.source.releasedAt,"2026-11-19");
  assert.equal(s.source.retrievedAt,at);
  assert.deepEqual(s.instruments,["TLT"]);
  assert.deepEqual(s.directionalInstruments,[]);
  assert.deepEqual(s.scores,{daily:null,weekly:null,monthly:null});
  assert.throws(()=>validateDealerPolicy([s,s],at));
  assert.throws(()=>validateDealerPolicy([{...s,series:[{date:"2026-10-19",value:10}]}],at));
  assert.throws(()=>validateDealerPolicy([{...s,scores:{...s.scores,daily:1}}],at));
  const t=example();t.current.panels[1][1]=325;t.current.panels[0][1]=325;
  assert.match(dealerPolicySignal(t,at,at).summary,/held at 3.25%/);
});

test("reject dates from different quarters, invalid populations and drift in the sources",()=>{
  const mutations:Array<(e:DealerPolicyEvidence)=>void>=[
    e=>e.current.year++,e=>e.previous.year--,e=>e.current.panels[0][3]--,e=>e.current.panels[1][0]=405,
    e=>e.previous.panels[0][1]=356,e=>e.current.panels[2][1]=NaN,e=>e.previous.panels[1][3]=26.5,
    e=>e.current.posted="2026-11-18",e=>e.current.posted="2026-11-31",
    e=>e.documents.reverse(),e=>e.documents[0].url+="?version=2",
    e=>e.documents[0].sha256=e.documents[1].sha256,
    e=>Object.assign(e.current,{privateText:"unexpected"}),e=>e.firstVerifiedAt="2026-11-19T01:01:00.000Z",
  ];
  for(const change of mutations){
    const e=example();change(e);assert.throws(()=>dealerPolicySignal(e,at,at));
  }
  assert.throws(()=>dealerPolicySignal(example(),at,"2026-12-10T12:00:00.000Z"));
});

test("rates provide a TLT estimate revision without covering an equity or earnings or casting a vote",()=>{
  const s=dealerPolicySignal(example(),at,at);
  const signals=[...missingSignals(at),s];
  const draft={signals,collectionErrors:[],sourcesAttempted:1,cutoff:at} as unknown as Snapshot;
  const result=replaceAnalystPanel(draft,[]);
  const gap=result.signals.find(s=>s.id==="analyst-revisions")!;
  assert(!gap.instruments.includes("TLT"));
  assert(gap.instruments.includes("IWM"));
  assert(result.signals.find(s=>s.id==="earnings-expectations")?.instruments.includes("TLT"));
  const forecast=calculateConsensus(result.signals,"TLT","daily",at);
  assert.equal(forecast.directionalCoverage,0);
  const stale=replaceAnalystPanel({...draft,cutoff:"2027-01-20T15:00:00.000Z"},[]);
  assert(stale.signals.find(s=>s.id==="analyst-revisions")!.instruments.includes("TLT"));
});

test("missing source material produces no new dealer data",async()=>{
  const list=await collectSurveyCoverage(async()=>{throw Error("missing index");},undefined,()=>at);
  assert.equal(list.length,1);
  assert.equal(list[0].status,"unavailable");
});
