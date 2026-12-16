import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {exchangeSessions} from "../lib/consensus/exchange-calendar.ts";
import {regularChartValues,regularChartSignal,validateRegularCharts,type ChartBar} from "../lib/consensus/regular-chart.ts";
import {actionCover, readChartEvidence, verifyRegularChartOriginals} from "../lib/consensus/regular-chart-source.ts";

const dates=exchangeSessions("2026-11-12","2026-12-11");
const bars=():ChartBar[]=>dates.map((session,i)=>({session,open:100+i,close:100+i,
  high:102+i,low:98+i,volume:4000,trade_count:41}));
const hour={open:120,high:121,low:119,close:120};
const at="2026-12-13T10:00:00.000Z",through=dates[20],hash="e".repeat(64);
const signal=()=>regularChartSignal("TLT",through,regularChartValues(bars(),bars(),[],hour),at,hash,at);

test("twenty daily returns use 21 rows, respect the holiday, and keep the newest extreme out of the levels",()=>{
  const raw=bars();
  assert.equal(dates.length,21);
  assert.ok(dates.includes("2026-11-27"));
  const values=regularChartValues(raw,raw,[],hour);
  assert.deepEqual(values,[1.7,0,20,0.9,1,1]);
  raw[20].high=500;
  raw[20].low=1;
  assert.deepEqual(regularChartValues(raw,raw,[],hour),values);
  for(const [close,side] of [[119,0],[121,0],[122,1],[118,-1]]){
    raw[20].close=close;
    assert.equal(regularChartValues(raw,raw,[],hour)[1],side);
  }
});

test("dividend ex-dates adjust the preceding closes and ranges only and the current day can be ex",()=>{
  const cash=[{session:dates[0],amount:2},{session:dates[10],amount:1.09},{session:through,amount:1.19}];
  const values=regularChartValues(bars(),bars(),cash,hour);
  assert.equal(values[2],Number((100*(120/(100*.99**2)-1)).toFixed(1)));
  assert.deepEqual(values,regularChartValues(bars(),bars(),cash.slice(1),hour));
  assert.throws(()=>regularChartValues(bars(),bars(),cash.toReversed(),hour));
  assert.throws(()=>regularChartValues(bars(),bars(),[...cash,cash[2]],hour));
  assert.throws(()=>regularChartValues(bars(),bars(),[{session:dates[1],amount:100}],hour));
});

test("declining swing, interior level and ambiguous same-day high/low",()=>{
  const down=bars().map((b,i)=>({...b,open:120-i,close:120-i,high:122-i,low:118-i}));
  const h={open:100,high:101,low:99,close:100};
  assert.deepEqual(regularChartValues(down,down,[],h).slice(-2),[-1,1]);
  down[20].high=115; down[20].close=112;
  assert.deepEqual(regularChartValues(down,down,[],h).slice(-2),[-1,4]);
  down[0].low=50;
  assert.throws(()=>regularChartValues(down,down,[],h),/swing/);
});

test("fail on an absent or changed bar, share basis, status or regular hour",()=>{
  const raw=bars();
  assert.throws(()=>regularChartValues(raw.slice(1),raw,[],hour));
  for(const k of ["open","high","low","close","volume","trade_count"] as const){
    const split=bars();
    split[5][k]+=1;
    assert.throws(()=>regularChartValues(raw,split,[],hour));
  }
  const shifted=bars();shifted[8].session=dates[7];
  assert.throws(()=>regularChartValues(shifted,shifted,[],hour));
  assert.throws(()=>regularChartValues(raw,raw,[],{...hour,open:120.01}));
  assert.throws(()=>regularChartValues(raw,raw,[],{...hour,high:122.01}));
  assert.throws(()=>regularChartValues(raw,raw,[],{...hour,low:121}));
  assert.throws(()=>regularChartSignal("TLT","2026-11-27",[1,0,1,1,1,1],at,hash,at));
});

test("freeze only a continuous action cover, prefer the longest window and reject future files",()=>{
  const head={start:dates[0],end:dates[10]},tail={start:dates[8],end:dates[20]};
  const after={start:dates[0],end:"2026-12-14"};
  assert.deepEqual(actionCover(dates,[tail,after,head]),[head,tail]);
  assert.deepEqual(actionCover(dates,[tail,{...head,end:dates[20]},head]),[{...head,end:dates[20]}]);
  assert.equal(actionCover(dates,[{...tail,start:dates[12]},head,after]),null);
  assert.equal(actionCover(dates,[after]),null);
});

test("the previous date expires without reading an obsolete file, including an early close", async () => {
  const root = await mkdtemp(join(tmpdir(), "tdc-chart-expiry-"));
  try {
    const dir = join(root, ".consensus/private-market-history/regular-chart-v1");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    for (const [session, expiry] of [["2026-12-11", "2026-12-14T21:00:00.000Z"],
                                    ["2026-12-23", "2026-12-24T18:00:00.000Z"]]) {
      await writeFile(join(dir, "SPY-" + session + ".json"), "bad receipt", {mode: 0o600});
      await assert.rejects(readChartEvidence(root, new Date(Date.parse(expiry) - 1).toISOString()));
      assert.deepEqual(await readChartEvidence(root, expiry), []);
    }
    await assert.rejects(verifyRegularChartOriginals(root, [signal()], "2026-12-14T21:00:00.000Z"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("only bounded, unscored, derived values appear and expire at the next regular close",()=>{
  const s=signal();
  validateRegularCharts([s],"2026-12-14T20:59:59.999Z");
  assert.deepEqual(s.scores,{daily:null,weekly:null,monthly:null});
  assert.deepEqual(s.directionalInstruments,[]);
  assert.equal(s.source.observedAt,"2026-12-11T21:00:00.000Z");
  assert.doesNotMatch(JSON.stringify(s),/trade_count|volume|price":|session":|referencePrice|rawBars/);
  assert.throws(()=>validateRegularCharts([s],"2026-12-14T21:00:00.000Z"));
  assert.throws(()=>validateRegularCharts([s],"2026-12-13T09:59:59.999Z"));
  assert.throws(()=>validateRegularCharts([s,s],at));
  for(const [i,n] of [[0,-1],[1,2],[2,-100],[3,-1],[4,0],[5,8],[5,.5],[0,1.11]]){
    const copy=signal();copy.metrics[i].value=n;
    assert.throws(()=>validateRegularCharts([copy],at));
  }
  for(const changed of [{...s,instruments:["DIA"] as ["DIA"]},{...s,directionalInstruments:["TLT"] as ["TLT"]},
      {...s,summary:"replacement"},{...s,scores:{...s.scores,daily:1}}]){
    assert.throws(()=>validateRegularCharts([changed],at));
  }
});
