import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {FAMILIES} from "../lib/consensus/registry.ts";
import {openingBalance,compareOpeningSigns,compareOutcome,balancePolicy,matchOpeningRecord} from "../lib/consensus/opening-balance.ts";
import {checkRecordingTime} from "../lib/consensus/opening-balance-source.ts";
import {renderOpeningBalance} from "../lib/consensus/private-study-board.ts";
import {readingResult} from "../lib/consensus/close-scorecard.ts";
import {panelBalance} from "../lib/consensus/directional-panel.ts";
import {openingPanel} from "../lib/consensus/opening-panel.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

type Input = Parameters<typeof openingBalance>[0];

// Synthetic clock, old observations. This deliberately tests gaps in the later
// panel. No archive, receipt or enrollment can be written by the pure function.
function sample():Input {
  const edition:Snapshot=JSON.parse(readFileSync("public/consensus/2026-12-15T12-53-18-971Z.json","utf8"));
  edition.cutoff="2026-12-16T12:48:00.000Z";
  edition.issuedAt="2026-12-16T12:55:00.000Z";
  edition.id=edition.issuedAt.replace(/[:.]/g,"-");
  return {edition,session:"2026-12-16",snapshots:[edition],reservations:[],asOf:"2026-12-16T13:06:00.000Z",
    recordedAt:"2026-12-16T13:01:00.000Z",observedAt:"2026-12-16T13:00:00.000Z",archiveSha256:"a".repeat(64)};
}

test("the protocol was fixed before the first eligible opening",()=>{
  assert.equal(createHash("sha256").update(readFileSync("docs/OPENING_BALANCE.md")).digest("hex"),balancePolicy);
  const data=sample(),record=openingBalance(data);
  assert.deepEqual(record.funds.map(f=>f.fund),["SPY","QQQ","IWM","DIA","TLT"]);
  assert.deepEqual(record.funds.map(f=>f.issued.used),[3,3,3,3,1]);
  assert.ok(record.funds.every(f=>f.full.result==="missing"&&f.full.used<14));
  assert.ok(!JSON.stringify(record).match(/https:|returnPct|reason|title|sourceIds|handle/));
  const html=renderOpeningBalance({...record,status:"recorded"});
  assert.equal(html.match(/<th scope="row">/g)?.length,5);
  assert.match(html,/Incomplete/);
  assert.ok(!html.includes(record.archiveSha256));
});

test("never add a missing sign or a social sample, and retain neutral observations",()=>{
  const make=():Parameters<typeof compareOpeningSigns>[0][number][]=>FAMILIES.map(({id},i)=>({
    id,kind:i===0?"pending":i<4?"issued":"observed",score:i===0?null:i<4?-1:i<10?1:0,rule:"case"
  }));
  const cells=make();
  const {issued,full}=compareOpeningSigns(cells);
  assert.equal(issued.result,"nonpositive");
  assert.deepEqual(full,{used:14,positive:6,negative:3,neutral:5,result:"up"});
  assert.throws(()=>compareOpeningSigns(cells.slice(1)));
  cells[0].kind="observed"; cells[0].score=0;
  assert.throws(()=>compareOpeningSigns(cells));
  const other=make();
  other[1]=other[2];
  assert.throws(()=>compareOpeningSigns(other));
  const tie=make().map(r=>({...r,score:r.score===null?null:0 as const}));
  assert.equal(compareOpeningSigns(tie).full.result,"tie");
  assert.equal(compareOpeningSigns(make().map(r=>({...r,kind:r.score===null?"pending":"observed"}))).issued.result,"missing");
});

test("score both methods and the up control on the exact same verified dates only",()=>{
  assert.deepEqual(compareOutcome("up","nonpositive","flat"),{fullRight:false,issuedRight:true,alwaysUpRight:false});
  assert.deepEqual(compareOutcome("up","nonpositive","up"),{fullRight:true,issuedRight:false,alwaysUpRight:true});
  assert.equal(compareOutcome("tie","nonpositive","up"),null);
  assert.equal(compareOutcome("nonpositive","missing","down"),null);
  assert.equal(compareOutcome("up","nonpositive",null),null);
});

test("a later edition, invalid clock or reservation prevents a comparison",()=>{
  const x=sample(),clock="2026-12-16T14:30:00.000Z",record=openingBalance(x);
  assert.throws(()=>openingBalance({...x,recordedAt:clock,asOf:clock}));
  assert.throws(()=>openingBalance({...x,observedAt:x.edition.cutoff}));
  assert.throws(()=>openingBalance({...x,observedAt:x.asOf}));
  assert.throws(()=>openingBalance({...x,session:"2026-12-15"}));
  assert.throws(()=>openingBalance({...x,archiveSha256:""}));
  const newer={...x.edition,issuedAt:"2026-12-16T13:04:00.000Z",id:"2026-12-16T13-04-00-000Z"};
  assert.throws(()=>openingBalance({...x,snapshots:[x.edition,newer]}),/superseded/);
  const reservation={instrument:"TLT",testWindows:[{issuedAt:x.edition.cutoff,labelKnownAt:clock}]} as Input["reservations"][number];
  assert.throws(()=>openingBalance({...x,reservations:[reservation]}),/reservations/);
  const t=Date.parse(x.recordedAt);
  checkRecordingTime(record,t+.1,t+1,x.asOf);
  assert.throws(()=>checkRecordingTime(record,t,Date.parse(clock),clock));
  assert.throws(()=>checkRecordingTime(record,t-20,t,x.asOf));
  assert.throws(()=>checkRecordingTime(record,t,NaN,x.asOf));
});

test("the closing comparison must match each morning cell and edition",()=>{
  const x=sample(),record=openingBalance(x);
  const rows=record.funds.map(({fund,call,cells})=>({
    fund,call,matches:0,paired:0,baseline:0,publishedMatch:null,actual:null,
    balance:panelBalance(openingPanel(x.edition,fund,record.openAt)),
    cells:cells.map(r=>({...r,result:readingResult(r.score,null)})),
  }));
  const day={...record,checkedAt:null,verified:0,rows};
  assert.equal(matchOpeningRecord(record,day).filter(r=>r.pair).length,0);
  assert.throws(()=>matchOpeningRecord(record,{...day,edition:"other"}));
  assert.throws(()=>matchOpeningRecord(record,{...day,rows:rows.slice(1)}));
  rows[4].cells[1].rule="changed";
  assert.throws(()=>matchOpeningRecord(record,day),/signs changed/);
});
