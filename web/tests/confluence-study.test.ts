import assert from "node:assert/strict";
import test from "node:test";
import { activePosition, secondYearEnds } from "../scripts/confluence-calendar.ts";
import { earningDays, previousPoint } from "../lib/consensus/confluence-inputs.ts";
import { pairedLower, researchPass } from "../lib/consensus/confluence-study.ts";

test("same-day, stale and superseded monthly news cannot enter before the open",()=>{
  const first={day:"2026-09-01",value:0}, later={day:"2026-10-16",value:7};
  assert.equal(previousPoint([first,later],later.day,45),first);
  assert.equal(previousPoint([first],"2026-10-17",45),undefined);
  assert.equal(previousPoint([later],later.day,45),undefined);
  assert.equal(previousPoint([first],later.day,45,["2026-10-10"]),undefined);
  assert.equal(previousPoint([first,later],"2026-10-17",45,["2026-10-10"]),later);
  assert.throws(()=>previousPoint([{...first,value:NaN}],later.day,45));
});
test("the full CFTC pair starts on its registered day and expires inclusively",()=>{
  const pair={reportDate:"2026-04-07",previous:"2026-03-31",availabilityProxy:"2026-04-17",futuresChange:0,optionsChange:0};
  assert.equal(activePosition([["2026-04-20",pair]],"2026-04-17"),undefined);
  assert.equal(activePosition([["2026-04-20",pair]],"2026-04-24"),pair);
  assert.equal(activePosition([["2026-04-20",pair]],"2026-04-25"),undefined);
  assert.throws(()=>activePosition([["2026-04-17",pair]],"2026-04-17"));
  assert.throws(()=>activePosition([["2026-04-20",{...pair,previous:"2026-03-30"}]],"2026-04-21"));
});
test("a following January entry cannot be included in the prior year's eight Fed decisions",()=>{
  const rows=["January 6","January 13","January 20","January 27","February 3","February 10","February 17","February 24"]
    .map(day=>"<li>Tuesday, "+day+", and Wednesday, "+day.replace(/\d+$/,x=>String(+x+1))+"</li>");
  const text="For 2026:</p><ul>"+rows.join("")+"<li>Tuesday, January 26, and Wednesday, January 27, 2027</li></ul>";
  assert.equal(secondYearEnds(text).at(-1),"2026-02-25");
  for(const broken of [text.replace(rows[5],""),text.replace(rows[4],rows[3]),text.replace("Tuesday","Monday")])
    assert.throws(()=>secondYearEnds(broken));
});
test("earnings are signed once per issuer after both originals and exclude ambiguous pairs",()=>{
  const report={form:"10-Q",accepted:"2026-04-08T23:30:00Z",filed:"2026-04-08",items:""};
  const release={...report,form:"8-K",items:"2.02,9.01",accepted:"2026-04-09T00:30:00Z"};
  const item={issuer:1,report,release,target:"2026-04-09",level:2.1,comparison:2};
  const covered=new Set([1,2]);
  assert.equal(earningDays([item],covered).get(item.target),1);
  assert.equal(earningDays([item,item,{...item,issuer:2,comparison:5}],covered).get(item.target),-1);
  for(const bad of [{...item,issuer:3},{...item,level:NaN},{...item,release:{...release,items:"9.01"}},
    {...item,report:{...report,filed:item.target}},{...item,release:{...release,accepted:"2026-04-09T11:00:00Z"}}])
    assert.throws(()=>earningDays([bad],covered));
});
test("uncertainty draws stay paired and every comparison must beat both hurdles",()=>{
  assert.equal(pairedLower(Array(104).fill(-0.125)),-0.125);
  const series=Array.from({length:104},(_,i)=>i<55?0.25:-0.25);
  assert.equal(pairedLower(series),pairedLower(series));
  assert.ok(pairedLower(series)<0);
  assert.throws(()=>pairedLower(series.slice(1)));
  assert.throws(()=>pairedLower([...series.slice(1),NaN]));
  const good=Array.from({length:4},()=>({gain:0.011,lower:0.0001}));
  assert.ok(researchPass(good));
  assert.equal(researchPass(good.slice(0,3)),false);
  assert.equal(researchPass([...good.slice(0,3),{gain:0.01,lower:0.01}]),false);
  assert.equal(researchPass([...good.slice(0,3),{gain:0.02,lower:0}]),false);
});

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateConfluenceStatus, renderConfluence } from "../lib/consensus/private-confluence-status.ts";
test("an uninstalled diagnostic stays absent and an incomplete one cannot print scores",async()=>{
  const root=await mkdtemp(join(tmpdir(),"test-private-confluence-"));
  try{
    assert.equal(renderConfluence(await privateConfluenceStatus(root)),"");
    const folder=join(root,".consensus/private-research/confluence-v1");
    await mkdir(folder,{recursive:true,mode:0o700});
    assert.equal(await privateConfluenceStatus(root),"review");
    await writeFile(join(folder,"comparison.json"),'{"results":["<script>bad</script>"]}',{mode:0o600});
    const html=renderConfluence(await privateConfluenceStatus(root));
    assert.match(html,/Verify the private comparison/);
    assert.doesNotMatch(html,/passed|<script|<table|cf-plot/);
  }finally{await rm(root,{recursive:true,force:true});}
});
