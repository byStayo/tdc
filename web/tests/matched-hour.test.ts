import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { validateMatchedHours, type HourView } from "../lib/consensus/matched-hour.ts";
import { compareMorningHour, readMatchedHours, verifyMatchedHours } from "../lib/consensus/matched-hour-source.ts";
import { hoursFromChart } from "../lib/consensus/prior-hour-source.ts";
import { priorHourSignals } from "../lib/consensus/prior-hours.ts";
import { TAPE_PREFIX } from "../lib/consensus/morning-tape.ts";

const cutoff="2026-12-14T12:40:00.000Z";
const dates=["2026-12-11","2026-12-14"];
function bar(d:number, i:number) {
  const stamp=Date.parse(dates[d]+"T11:00:00Z")+i*900_000;
  const open=d?40:80;
  return {timestamp:stamp,date:(d?"Mon ":"Fri ")+new Date(stamp-18_000_000).toISOString().slice(11,16),
    session:i>=14?"regular":"pre", adjusted:true, open,high:90,low:20,close:open+(d?-0.01:0.02),
    volume:d?25:40};
}
const bars=[...[0,1,2,3].map(i=>bar(0,i)),...Array.from({length:26},(_,i)=>bar(0,14+i)),
  ...[0,1,2,3].map(i=>bar(1,i))];
function chart(data=bars, retrievedAt=cutoff) {
  const body=Buffer.from(JSON.stringify(data));
  return {path:"stocks/chart?ticker=IWM&timeframe=5D",retrievedAt,sha256:createHash("sha256").update(body).digest("hex"),
    base64:body.toString("base64")};
}
const doc=chart(), row=compareMorningHour(doc,"IWM",cutoff,doc.sha256)!;
const view:HourView={cutoff,issuedAt:cutoff,matchedHours:[row],
  signals:priorHourSignals([hoursFromChart(doc,"IWM",cutoff)],cutoff)};

test("measure each hour separately, with decimal half points rounded away from zero",()=>{
  assert.deepEqual(row,{fund:"IWM",session:dates[1],previous:dates[0],moveBp:-3,previousMoveBp:3,
    volumeHundredths:63,retrievedAt:cutoff,sha256:doc.sha256});
  validateMatchedHours(view);
  assert.equal(Reflect.has(row,"volume"),false);
  assert.equal(Reflect.has(row,"close"),false);
  assert(Object.values(view.signals).every(s=>s.scores.daily===null));
});

test("a sparse earlier hour loses only the comparison while incomplete current hours stay out",()=>{
  for(let i=0;i<4;i++) {
    const partial=chart(bars.filter((_,j)=>j!==i));
    const reading=compareMorningHour(partial,"IWM",cutoff,partial.sha256)!;
    assert.equal(reading.previousMoveBp,null);
    assert.equal(reading.volumeHundredths,null);
    assert.equal(reading.moveBp,-3);
    const thin=chart(bars.filter((_,j)=>j!==i+30));
    assert.equal(compareMorningHour(thin,"IWM",cutoff,thin.sha256),null);
  }
  assert.equal(compareMorningHour(chart(bars,"2026-12-14T12:19:59.999Z"),"IWM",cutoff,doc.sha256),null);
  assert.equal(compareMorningHour(doc,"IWM","2026-12-14T14:30:00.000Z",doc.sha256),null);
  assert.throws(()=>compareMorningHour(doc,"IWM","2026-12-14T12:30:00.000Z",doc.sha256));
  assert.throws(()=>compareMorningHour(doc,"DIA",cutoff,doc.sha256));
  assert.throws(()=>compareMorningHour({...doc,base64:doc.base64+"A"},"IWM",cutoff,doc.sha256));
});

test("only an as-issued anchor in its own session can support these ratios",()=>{
  for (const data of [[],[row,row],[{...row,fund:"DIA"}],[{...row,sha256:"0".repeat(64)}],
    [{...row,previous:row.session}],[{...row,session:row.previous}],[{...row,moveBp:-0}],
    [{...row,volumeHundredths:-1}],[{...row,previousMoveBp:null}],[{...row,volumeHundredths:null}],
    [{...row,price:50}],[{...row,moveBp:1.1}]]) {
    assert.throws(()=>validateMatchedHours({...view,matchedHours:data as typeof view.matchedHours}));
  }
  assert.throws(()=>validateMatchedHours({...view,signals:[]}));
  assert.throws(()=>validateMatchedHours({...view,issuedAt:"2026-12-14T14:30:00.000Z"}));
  assert.throws(()=>validateMatchedHours({...view,issuedAt:"2026-12-14T12:39:59.999Z"}));
});

test("saved chart survives missing daily feed, never replaces a failed two-chart receipt",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-hour-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,".consensus/private-sentisense/intraday-review");
  await mkdir(folder,{recursive:true,mode:0o700});
  const path=join(folder,"IWM-5D-"+dates[1]+".json");
  await writeFile(path,JSON.stringify(doc),{mode:0o600});
  assert.deepEqual(await readMatchedHours(root,view),[row]);
  await verifyMatchedHours(root,view);
  await assert.rejects(verifyMatchedHours(root,{...view,matchedHours:[{...row,moveBp:0}]}));
  const two={...structuredClone(view.signals[0]),id:TAPE_PREFIX+"IWM"};
  two.metrics[0].date=dates[1];
  await assert.rejects(readMatchedHours(root,{...view,signals:[...view.signals,two]}),/Missing paired charts/);
  await writeFile(path,JSON.stringify(chart(bars.slice(1))));
  await assert.rejects(verifyMatchedHours(root,view));
});
