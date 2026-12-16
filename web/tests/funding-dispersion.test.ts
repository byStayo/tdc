import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,rm,chmod,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {euroFunding,domesticFunding,fundingTuples,fundingClock,fundingDates} from "../lib/consensus/funding-dispersion.ts";
import {fundingStudyRows} from "../lib/consensus/funding-dispersion-study.ts";
import {dispersionFolder,readFundingSources} from "../lib/consensus/funding-dispersion-source.ts";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";

const days=Array.from({length:1777},(_,i)=>new Date(Date.parse("2021-12-20")+86400000*i))
  .filter(d=>![0,6].includes(d.getUTCDay())).map(d=>d.toISOString().slice(0,10)).slice(0,1246);
const head="KEY,FREQ,BENCHMARK_ITEM,DATA_TYPE_EST,TIME_PERIOD,OBS_VALUE";
function table() {
  return [head,...days.flatMap(d=>Object.entries({CM:d==="2021-12-31"?1:0,RP:0,R25:-0.53,R75:-0.5})
    .map(([k,v])=>["EST.B.EU000A2X2A25."+k,"B","EU000A2X2A25",k,d,v].join(",")))].join("\r\n");
}
function fed() {
  return days.slice(0,1221).map(effectiveDate=>({effectiveDate,type:"EFFR",revisionIndicator:"",
    percentPercentile1:0,percentPercentile25:0.07,percentRate:0.1,percentPercentile75:0.12,percentPercentile99:0.17}));
}

test("use basis points with a tighter spread coded as larger and neither future nor revised observations",()=>{
  const raw=table(),rates=euroFunding(raw);
  assert.equal(rates.get(days[1]),-3);
  assert.equal(rates.has("2021-12-31"),false);
  for(const bad of [raw.replace("R25","R75"),raw.replace("RP,2021-12-20,0","RP,2021-12-20,1"),
    raw.replace("CM,2021-12-20,0","CM,2021-12-20,1"),raw.replace("-0.53","-0.47"),
    raw.replace("-0.53","-0.532"),raw.replaceAll(days[1],days[0]),raw.replaceAll(days[1],"2026-11-04"),
    raw.replace("EU000A2X2A25","EU000A2X2A26"),raw.slice(raw.indexOf("\n")+1)])
    assert.throws(()=>euroFunding(bad));
  const us=fed(),content=JSON.stringify({refRates:us});
  assert.equal(domesticFunding(content).get(days[0]),-5);
  for(const patch of [{type:"SOFR"},{revisionIndicator:"*"}, {effectiveDate:days[1]},
    {percentPercentile99:null},{percentPercentile25:0.13},{percentPercentile25:"0.07"}])
    assert.throws(()=>domesticFunding(JSON.stringify({refRates:[{...us[0],...patch},...us.slice(1)]})));
  assert.throws(()=>fundingTuples(raw,content),/manifest/);
  assert.throws(()=>fundingStudyRows([],[]),/calendar/);
});

test("target cutoff accounts for New York daylight changes, the prior close and early sessions",()=>{
  assert.equal(fundingDates.length,1213);
  assert.equal(fundingClock("2026-11-02","2026-10-30","2026-10-29"),"2026-11-02T12:48:00.000Z");
  assert.equal(fundingClock("2026-03-09","2026-03-06","2026-03-05"),"2026-03-09T11:48:00.000Z");
  assert.throws(()=>fundingClock("2026-03-09","2026-03-06","2026-03-06"));
  assert.throws(()=>fundingClock("2026-03-09","2026-03-10","2026-03-06"));
  assert.throws(()=>fundingClock("2025-12-26","2025-12-24","2025-12-23"));
  assert.throws(()=>fundingClock("2024-11-29","2024-11-27","2024-11-26"));
});

test("missing or changed private funding originals fail before labels and never refresh on replay",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-dispersion-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await assert.rejects(()=>readFundingSources(root),/Missing private estr/);
  const folder=join(root,dispersionFolder);
  await durableDirectory(folder,0o700);
  const path=join(folder,"estr.json");
  await durableJSON(path,{raw:"tampered"});
  await assert.rejects(()=>readFundingSources(root),/changed/);
  await chmod(path,0o644);
  await writeFile(path,"{}");
  await assert.rejects(()=>readFundingSources(root),/owner-only/);
});
