import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {inputReceipts} from "../lib/consensus/input-receipts.ts";
import {observationDigest} from "../lib/consensus/history.ts";
import {priorHourSignals} from "../lib/consensus/prior-hours.ts";
import {previousReading,validatePreviousMorning} from "../lib/consensus/previous-morning.ts";
import {fromWitnessedHours,attachPreviousMorning,verifyPreviousMorning} from "../lib/consensus/previous-morning-source.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const archive:Snapshot=JSON.parse(readFileSync("public/consensus/2026-12-15T12-53-18-971Z.json","utf8"));
const cutoff="2026-12-16T12:51:00.000Z",issuedAt="2026-12-16T12:54:00.000Z";
const confirmed="2026-12-15T12:56:43.925Z";
const gap:Snapshot={...archive,issuedAt,cutoff,signals:[],matchedHours:undefined,
  preopenHours:undefined,tltChartCurrency:undefined,optionActivity:undefined};
const record=fromWitnessedHours(gap,archive,confirmed)!;
const view={...gap,previousMorning:record};

test("five published receipts can describe an earlier window without adding votes",()=>{
  assert.equal(record.session,"2026-12-15");
  assert.equal(record.hours.length,5);
  assert.equal(new Set(record.hours.map(h=>h.sha256)).size,5);
  const book=inputReceipts(view);
  assert.equal(book.rows.length,5);
  for(const r of book.rows){
    const old=directionalPanel(gap,r.fund).find(c=>c.id==="premarket")!;
    const next=directionalPanel(view,r.fund).find(c=>c.id==="premarket")!;
    const proof=r.cells.find(c=>c.id==="premarket")!;
    assert.equal(old.kind,"pending");
    assert.equal(next.kind,"observed");
    assert.equal(next.rule,"previous-morning-hours");
    assert.equal(proof.fallback,true);
    assert.equal(proof.sources[0].released,archive.issuedAt);
    assert.equal(proof.sources[0].observed,"2026-12-15T11:59:59.999Z");
    assert.equal(proof.sources[0].retrieved,record.hours.find(x=>x.fund===r.fund)!.retrievedAt);
    assert.equal(next.sources[0].url,"https://thedailyconsensus.com/consensus/"+archive.id+".json");
  }
  assert.equal(previousReading(view,"MARKET")!.sources.length,1);
  assert.match(previousReading(view,"MARKET")!.sources[0].title,/SPY, QQQ, IWM and DIA/);
  assert.equal(previousReading(view,"MARKET")!.sources.some(r=>r.title.includes("TLT")),false);
  assert.equal(fromWitnessedHours(archive,archive,confirmed),undefined);
});
test("no selection after seeing an incomplete chart, and full-session readings take precedence",()=>{
  const prev=structuredClone(archive);
  prev.preopenHours![0].movesBp[1]=null;
  const restricted={...gap,previousMorning:fromWitnessedHours(gap,prev,confirmed)};
  assert.equal(previousReading(restricted,"MARKET"),null);
  assert.equal(previousReading(restricted,"SPY"),null);
  assert.equal(previousReading(restricted,"IWM")?.kind,"observed");
  const signals=priorHourSignals([{fund:"SPY",session:"2026-12-15",retrievedAt:"2026-12-16T12:40:00.000Z",
    sha256:"a".repeat(64),first:2,last:1,before:3,regularDirection:1,premarket:{intervals:22,direction:-1}}],cutoff,issuedAt);
  const current={...gap,signals},previousMorning=fromWitnessedHours(current,archive,confirmed);
  assert.ok(previousMorning);
  assert.equal(previousMorning.hours.length,4);
  assert.ok(!previousMorning.hours.some(r=>r.fund==="SPY"));
  assert.throws(()=>validatePreviousMorning({...current,previousMorning:record}),/conflicting/);
  assert.equal(directionalPanel({...current,previousMorning},"SPY").find(r=>r.id==="premarket")!.rule,"chart-prior-premarket");
});
test("only the immediately preceding day can reach the next bell",()=>{
  assert.throws(()=>validatePreviousMorning({...view,issuedAt:"2026-12-16T14:30:00.000Z"}));
  assert.throws(()=>validatePreviousMorning({...view,cutoff:"2026-12-17T12:45:00.000Z",issuedAt:"2026-12-17T12:56:00.000Z"}));
  assert.ok(previousReading(view,"SPY","2026-12-16T14:30:00.000Z"));
  assert.equal(previousReading(view,"SPY","2026-12-17T14:30:00.000Z"),null);
  assert.throws(()=>fromWitnessedHours(gap,archive,"2026-12-15T14:30:00.000Z"));
  assert.throws(()=>fromWitnessedHours(gap,archive,"2026-12-15T12:30:00.000Z"));
});
test("ties remain neutral, provenance alone does not make a new reading, and private proof is required",async()=>{
  const first=record.hours[0];
  const hours=[{...first,up:1,down:1}];
  const tied={...gap,previousMorning:{...record,hours}};
  assert.equal(previousReading(tied,"SPY")?.score,0);
  assert.equal(observationDigest(tied),observationDigest({...tied,previousMorning:{...record,hours,archiveHash:"b".repeat(64)}}));
  assert.notEqual(observationDigest(gap),observationDigest(tied));
  for(const bad of [[first,first],[{...first,up:4}],[{...first,down:-1}],[{...first,sha256:"?"}],
      [{...first,retrievedAt:cutoff}],[{...first,close:12}]]){
    assert.throws(()=>validatePreviousMorning({...view,previousMorning:{...record,hours:bad}}));
  }
  await assert.rejects(verifyPreviousMorning("/does-not-exist-previous-morning",view));
  assert.equal((await attachPreviousMorning("/does-not-exist-previous-morning",view)).previousMorning,undefined);
});
