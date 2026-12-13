import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,readFile,rm,unlink} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {
  adjacentTokyo,dueJapan,japanLongBonds,JGB_URL,JGB_JA_URL,replaceJapanLongBonds,validateJapanLongBonds,
} from "../lib/consensus/japan-long-bonds.ts";
import {
  readJapanPair,retainJapanPair,collectJapanLongBonds,loadJapanLongBonds,verifyJapanOriginals,
} from "../lib/consensus/japan-long-bonds-source.ts";
import {priorYieldPoints} from "../lib/consensus/japan-bond-study.ts";
import {directionalPanel} from "../lib/consensus/directional-panel.ts";
import {effectiveStatus} from "../lib/consensus/engines/v2.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const cutoff="2026-12-13T09:11:00.000Z";
const tick="2026-12-14T00:30:00.000Z";
const digest=(s:Buffer)=>createHash("sha256").update(s).digest("hex");
const fields=[1,2,3,4,5,6,7,8,9,10,15,20,25,30,40];
// Generate a tiny all-synthetic Shift-JIS pair. Escape the fixed Japanese
// header tags separately from variable date columns and numeric cells.
const file=(jp:boolean, days=[1,2,3,4,7,8,9,10],fault=false,retrievedAt=cutoff)=>{
  const head=jp ? "国債金利情報 (令和8年12月)" : "Interest Rate (December 2026)";
  const rows=[head+",".repeat(15)+(jp?"(単位 : %)":"(Unit : %)"),
    [jp?"基準日":"Date",...fields.map(n=>n+(jp?"年":"Y"))].join(","),
    ...days.map(d=>[jp?"R8.12."+d:"2026/12/"+d,
      ...fields.map(n=>fault && n===1?2:n===20?(10-d)*0.1+2:n===30?3:1)].join(",")),
    ",".repeat(15),jp?"※最新のcsv":"※If you cannot download"];
  const chars:Record<string,string>={"※": "81a6", "の": "82cc", "令": "97df", "位": "88ca", "債": "8dc2", "利": "9798", "単": "9250", "和": "9861", "国": "8d91", "基": "8aee", "報": "95f1", "年": "944e", "情": "8fee", "新": "9056", "日": "93fa", "最": "8dc5", "月": "8c8e", "準": "8f80", "金": "8be0"};
  const bytes=Buffer.from([...rows.join("\r\n")].map(c=>chars[c]??c.charCodeAt(0).toString(16).padStart(2,"0")).join(""),"hex");
  return {url:jp?JGB_JA_URL:JGB_URL,sha256:digest(bytes),retrievedAt,raw:bytes.toString("base64")};
};
const pair=()=>[file(false),file(true)];
test("Tokyo publication time expires the previous release, including holidays and the year boundary",()=>{
  assert.deepEqual(dueJapan(cutoff),{prior:"2026-12-09",latest:"2026-12-10",scheduled:"2026-12-11T00:30:00.000Z",next:tick});
  assert.equal(dueJapan("2026-12-14T00:29:59.999Z").latest,"2026-12-10");
  assert.equal(dueJapan(tick).latest,"2026-12-11");
  assert.equal(dueJapan("2027-01-04T00:30:00.000Z").latest,"2026-12-30");
  assert.equal(adjacentTokyo("2027-01-08",1),"2027-01-12");
  assert.equal(dueJapan("2027-01-05T01:00:00.000Z").prior,"2026-12-30");
  assert.throws(()=>dueJapan("2029-01-01T12:00:00.000Z"));
});
test("cross-language verification covers other tenors, session gaps, weekend rows and receipt clocks",()=>{
  assert.equal(readJapanPair(pair(),false,cutoff).length,8);
  const early="2026-12-11T00:29:59.999Z";
  for(const bad of [[file(true),file(false)],[file(false),file(true,undefined,true)],
    [file(false,undefined,false,early),file(true)],[file(false),{...file(true),sha256:"b".repeat(64)}],
    ...[[1,2,4],[1,2,3,4,5],[2,3,4],[1,2,2]].map(ds=>[file(false,ds),file(true,ds)])])
    assert.throws(()=>readJapanPair(bad,false,cutoff));
});
test("original two-language receipt replays without a request, then expires and leaves the TLT vote unchanged",async t=>{
  const root=await mkdtemp(join(tmpdir(),"tdc-jgb-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await retainJapanPair(root,pair(),false,cutoff);
  assert.equal((await collectJapanLongBonds(root,async()=>{throw Error("Unexpected request")},()=>cutoff)).requests,0);
  const row=await loadJapanLongBonds(root,cutoff);
  assert.ok(row);
  assert.equal(row.series[0].value,-5);
  assert.equal(row.metrics[4].value,100);
  assert.equal(effectiveStatus(row,tick),"stale");
  assert.equal(await loadJapanLongBonds(root,tick),null);
  const old:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-13T05-19-25-787Z.json",import.meta.url),"utf8"));
  const base={...old,issuedAt:cutoff,cutoff};
  const active=replaceJapanLongBonds(base,row);
  assert.equal(directionalPanel(active,"TLT").find(r=>r.id==="international")?.score,1);
  assert.equal(directionalPanel(active,"TLT","2026-12-14T14:30:00.000Z").find(r=>r.id==="international")?.score,null);
  assert.deepEqual(directionalPanel(active,"SPY"),directionalPanel(base,"SPY"));
  assert.deepEqual(row.scores,{daily:null,weekly:null,monthly:null});
  await verifyJapanOriginals(root,active.signals,cutoff);
  await unlink(join(root,".consensus/private-japan-long-bonds/v1/current-2026-12-10.json"));
  await assert.rejects(verifyJapanOriginals(root,active.signals,cutoff));
});
test("published comparison binds the exact date, changes and unit",()=>{
  const first={date:"2026-12-09",twenty:3.623,thirty:3.951};
  const last={date:"2026-12-10",twenty:3.610,thirty:3.947};
  const stamp={sha256:"1".repeat(64),retrievedAt:cutoff};
  const row=japanLongBonds(first,last,stamp,cutoff);
  assert.equal(row.series[0].value,-0.85);
  assert.equal(row.metrics.at(-1)!.value,33.7);
  assert.throws(()=>japanLongBonds(last,first,stamp,cutoff));
  assert.throws(()=>japanLongBonds(first,last,stamp,tick));
  assert.throws(()=>validateJapanLongBonds([row,row],cutoff));
  row.series[0].value=1;
  assert.throws(()=>validateJapanLongBonds([row],cutoff));
});
test("historical release convention never reads the publication date’s own yields",()=>{
  const yields=[1,2,3,4].map((n,i)=>({date:"2026-10-0"+(i<2?n:n+2),twenty:n/10,thirty:n/5}));
  const points=priorYieldPoints(yields);
  assert.deepEqual(points[0],{release:"2026-10-05T00:30:00.000Z",end:"2026-10-02",value:-15});
  yields[2].twenty=5;
  assert.deepEqual(priorYieldPoints(yields)[0],points[0]);
  assert.notEqual(priorYieldPoints(yields)[1].value,points[1].value);
  yields[3].date="2026-11-03";
  assert.throws(()=>priorYieldPoints(yields));
});
