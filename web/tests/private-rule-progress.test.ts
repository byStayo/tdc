import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {familyMonitor} from "../lib/consensus/family-monitor.ts";
import {dailyRuleStatus} from "../lib/consensus/daily-rule-status.ts";
import type {DailyRuleBoard} from "../lib/consensus/daily-rule-board.ts";
import { trialCalendar, possibleDates } from "../lib/consensus/daily-trial-calendar.ts";
import {leastAdvanced,trialTiming,renderVoteProgress,scopeProgress} from "../lib/consensus/private-rule-progress.ts";
import {FAMILIES} from "../lib/consensus/registry.ts";
import {INSTRUMENTS,type Snapshot,type Instrument} from "../lib/consensus/types.ts";

const snapshot=JSON.parse(await readFile("public/consensus/2026-12-13T18-22-01-797Z.json","utf8")) as Snapshot;
const monitor=familyMonitor(snapshot,INSTRUMENTS.slice(1).flatMap(instrument=>FAMILIES.map(({id:family})=>({
  instrument,family,paired:0,neutral:0,directional:0,correct:0,abstained:10,
}))));
type Group=DailyRuleBoard["groups"][number];
const check=(instrument:Instrument,train=0,validation=0,test=0):Group["checks"][number]=>{
  if(instrument==="MARKET")throw Error("Fund required");
  return {
    instrument,train,validation,test,stage:"collecting_train",gate:"predates",enrolled:0,confirmed:0,blockers:[],
    native:true,registeredAt:snapshot.issuedAt,detail:"private text must stay out",
  };
};
function plan(){
  const groups:Group[]=dailyRuleStatus(snapshot).map(g=>({...g,ready:false,checks:g.comparisons.map(i=>check(i))}));
  return {edition:snapshot.id,asOf:snapshot.issuedAt,groups,target:groups[0].target,comparisons:groups.reduce((n,g)=>n+g.checks.length,0)};
}

test("the market's slowest separate cohort determines each phase, including ties and unknowns",()=>{
  const rows=[check("SPY",300,100,2),check("QQQ",300,21),check("IWM",300,21),check("DIA",300,100,42)];
  assert.deepEqual(leastAdvanced(rows),{total:321,phase:"Validation",remaining:79,values:[300,21,0],lag:["QQQ","IWM"]});
  assert.equal(leastAdvanced([{...rows[0],train:null},...rows.slice(1)]),null);
  for(const bad of [check("SPY",-1),check("SPY",301),check("SPY",231,1),check("SPY",300,40,1),check("SPY",300,100,101)])
    assert.throws(()=>leastAdvanced([bad]),/order/);
  assert.equal(leastAdvanced([check("TLT",300,100,100)])?.phase,"Complete");
});

test("the board combines all issued scopes and 101 separate checks without counting a reading as a vote",()=>{
  const board=plan();
  const views=INSTRUMENTS.map(scope=>scopeProgress(monitor,board,scope));
  assert.deepEqual(views.map(v=>[v.voting,v.policies,v.comparisons]),[
    [3,11,44],[3,11,11],[3,11,11],[3,11,11],[3,11,11],[1,13,13],
  ]);
  for(const v of views){
    assert.equal(v.rows.length,15);
    assert.equal(v.matched,v.comparisons);
    assert.equal(v.fresh+v.enrolled+v.ready+v.admitted,0);
    assert.equal(v.rows.find(r=>r.id==="social")?.progress,null);
  }
  const market=board.groups.find(g=>g.rule==="market-session")!;
  market.checks[0].gate="witnessed";
  market.checks[1].gate="admitted";
  market.checks[2].gate="needs_witness";
  market.checks[3].gate="unverified";
  market.provider="<private>";
  market.sourceDate="2026-12-11";
  const v=scopeProgress(monitor,board,"MARKET");
  assert.deepEqual([v.fresh,v.enrolled,v.admitted,v.voting],[3,2,1,3]);
  assert.equal(v.rows.find(r=>r.id===market.family)?.action,"Check original records");
  const html=renderVoteProgress(monitor,board);
  assert.equal(html.match(/data-vote-family=/g)?.length,90);
  assert.equal(html.match(/type="radio"/g)?.length,6);
  assert.match(html,/&lt;private&gt;/);
  assert.ok(html.includes('Input dated <time datetime="2026-12-11">2026-12-11</time>'));
  assert.equal(html.match(/Input dated/g)?.length,board.groups.filter(g=>g.sourceDate).length);
  assert.doesNotMatch(html,/private text|<private>|trainingSha|holdout|https?:|href="[^#]|<script|registration\.json/i);
  assert.throws(()=>renderVoteProgress(monitor,{...board,comparisons:1}),/count/);
  assert.throws(()=>renderVoteProgress(monitor,{...board,edition:"wrong"}),/match/);
  market.checks.pop();
  assert.throws(()=>renderVoteProgress(monitor,board),/Incomplete/);
});

test("the private calendar excludes opened, short and immediately following sessions before applying source lags", () => {
  const before = trialCalendar("2026-12-14T14:29:59.999Z");
  const opening = trialCalendar("2026-12-14T14:30:00.000Z");
  assert.deepEqual(before.slice(1), opening);
  assert.equal(before[0].session, "2026-12-14");
  assert.equal(opening[0].session, "2026-12-15");
  assert.ok(!before.some(w => ["2026-12-24","2026-12-25","2026-12-28"].includes(w.session)));
  const dates = (rule:Group["rule"]) => possibleDates(before,rule,snapshot.issuedAt);
  assert.equal(dates("market-taiwan")[0],"2026-12-14");
  assert.equal(dates("fund-ratings")[0],"2026-12-14");
  assert.equal(dates("fund-session")[0],"2026-12-15");
  assert.equal(dates("market-savings")[0],"2026-12-16");
  assert.equal(dates("fund-creation")[0],"2026-12-16");
  assert.ok(!dates("market-creation").includes("2026-12-29"));
  assert.ok(!dates("bond-duration").includes("2026-12-29"));
  assert.ok(!dates("bond-savings").includes("2027-10-12"));
  assert.ok(dates("fund-session").includes("2027-10-12"));
  assert.equal(possibleDates(before,"fund-taiwan","2026-12-14T01:00:00.000Z")[0],"2026-12-15");
  assert.equal(possibleDates(before,"fund-ratings","2026-12-14T00:00:00.000Z")[0],"2026-12-15");
  assert.equal(possibleDates(before,"fund-managers","2026-12-14T00:00:00.000Z")[0],"2026-12-14");
  assert.deepEqual(trialCalendar("2099-08-01T16:00:00.000Z"),[]);
  assert.throws(()=>trialCalendar("2026-12-14"),/cutoff/);
  assert.throws(()=>possibleDates(before,"fund-fed","bad"),/registration/);
});

test("the calendar projection treats four market clocks separately and gives unsettled entries no credit",()=>{
  const board=plan(),windows=trialCalendar(board.asOf).slice(0,4);
  const group=board.groups.find(g=>g.rule==="market-taiwan")!;
  const lag=group.checks[2];
  for(const c of group.checks)Object.assign(c,{train:300,validation:100,test:99});
  Object.assign(lag,{test:97,enrolled:505,confirmed:497});
  const copy=structuredClone(group);
  assert.deepEqual(trialTiming(group,windows),{remaining:3,available:4,limits:["done","done","2026-12-16"]});
  assert.deepEqual(trialTiming(group,windows.slice(0,2)),{remaining:3,available:2,limits:["done","done",null]});
  assert.deepEqual(group,copy);
  lag.gate="unverified";
  assert.equal(trialTiming(group,windows),null);
  lag.gate="retired";
  assert.equal(trialTiming(group,windows),null);
  lag.gate="predates";
  lag.test=null;
  assert.equal(trialTiming(group,windows),null);
  const html=renderVoteProgress(monitor,plan());
  assert.match(html,/Calendar through /);
  assert.match(html,/500 dates needed/);
  assert.doesNotMatch(html,/2026-12-13T18:22:01|registration.json|sourceSeal/);
});
