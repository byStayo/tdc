import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {dotMedian,projectionCalendar,projectionDocument,releaseTime,validateProjections} from "../lib/consensus/fed-projections.ts";
import {readProjections,replayProjections,verifyProjectionOriginals,loadProjections} from "../lib/consensus/fed-projections-source.ts";

const cutoff="2024-12-18T20:00:00.000Z";
const first="2024-09-18",second="2024-12-18";
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const doc=(url:string,text:string)=>({url,text,sha256:hash(text),retrievedAt:cutoff});
const calendarText=`2024 FOMC Meetings
  <div class="fomc-meeting__month">September</div><div class="fomc-meeting__date">17-18*</div>
  <a href="/monetarypolicy/fomcprojtabl20240918.htm">HTML</a>
  <div class="fomc-meeting__month">November</div><div class="fomc-meeting__date">6-7</div>
  <div class="fomc-meeting__month">December</div><div class="fomc-meeting__date">17-18*</div>
  <a href="/monetarypolicy/fomcprojtabl20241218.htm">HTML</a>
  2025 FOMC Meetings
  <div class="fomc-meeting__month">March</div><div class="fomc-meeting__date">18-19*</div>`;
const table=(id:string,data:string[][])=>'<table aria-labelledby="'+id+'">'+data.map(row=>
  "<tr>"+row.map(v=>"<td>"+v+"</td>").join("")+"</tr>").join("")+"</table>";
function html(next:boolean) {
  const name=next?"December":"September";
  const years=["2024","2025","2026","2027","Longer run"];
  const labels=["Change in real GDP","Unemployment rate","PCE inflation","Core PCE inflation","Federal funds rate"];
  const levels=next?["1.6","4.1","2.5","2.6","4.1"]:["1.7","4.1","2.4","2.4","3.9"];
  const earlier=["1.7","4.1","2.4","2.4","3.9"];
  const columns=(label:string,level:string)=>[label,...Array(15).fill(level)];
  const t=[["Variable","Median","Central Tendency","Range"],[...years,...years,...years]];
  let figures="";
  for(const [i,label] of labels.entries()) {
    if (i===4) t.push(["Memo: Projected appropriate policy path"]);
    t.push(columns(label,levels[i]),columns(next?"September projection":"June projection",earlier[i]));
    if (i===4) continue;
    const f=[["",...years],...["Actual","Upper","Upper central","Median","Lower central","Lower"].map(l=>[l,...Array(5).fill(levels[i])])];
    figures+="<p>"+label+"</p><p>Percent</p>"+table("xt2 xt"+(i+2)+"p1 xt"+(i+2)+"p1b",f);
  }
  return "For release at 2:00 p.m., "+(next?"EST":"EDT")+", "+name+" 18, 2024</p>"+
    "<h4>Summary of Economic Projections</h4><h4>appropriate monetary policy, "+name+" 2024</h4>"+
    table("xt1 xt1p1b",t)+"The central tendency excludes the three highest and three lowest projections"+
    figures+table("xt6 xt6p1b",[["Midpoint of target range or target level (Percent)",...years],
      [next?"4.125":"3.875","","17","","",""]]);
}
const packet=()=>({version:1 as const,calendar:doc(projectionCalendar,calendarText),
  previous:doc(projectionDocument(first),html(false)),current:doc(projectionDocument(second),html(true))});

test("projection medians use the same year, printed quarter, DST offset, individual dots and figure columns",()=>{
  const row=replayProjections(packet(),cutoff);
  assert.equal(row.fedProjections?.target,2025);
  assert.deepEqual(row.metrics.map(m=>m.value),[-10,0,10,20,20]);
  assert.equal(row.source.releasedAt,"2024-12-18T19:00:00.000Z");
  assert.equal(releaseTime(first),"2024-09-18T18:00:00.000Z");
  assert.deepEqual(row.directionalInstruments,[]);
  validateProjections([row],cutoff);
  assert.throws(()=>validateProjections([row,row],cutoff));
  assert.throws(()=>validateProjections([{...row,scores:{...row.scores,daily:1}}],cutoff));
  assert.throws(()=>validateProjections([{...row,summary:"updated"}],cutoff));
  assert.throws(()=>validateProjections([row],"2025-03-19T18:00:00.000Z"));
  assert.throws(()=>replayProjections(packet(),"2024-12-18T19:59:00.000Z"));
});
test("rate dots are counted before rounding and cannot duplicate rows or lose the distribution tails",()=>{
  assert.equal(dotMedian([[4375,8],[4125,6],[3625,3],[3125,1]]),41);
  assert.equal(dotMedian([[4875,8],[4625,9],[3625,1]]),46);
  assert.equal(dotMedian([[4500,9],[4000,9]]),43);
  for(const dots of [[[4000,10],[4000,1]],[[4001,10]],[[4000,9]],[[4000,20]],[[4000,10],[4250,1]]])
    assert.throws(()=>dotMedian(dots as [number,number][]));
  assert.throws(()=>readProjections(html(true).replace("4.125","3.125"),second,2025),/dot median/);
  assert.throws(()=>readProjections(html(true).replace('<td>4.125</td>',
    '<td>4.250</td><td></td><td>1</td><td></td><td></td><td></td></tr><tr><td>4.125</td>'),second,2025),/rate ranges/);
});
test("contradictions in originals, dates, calendar links, headers or repeated numbers prevent delivery",()=>{
  const cases=[
    ["EST","EDT"],["Variable","Targets"],["2025","2024"],["September projection","June projection"],
    ["<td>1.7</td><td>1.7</td>","<td>1.7</td><td>3.7</td>"],
    ["<td>Median</td><td>1.6</td><td>1.6</td>","<td>Median</td><td>1.6</td><td>1.8</td>"],
  ];
  for(const [from,to] of cases) {
    const p=packet(),changed=p.current.text.replace(from,to);
    assert.notEqual(changed,p.current.text);
    assert.throws(()=>replayProjections({...p,current:doc(p.current.url,changed)},cutoff));
  }
  for(const changed of [calendarText.replace("18*","18"),calendarText.replace("20240918","20240917"),calendarText.replace("19*","19")])
    assert.throws(()=>replayProjections({...packet(),calendar:doc(projectionCalendar,changed)},cutoff));
  const late=packet();
  late.current.retrievedAt="2024-12-18T18:59:59.999Z";
  assert.throws(()=>replayProjections(late,cutoff));
  const altered=packet();
  altered.current.text+=" ";
  assert.throws(()=>replayProjections(altered,cutoff));
});
test("saved comparisons expire on the actual next release and missing or altered receipts cannot certify a draft",async t=>{
  const root=await mkdtemp(join(tmpdir(),"consensus-fomc-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const p=packet(),sha256=hash(JSON.stringify(p));
  const s=replayProjections(p,cutoff);
  await assert.rejects(verifyProjectionOriginals(root,[s],cutoff));
  const folder=join(root,".consensus/private-fed-projections/v1");
  await durableDirectory(folder,0o700);
  const path=join(folder,second+".json");
  await durableJSON(path,{packet:p,sha256});
  await verifyProjectionOriginals(root,[s],cutoff);
  assert.deepEqual(await loadProjections(root,"2025-03-19T17:59:59.999Z"),s);
  assert.equal(await loadProjections(root,"2025-03-19T18:00:00.000Z"),null);
  await durableJSON(path,{packet:p,sha256:"0".repeat(64)});
  await assert.rejects(verifyProjectionOriginals(root,[s],cutoff),/saved receipt/);
});
