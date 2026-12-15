import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import test from "node:test";
import { exchangeSessions } from "../lib/consensus/exchange-calendar.ts";
import { renderDownloadCheck } from "../lib/consensus/private-study-board.ts";
import { RANGE_FUNDS } from "../lib/consensus/regular-session-range.ts";
import { checkDatedDelivery, comparedEndpoints, comparedPages, preparePriceTables, type DatedDelivery } from "../lib/consensus/trading-commodity-delivery.ts";

const through="2026-12-14", days=exchangeSessions("2026-11-20",through);
const bars=days.map(session=>({session,open:100,close:100.01}));
const tables=(start:number)=>RANGE_FUNDS.map((fund,i)=>({fund,sha256:String(i).repeat(64),
  bars:structuredClone(bars.slice(start,start+15))}));
const controls=()=>RANGE_FUNDS.map(fund=>({fund,session:through,open:100,close:100.01,cash:fund==="IWM"}));

test("the earlier table omits the new day and identifies both sides of a revision privately",()=>{
  const old=tables(0), fresh=tables(1);
  assert.equal(comparedPages(fresh,through,null),null);
  assert.equal(comparedPages(fresh,through,old)?.compared,70);
  old[1].bars[0].open=80;
  fresh[0].bars[14].close=85;
  assert.deepEqual(comparedPages(fresh,through,old)?.changes,[]);
  fresh[1].bars[2].open=87.54;
  old[1].bars[3].close=96.42;
  const report=comparedPages(fresh,through,old);
  assert.deepEqual(report?.changes,[{fund:"QQQ",session:days[3],open:true,close:true}]);
  assert.doesNotMatch(JSON.stringify(report),/87\.54|96\.42/);
});

test("missing, duplicate, shifted or invalid controls cannot substitute for a fund",()=>{
  for(const patch of [
    (p:ReturnType<typeof tables>)=>p.pop(),
    (p:ReturnType<typeof tables>)=>p[1]=p[0],
    (p:ReturnType<typeof tables>)=>p[3].bars[0].session=days[0],
    (p:ReturnType<typeof tables>)=>p[4].bars[2].close=NaN,
    (p:ReturnType<typeof tables>)=>p[0].bars.pop(),
  ]){
    const p=tables(1);patch(p);assert.throws(()=>comparedPages(p,through,tables(0)));
  }
  assert.throws(()=>comparedPages(tables(1),through,tables(1)));
  const native=controls();native[1].session=days[14];
  assert.throws(()=>comparedEndpoints(tables(1),through,native));
  native[1]=native[4];assert.throws(()=>comparedEndpoints(tables(1),through,native));
  assert.throws(()=>comparedEndpoints(tables(1),through,controls().slice(1)));
});

test("compare only same-session endpoints with both tolerances and an independent sign check",()=>{
  const c=controls();
  c[0].open=99.96;
  c[1].close=100.17;
  c[2].close=99.99;
  c[3].close=100.02;
  c[4].open=100.01; // flat
  const result=comparedEndpoints(tables(1),through,c);
  assert.deepEqual(result.map(f=>f.withinLimits),[false,false,false,true,false]);
  assert.equal(result[2].exDate,true);
  assert.equal(result[2].sameDirection,false);
  assert.equal(result[2].closeOK,true);
  assert.equal(result[3].closeEqual,false);
});

test("the local monitor distinguishes a delivered table from a completed reference check",()=>{
  const p=tables(1);
  const report:DatedDelivery={source:"https://trading-commodity.com",scope:"private_table_delivery",through,
    from:days[1],sessions:15,funds:5,pages:"secret-pages",checkedAt:"2026-12-15T13:00:00.000Z",identity:"abc",
    settlements:0,trained:false,review:false,overlap:comparedPages(p,through,tables(0)),
    native:{edition:"unit",observedAt:"2026-12-14T13:30:00.000Z",sha256:"secret-seal",funds:comparedEndpoints(p,through,controls())}};
  const html=renderDownloadCheck(report);
  assert.match(html,/70 overlapping/);
  assert.match(html,/full comparison remains open/);
  assert.equal((html.match(/<td>Agrees/g)||[]).length,5);
  assert.doesNotMatch(html,/100\.01|secret-|2026-12-14T13:30/);
  assert.doesNotMatch(renderDownloadCheck({...report,native:null}),/Agrees/);
  assert.match(renderDownloadCheck({...report,native:"review"}),/Check the original/);
});

test("a late or invalid primary leaves one dated download and cannot trigger a second live visit", async t=>{
  const fixed = "2026-12-15T13:01:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(fixed)});
  const root=await mkdtemp(join(tmpdir(),"daily-consensus-table-"));
  try {
    const dir=join(root,"scripts");
    await mkdir(dir);
    // The subprocess stands in for the policy-checked private pipe. No network.
    await writeFile(join(dir,"trading_commodity_source.py"),`
import sys,json
from pathlib import Path
dates=json.load(sys.stdin)
with Path("calls").open("a") as log:
    log.write(("live" if "--collect" in sys.argv else "offline")+"\\n")
print(json.dumps([dict(symbol=s,source="https://trading-commodity.com/download/"+s.lower()+"/",
    started="2026-12-15T13:00:00.000+00:00",retrieved="2026-12-15T13:00:01.000+00:00",
    modified="2026-12-15T05:15:00+00:00",sha256=str(i)*64,
    bars=[dict(session=d,open="100.01",close="100.11") for d in dates])
    for i,s in enumerate(["SPY","QQQ","IWM","DIA","TLT"])]))
`);
    const noFeed=await preparePriceTables(root,false,true);
    const broken=await preparePriceTables(root,true,true);
    assert.equal(noFeed.status,"regular_daily_unavailable");
    assert.equal(broken.status,"regular_check_incomplete");
    assert.equal(noFeed.identity,broken.identity);
    if(!("native" in noFeed))assert.fail("missing dated delivery");
    assert.equal(noFeed.native,null);
    assert.equal(noFeed.through,through);
    assert.equal(noFeed.settlements,0);
    assert.doesNotMatch(JSON.stringify(noFeed),/100\.01|100\.11/);
    await assert.rejects(checkDatedDelivery(root,true,fixed,through));
    await assert.rejects(checkDatedDelivery(root,false,fixed,"2026-12-15"));
    const log=await readFile(join(root,"calls"),"utf8");
    assert.deepEqual(log.trim().split("\n"),["live","live","offline"]);
    await assert.rejects(preparePriceTables(root,false,false,"2026-12-15T12:50:00.000Z"));
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});
