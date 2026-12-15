import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dailyPoint } from "../lib/consensus/daily-rule-features.ts";
import { directionalPanel } from "../lib/consensus/directional-panel.ts";
import type { Snapshot } from "../lib/consensus/types.ts";
import { collectCompletedCharts, collectPriorCharts, hoursFromChart, readPriorHours, verifyPriorHours } from "../lib/consensus/prior-hour-source.ts";
import { HOUR_PREFIX, HOUR_SOURCE, priorHourSignals, priorHourWindow, replacePriorHours, validatePriorHours } from "../lib/consensus/prior-hours.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { prepareReviewedMorningTape } from "../lib/consensus/morning-tape-review.ts";
import { validateSourceCitation } from "../lib/consensus/source-citation.ts";
import { validateMorningTape } from "../lib/consensus/morning-tape.ts";
import { readMorningTape } from "../lib/consensus/morning-tape-source.ts";
import { effectiveStatus } from "../lib/consensus/engines/v2.ts";

const cutoff = "2026-12-14T12:40:00.000Z", bell = "2026-12-14T14:30:00.000Z";
const session = "2026-12-11", stamp = Date.parse(session + "T14:30:00Z");
const bars = Array.from({ length: 30 }, (_, i) => {
  const start = stamp + (i - 4) * 900_000;
  return {
    timestamp: start, date: "Fri " + new Date(start - 18_000_000).toISOString().slice(11, 16),
    session: i < 4 ? "pre" : "regular", open: 6, low: 3, high: 9, close: i < 4 ? 6 : i > 25 ? 5 : 7,
    volume: 20, adjusted: true,
  };
});
function delivery(data = bars) {
  const body = Buffer.from(JSON.stringify(data));
  return { body, retrievedAt: cutoff, sha256: createHash("sha256").update(body).digest("hex"), temporary: false };
}
function chart(data = bars, fund = "IWM") {
  const { body, sha256, retrievedAt } = delivery(data);
  return { path: "stocks/chart?ticker=" + fund + "&timeframe=5D", sha256, retrievedAt, base64: body.toString("base64") };
}

test("four real intervals are needed per hour, flat is not up, missing never becomes flat", () => {
  const doc = chart();
  assert.deepEqual(hoursFromChart(doc, "IWM", cutoff),
    { fund: "IWM", session, retrievedAt: cutoff, sha256: doc.sha256, before: 0, first: 4, last: 0, regularDirection:-1, premarket:null });
  assert.equal(hoursFromChart(chart(bars.slice(1)), "IWM", cutoff).before, null);
  assert.equal(hoursFromChart(chart(bars.filter((_, i) => i !== 1)), "IWM", cutoff).first, 4);
  for (const data of [bars.slice(0, -1), bars.filter((_, i) => i !== 16), [...bars, bars[29]], [...bars].reverse(),
      [{ ...bars[0], adjusted: false }, ...bars.slice(1)], [{ ...bars[0], session: "regular" }, ...bars.slice(1)]])
    assert.throws(() => hoursFromChart(chart(data), "IWM", cutoff));
  for (const altered of [{ ...doc, retrievedAt: session + "T21:19:59.999Z" }, { ...doc, sha256: "a".repeat(64) },
      { ...doc, retrievedAt: bell }, chart(bars, "DIA")])
    assert.throws(() => hoursFromChart(altered, "IWM", cutoff));
  assert.equal(priorHourWindow("2026-11-30T13:00:00.000Z"), null); // shortened Friday
  assert.equal(priorHourWindow(bell), null);
  assert.equal(priorHourWindow("2026-12-13T13:00:00.000Z"), null);
});

test("keeps all four equities separate from TLT, validates immutable counts, clocks and zero forecast weight", () => {
  const data = RANGE_FUNDS.map(fund => hoursFromChart(chart(bars, fund), fund, cutoff));
  data[4].before = 4;
  const all = priorHourSignals(data, cutoff);
  assert.equal(all.length, 12);
  validateMorningTape(all, cutoff);
  validatePriorHours(all, cutoff);
  validateSourceCitation(HOUR_SOURCE);
  assert.doesNotMatch(JSON.stringify(all), /base64|timeframe|volume|timestamp|low":/);
  assert.equal(all.find(s => s.id === HOUR_PREFIX + "before-MARKET")!.metrics[0].value, 0);
  assert.deepEqual(all.find(s => s.id === HOUR_PREFIX + "regular-MARKET")!.metrics.map(m => m.value), [16, 0, 4, 0, 0]);
  const partial = replacePriorHours(all, data.map(r => r.fund === "DIA" ? { ...r, before: null } : r), cutoff);
  assert.equal(partial.length, 10);
  assert.equal(partial.some(s => s.id === HOUR_PREFIX + "before-MARKET"), false);
  validatePriorHours(partial, cutoff);
  assert.deepEqual(replacePriorHours(partial, [], bell), []);
  for (const s of all) {
    assert.equal(effectiveStatus(s, cutoff), "available");
    assert.equal(effectiveStatus(s, bell), "stale");
  }
  assert.throws(() => priorHourSignals([...data, data[0]], cutoff));
  assert.throws(() => priorHourSignals([{ ...data[0], first: 5 }], cutoff));
  assert.throws(() => validatePriorHours(all, cutoff, bell));
  assert.throws(() => validatePriorHours(all.slice(0, -1), cutoff));
  for (const edit of [
    (s: typeof all[number]) => { s.scores.daily = 0.7; },
    (s: typeof all[number]) => { s.directionalInstruments = ["SPY"]; },
    (s: typeof all[number]) => { s.metrics[0].value = 2; },
    (s: typeof all[number]) => { s.source.sha256 = "a".repeat(64); },
    (s: typeof all[number]) => { s.source.observedAt = cutoff; },
    (s: typeof all[number]) => { s.id = "wrong"; },
  ]) {
    const copy = structuredClone(all);
    edit(copy[0]);
    assert.throws(() => validatePriorHours(copy, cutoff));
  }
});

function fullMorning(open=100,end=101) {
  const early=Array.from({length:22}, (_,i)=>{
    const timestamp=stamp+(i-22)*900_000;
    return {...bars[0],timestamp,date:"Fri "+new Date(timestamp-18_000_000).toISOString().slice(11,16),
      open,high:110,low:90,close:i===21?end:open};
  });
  return [...early,...bars.slice(4)];
}

test("the first and last trades set the premarket sign, with half-tenths, interior gaps and missing edges checked separately",()=>{
  for(const [price,direction] of [[100.05,1],[100.0499,0],[99.95,-1],[99.9501,0],[100,0]]) {
    const current=hoursFromChart(chart(fullMorning(100,price)), "IWM", cutoff);
    assert.deepEqual(current.premarket,{direction,intervals:22});
    assert.equal(current.regularDirection,-1);
  }
  const remove=(from:number,through:number)=>hoursFromChart(
    chart(fullMorning().filter((_,i)=>i<from||i>through)), "IWM", cutoff);
  assert.deepEqual(remove(6,6).premarket,{direction:1,intervals:21});
  for(const [from,through] of [[0,0],[4,7],[12,15],[19,19],[21,21]])assert.equal(remove(from,through).premarket,null);
  assert.equal(remove(0,0).before,1);
  const data=RANGE_FUNDS.map(f=>hoursFromChart(chart(fullMorning(),f),f,cutoff));
  const signals=priorHourSignals(data,cutoff);
  validatePriorHours(signals,cutoff);
  const market=signals.find(s=>s.id==="prior-hour-before-MARKET")!;
  assert.deepEqual(market.metrics.map(m=>m.value),[4,0,0,4,88]);
  market.metrics[1].value=1;
  assert.throws(()=>validatePriorHours(signals,cutoff));
  assert.throws(()=>priorHourSignals([{...data[0],regularDirection:2}],cutoff));
  assert.throws(()=>priorHourSignals([{...data[0],premarket:{direction:1,intervals:23}}],cutoff));
  assert.throws(()=>priorHourSignals([{...data[0],before:null}],cutoff));
});

test("a delayed primary tape can use a real chart comparison but cannot change a vote or hide a source conflict",async()=>{
  const snap:Snapshot=JSON.parse(await readFile(new URL("../public/consensus/2026-12-14T13-27-52-107Z.json",import.meta.url),"utf8"));
  const data=RANGE_FUNDS.map(f=>hoursFromChart(chart(fullMorning(100,f==="TLT"?101:99),f),f,cutoff));
  const sessions=snap.signals;
  snap.signals=replacePriorHours(sessions,data,snap.cutoff);
  const panel=(scope:"SPY"|"TLT"|"MARKET",early=true)=>directionalPanel(snap,scope)
    .find(r=>r.id===(early?"premarket":"technicals"))!;
  const target="2026-12-14";
  assert(dailyPoint(snap,"fund-premarket","SPY",target));
  assert(dailyPoint(snap,"market-session","MARKET",target));
  assert.equal(panel("SPY").rule,"prior-premarket");
  assert.equal(panel("SPY").score,1);
  assert.equal(panel("SPY",false).score,1);
  const main=snap.signals.find(r=>r.id==="mh-session-premarket-SPY")!;
  const label=main.metrics[0].label;
  main.metrics[0].label="Invalid";
  assert.equal(panel("SPY").score,null);
  main.metrics[0].label=label;
  snap.signals=snap.signals.filter(r=>!r.id.startsWith("mh-session-") && !r.id.startsWith("firstrate-"));
  for(const r of ["fund-session","fund-premarket"] as const)
    for(const f of RANGE_FUNDS) assert.equal(dailyPoint(snap,r,f,target),null);
  for(const r of ["market-session","market-premarket"] as const)
    assert.equal(dailyPoint(snap,r,"MARKET",target),null);
  assert.equal(panel("SPY").rule,"chart-prior-premarket");
  assert.equal(panel("SPY",false).rule,"chart-prior-regular");
  assert.equal(panel("SPY",false).score,-1);
  assert.equal(panel("MARKET").score,-1);
  assert.equal(panel("TLT").score,1);
  assert.equal(panel("MARKET",false).score,-1);
  assert.equal(panel("MARKET").kind,"observed");
  assert.deepEqual(directionalPanel(snap,"SPY").filter(r=>r.kind==="issued").map(r=>r.id),["liquidity","rates","fx"]);
  data[1].premarket=null;
  snap.signals=replacePriorHours(snap.signals,data,snap.cutoff);
  assert.equal(panel("MARKET").score,null);
  assert.equal(panel("SPY").score,-1);
  assert.equal(panel("MARKET",false).score,-1);
});

test("a missing primary close preserves independent charts once, isolates damage and leaves the morning study empty", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(cutoff) });
  const root = await mkdtemp(join(tmpdir(), "tdc-hours-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, ".consensus/private-sentisense");
  await mkdir(folder, { mode: 0o700, recursive: true });
  const previous = process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(() => { if (previous !== undefined) process.env.SENTISENSE_API_KEY = previous; });
  const sent: string[] = [], delays: number[] = [];
  const options = { scheduled: true, pause: async (n: number) => { delays.push(n); },
    receive: async (path: string) => {
      sent.push(path);
      assert.match(path, /timeframe=5D$/);
      if (path.includes("QQQ")) throw Error("missed chart");
      return delivery(path.includes("DIA") ? bars.slice(1) : bars);
    } };
  await writeFile(join(folder, "temporary-access.json"),
    JSON.stringify({ apiKey: "fixture", expiresAt: Date.now() / 1000 + 5000 }), { mode: 0o600 });
  await prepareReviewedMorningTape(root, options);
  assert.equal(sent.length, 0);
  await writeFile(join(folder, "credentials.json"), JSON.stringify({ apiKey: "fixture" }), { mode: 0o600 });
  const report = await prepareReviewedMorningTape(root, options);
  assert.deepEqual(sent, RANGE_FUNDS.map(f => chart(bars, f).path));
  assert.deepEqual(delays, Array(5).fill(2700));
  assert.equal(report.ready, 0);
  assert.equal(report.states.SPY, "prior_close");
  assert.deepEqual((await readMorningTape(root, cutoff)).funds, []);
  const { rows } = await readPriorHours(root, cutoff);
  assert.equal(rows.length, 4);
  assert.equal(rows.find(r => r.fund === "DIA")!.before, null);
  const snapshot = { cutoff, issuedAt: cutoff, signals: priorHourSignals(rows, cutoff) };
  await verifyPriorHours(root, snapshot);
  await prepareReviewedMorningTape(root, options);
  assert.equal(sent.length, 5);
  const file = join(folder, "intraday-review/SPY-5D-2026-12-14.json");
  const raw = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify({ ...raw, sha256: "0".repeat(64) }));
  await assert.rejects(verifyPriorHours(root, snapshot));
  const after = await readPriorHours(root, cutoff);
  assert.deepEqual(after.invalid, ["SPY"]);
  assert.equal(after.rows.length, 3);
  await prepareReviewedMorningTape(root, options);
  assert.equal(sent.length, 5);
});

test("a manual prior-day capture can be read hours later without moving today's sample or requesting a second chart",async t=>{
  const at="2026-12-14T05:01:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(at)});
  const root=await mkdtemp(join(tmpdir(),"tdc-completed-charts-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,".consensus/private-sentisense");
  await mkdir(folder,{mode:0o700,recursive:true});
  const before=process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(()=>{if(before!==undefined)process.env.SENTISENSE_API_KEY=before;});
  const sent:string[]=[], delays:number[]=[];
  const finish=Date.now()/1000+90;
  await writeFile(join(folder,"temporary-access.json"),JSON.stringify({apiKey:"fixture",expiresAt:finish}),{mode:0o600});
  const options={pause:async (n:number)=>{delays.push(n);t.mock.timers.tick(n);},
    receive:async(route:string)=>{
      sent.push(route);
      const response={...delivery(fullMorning()),retrievedAt:new Date().toISOString()};
      return sent.length%2===0 ? response : {...response,temporary:true,perMinute:10};
    }};
  assert.deepEqual(await collectPriorCharts(root,{...options,scheduled:false}),{});
  assert.deepEqual(await collectCompletedCharts(root,{...options,scheduled:true}),{});
  assert.equal(sent.length,0);
  const first=await collectCompletedCharts(root,{...options,scheduled:false});
  assert.deepEqual(Object.values(first),Array(5).fill("saved"));
  assert.deepEqual(sent,RANGE_FUNDS.map(f=>chart(bars,f).path));
  assert.deepEqual(delays,Array(4).fill(6900));
  const stored=await collectCompletedCharts(root,{...options,scheduled:false});
  assert.deepEqual(Object.values(stored),Array(5).fill("stored"));
  t.mock.timers.setTime(Date.parse(cutoff));
  const {rows,invalid}=await readPriorHours(root,cutoff);
  assert.deepEqual(invalid,[]);
  assert.deepEqual(rows.map(r=>r.fund),RANGE_FUNDS);
  assert.ok(rows.every(r=>r.premarket?.intervals===22&&r.session===session&&Date.parse(r.retrievedAt)<finish*1000));
  const signals=priorHourSignals(rows,cutoff);
  await verifyPriorHours(root,{signals,cutoff,issuedAt:cutoff});
  assert.equal((await readMorningTape(root,cutoff)).funds.length,0);
  assert.deepEqual(await collectCompletedCharts(root,{...options,scheduled:false}),{});
  assert.equal(sent.length,5);
});

test("early chart collection respects midnight, full sessions and rate ceilings",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-11-30T05:00:00Z")});
  const root=await mkdtemp(join(tmpdir(),"tdc-early-limits-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,".consensus/private-sentisense");
  await mkdir(folder,{mode:0o700,recursive:true});
  const prior=process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(()=>{if(prior!==undefined)process.env.SENTISENSE_API_KEY=prior;});
  await writeFile(join(folder,"temporary-access.json"),
    JSON.stringify({apiKey:"fixture",expiresAt:Date.parse(bell)/1000}),{mode:0o600});
  let n=0;
  const options={scheduled:false,pause:async()=>{},receive:async()=>{
    n++;
    return {...delivery(fullMorning()),retrievedAt:new Date().toISOString(),temporary:false,perMinute:300};
  }};
  assert.deepEqual(await collectCompletedCharts(root,options),{});
  t.mock.timers.setTime(Date.parse("2026-12-14T04:59:59Z"));
  assert.deepEqual(await collectCompletedCharts(root,options),{});
  t.mock.timers.tick(1000);
  assert.equal(n,0);
  const first=await collectCompletedCharts(root,options);
  assert.equal(first.SPY,"review");
  assert.equal(n,1);
  assert.deepEqual((await readPriorHours(root,cutoff)).rows,[]);
  const second=await collectCompletedCharts(root,options);
  assert.equal(second.SPY,"attempted");
  assert.equal(n,1);
  t.mock.timers.setTime(Date.parse("2026-12-14T09:00:00Z"));
  assert.deepEqual(await collectCompletedCharts(root,options),{});
  assert.equal(n,1);
});

test("an expired manual grant or refused request stops the batch and preserves a verified partial receipt",async t=>{
  const clock=Date.parse("2026-12-14T05:05:00Z");
  t.mock.timers.enable({apis:["Date"],now:clock});
  const original=process.env.SENTISENSE_API_KEY;
  delete process.env.SENTISENSE_API_KEY;
  t.after(()=>{if(original!==undefined)process.env.SENTISENSE_API_KEY=original;});
  for(const expiry of [true,false]){
    const root=await mkdtemp(join(tmpdir(),"tdc-grant-window-"));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const folder=join(root,".consensus/private-sentisense");
    await mkdir(folder,{recursive:true,mode:0o700});
    const expiresAt=Date.now()/1000+(expiry?6:180);
    await writeFile(join(folder,"temporary-access.json"),JSON.stringify({apiKey:"fixture",expiresAt:Math.floor(expiresAt)}),{mode:0o600});
    let calls=0;
    const options={scheduled:false,pause:async(n:number)=>{t.mock.timers.tick(n);},receive:async()=>{
      if(++calls>1)throw Error("refused");
      return {...delivery(fullMorning()),retrievedAt:new Date().toISOString()};
    }};
    const observed=await collectCompletedCharts(root,options);
    assert.deepEqual(observed,{SPY:"saved",QQQ:expiry?"closed":"review"});
    assert.equal(calls,expiry?1:2);
    await collectCompletedCharts(root,options);
    assert.equal(calls,expiry?1:2);
    const h=await readPriorHours(root,cutoff);
    assert.deepEqual(h.rows.map(r=>r.fund),["SPY"]);
    assert.deepEqual(h.invalid,[]);
  }
});
