import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {durableJSON} from "../lib/publication-storage.ts";
import {verifyOptionDailyInput} from "../lib/consensus/daily-option-original.ts";
import {optionDailyInput,optionMarketAnchor} from "../lib/consensus/daily-option-point.ts";
import {trailingExchangeSessions} from "../lib/consensus/exchange-calendar.ts";
import {OCC_VOLUME_SYMBOLS as funds} from "../lib/consensus/occ-volume.ts";
import {optionProfile,profileId} from "../lib/consensus/option-profile.ts";
import {dailyOptionFile,dailyOptionReport,optionHistoryRoute,retainOptionWindow} from "../lib/consensus/option-profile-source.ts";
import type {Instrument,Signal,Snapshot} from "../lib/consensus/types.ts";

const prior = "2026-12-11", open = "2026-12-14T14:30:00.000Z";
const retrievedAt = "2026-12-13T07:30:00.000Z", cutoff = "2026-12-14T12:48:00.000Z";
const issuedAt = "2026-12-14T12:50:00.000Z";
const stamp = {session:prior,retrievedAt,sha256:"a".repeat(64)};
const edition = (signals:Signal[]):Snapshot => ({
  schemaVersion:1,origin:"prospective",id:issuedAt.replace(/[:.]/g,"-"),issuedAt,cutoff,
  engineVersion:"consensus-rules-2.0.0",signals,catalysts:[],sourcesAttempted:signals.length,
  collectionErrors:["options-chain: Strike-level options remain unavailable."],
});
function example(bands = [2,2,5,3,5]) {
  return edition(funds.map((fund,i)=>optionProfile(fund,{turnover:bands[i],skew:1,term:5},stamp)));
}
const point = (s:Snapshot,scope:Instrument="MARKET") => optionDailyInput(s,scope,prior,open);

test("the public edition before the profile release offers no inferred position",async () => {
  const s:Snapshot = JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T05-19-25-787Z.json",import.meta.url),"utf8"));
  for (const scope of ["MARKET",...funds] as const) assert.equal(point(s,scope),null);
});

test("the sign is relative to each ETF's existing book, with an actual middle fifth required for zero",() => {
  const snapshot = example([1,2,3,4,5]);
  for (const [i,fund] of funds.entries()) {
    const id = profileId(fund);
    assert.deepEqual(point(snapshot,fund),{anchor:id,inputs:[id],observedThrough:retrievedAt,sourceDate:prior,
      candidate:[1,1,0,-1,-1][i]});
  }
  assert.equal(point(example([5,5,5,5,1]),"TLT")?.candidate,1);
});

test("equity breadth counts one sign from each of the four equity funds",() => {
  const snapshot = example();
  const original = structuredClone(snapshot);
  const expected = {anchor:optionMarketAnchor,inputs:funds.slice(0,4).map(profileId),
    observedThrough:retrievedAt,sourceDate:prior,candidate:1};
  // Two mild positives and one extreme negative would tie by distance.
  assert.deepEqual(point(snapshot),expected);
  assert.deepEqual(snapshot,original);
  assert.deepEqual(point(edition(snapshot.signals.slice(0,4).reverse())),expected);
  assert.deepEqual(point(example([2,2,5,3,1])),expected);
  assert.equal(point(example([1,4,4,3,1]))?.candidate,-1);
  assert.equal(point(example([1,4,3,3,1]))?.candidate,0);
  assert.equal(point(example([3,3,3,3,5]))?.candidate,0);
  for (const fund of funds.slice(0,4))
    assert.equal(point(edition(snapshot.signals.filter(s=>s.id!==profileId(fund)))),null);
  assert.equal(point(edition([...snapshot.signals,snapshot.signals[0]])),null);
  assert.equal(point(edition([...snapshot.signals,{...snapshot.signals[0],id:optionMarketAnchor}])),null);
});

test("invalid, stale, unauthenticated or mixed-source rows never become neutral candidates",() => {
  const mutations:((row:Signal)=>void)[] = [
    r=>{r.status="unavailable";},r=>{r.status="stale";},r=>{r.failureKind="validation";},
    r=>{r.collectionNote="retained";},r=>{r.instruments=["MARKET"];},r=>{r.scores.daily=0;},
    r=>{r.directionalInstruments=["SPY"];},r=>{r.family="technicals";},r=>{r.staleAfterDays=100;},
    r=>{r.source.sha256=null;},r=>{r.source.sha256="short";},r=>{r.source.observedAt="2026-12-10";},
    r=>{r.source.sha256="0".repeat(64);},r=>{Object.assign(r.series[0],{is_gap:true});},
    r=>{r.source.retrievedAt="2026-12-11T22:00:00.000Z";},r=>{r.source.retrievedAt=issuedAt;},
    r=>{r.source.url="https://example.com/";},r=>{r.source.releasedAt=open;},
    r=>{r.source.vintageAt=open;},r=>{r.metrics[0].value=NaN;},r=>{r.series[0].value=3;},
    r=>{r.metrics[0].unit="percent";},r=>{r.metrics[0].label="Other";},r=>{r.metrics[2].date=prior+"T00:00:00Z";},
    r=>{r.metrics[1].value=1.5;},r=>{r.metrics.pop();},r=>{r.series=[];},
    r=>{r.metrics[0].value=r.series[0].value=0;},r=>{r.metrics[0].value=r.series[0].value=6;},
  ];
  for (const change of mutations) {
    const s = example();
    change(s.signals[0]);
    assert.equal(point(s,"SPY"),null);
    assert.equal(point(s),null);
  }
  const mixed = example();
  mixed.signals[1].source.sha256 = "b".repeat(64);
  assert.equal(point(mixed),null);
  mixed.signals[1].source.sha256 = stamp.sha256;
  mixed.signals[1].source.retrievedAt = "2026-12-13T07:29:59.999Z";
  assert.equal(point(mixed),null);
  const gap = example();
  gap.collectionErrors.push(profileId("DIA")+": missing");
  assert.equal(point(gap),null);
});

test("require adjacent full U.S. sessions, the exact opening instant and an as-issued pre-open observation",() => {
  const s = example();
  assert.equal(point({...s,issuedAt:open}),null);
  assert.equal(point({...s,cutoff:open}),null);
  assert.equal(point({...s,issuedAt:"invalid"}),null);
  assert.equal(optionDailyInput(s,"SPY",prior,"2026-12-15T14:30:00.000Z"),null);
  assert.equal(optionDailyInput(s,"SPY",prior,"2026-12-14T14:29:59.999Z"),null);
  assert.equal(optionDailyInput(s,"SPY","bad",open),null);
  assert.equal(optionDailyInput(s,"SPY",prior,"invalid"),null);
  for (const [session,stamp,opening] of [
    ["2026-11-25","2026-11-27T12:48:00.000Z","2026-11-27T14:30:00.000Z"],
    ["2026-11-27","2026-11-30T12:48:00.000Z","2026-11-30T14:30:00.000Z"],
  ]) {
    const row = optionProfile("SPY",{turnover:2,term:3,skew:4},{session,retrievedAt:stamp,sha256:"b".repeat(64)});
    assert.equal(optionDailyInput({...edition([row]),issuedAt:stamp,cutoff:stamp},"SPY",session,opening),null);
  }
});

test("private enrollment reproduces all five originals, including the packet hash and the 65-session ranks",async t => {
  const root = await mkdtemp(join(tmpdir(),"daily-options-synthetic-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await assert.rejects(verifyOptionDailyInput(root,edition([])),/Missing/);
  await assert.rejects(verifyOptionDailyInput(root,example()),/original delivery/);
  const dates = trailingExchangeSessions("2026-08-01",prior).slice(-65);
  const originals = funds.map((symbol,i) => {
    const series = dates.map((date,j)=>({date,putVol:j===64 ? [20,20,60,40,60][i] : 40,
      callVol:60,putOi:300,callOi:700,iv25p:0.24,iv25c:0.2,skew25d:0.04,atmIv:0.2,atmIv60:0.22,atmIv90:0.25}));
    const text = JSON.stringify({isPreview:false,previewReason:null,data:{ticker:symbol,window:"1y",series}});
    return {symbol,text,route:optionHistoryRoute(symbol),retrievedAt,sha256:createHash("sha256").update(text).digest("hex")};
  });
  const reports = originals.map((o,i)=>dailyOptionReport(o,funds[i],prior,retrievedAt));
  await durableJSON(dailyOptionFile(root,prior),{schemaVersion:1,reportDate:prior,startedAt:retrievedAt,
    capturedAt:retrievedAt,reports},true);
  const s = edition(await retainOptionWindow(root,originals,retrievedAt));
  await verifyOptionDailyInput(root,s);
  assert.equal(point(s)?.candidate,1);
  await assert.rejects(verifyOptionDailyInput(root,edition(s.signals.slice(0,4))),/Incomplete/);
  const forged = structuredClone(s);
  for (const row of forged.signals) row.source.sha256="b".repeat(64);
  assert.equal(point(forged)?.candidate,1);
  await assert.rejects(verifyOptionDailyInput(root,forged),/original delivery/);
});
