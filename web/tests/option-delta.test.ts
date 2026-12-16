import assert from "node:assert/strict";
import test from "node:test";
import {extendedResearchSession,extendedResearchSessions} from "../lib/consensus/extended-research-calendar.ts";
import {exposureRank,exposureDay} from "../lib/consensus/option-delta.ts";
import {deltaCohort,matchedExposure,measureDelta} from "../scripts/research-fund-option-delta.ts";
const dates=extendedResearchSessions("2025-12-11","2026-11-02");
const mock=dates.map((date,i)=>({date,callOi:500+(i%45),putOi:500-(i%45),contracts:30,netDelta:70-(i%43)}));

test("two independent ranks require ordered days, positive open interest and exact contract counts",()=>{
  const one=mock.slice(0,21);
  assert.deepEqual(exposureRank(one),[1,-1]);
  assert.deepEqual(exposureRank(one.map(r=>({...r,netDelta:r.netDelta*100}))),[1,-1]);
  assert.deepEqual(exposureRank(one.map(r=>({...one[0],date:r.date}))),[0,0]);
  const tie=structuredClone(one);
  tie.at(-1)!.callOi=tie[19].callOi;
  tie.at(-1)!.putOi=tie[19].putOi;
  assert.deepEqual(exposureRank(tie),[.95,-1]);
  assert.throws(()=>exposureRank(one.slice(1)),/21/);
  assert.throws(()=>exposureRank(one.toReversed()),/ordered/);
  for(const extra of [{callOi:0},{putOi:-1},{contracts:1.5},{netDelta:NaN},{date:"2026-04-31"}])
    assert.throws(()=>exposureDay({...one[0],...extra}),/Missing/);
});

test("native revisions, absent earlier confirmations and duplicate source dates stop pairing",()=>{
  const changed=structuredClone(mock);
  for(const name of ["netDelta","contracts","putOi","callOi"] as const){
    changed[12][name]++;
    assert.throws(()=>matchedExposure(mock,changed),/vintages/);
    changed[12][name]--;
  }
  assert.throws(()=>matchedExposure(mock.slice(1),mock),/vintages/);
  assert.throws(()=>matchedExposure(mock,[mock[0],...mock]),/invalid/);
  const later={...mock[0],date:"2026-11-03"};
  assert.equal(matchedExposure(mock,[...mock,later]).has(later.date),false);
});

test("five-session lag respects closures, rejects holes and cannot shift onto a nearby date",()=>{
  const days=matchedExposure(mock,mock), {rows,excluded}=deltaCohort(days);
  assert.equal(rows.length+excluded.length,dates.length);
  assert.equal(rows[0].day,dates[25]);
  for(const row of rows){
    assert.equal(row.source,dates[dates.indexOf(row.day)-5]);
    assert.equal(row.closeAt,extendedResearchSession(row.day)?.closeAt);
    assert.ok(row.issuedAt<extendedResearchSession(row.day)!.openAt);
  }
  const broken=new Map(days);
  broken.delete(dates[58]);
  const partial=deltaCohort(broken);
  assert.equal(partial.rows.some(r=>r.day===dates[63]),false);
  assert.deepEqual(partial.rows.find(r=>r.day===dates[62]),rows.find(r=>r.day===dates[62]));
  assert.deepEqual(partial.rows.find(r=>r.day===dates[84]),rows.find(r=>r.day===dates[84]));
  broken.set(dates[58],mock[54]);
  assert.throws(()=>deltaCohort(broken),/Mismatched date/);
});

test("all three baseline losses use the same fixed held-out dates and validated session identities",()=>{
  const {rows}=deltaCohort(matchedExposure(mock,mock));
  const prices=rows.map(({day},i)=>({...extendedResearchSession(day)!,open:40,close:40+(i%3-1)}));
  const report=measureDelta("QQQ",rows,prices);
  assert.equal(report.samples,rows.length);
  assert.equal(report.samples,report.train+report.validation+report.test);
  assert.equal(report.coin,.25);
  for(const [i,b] of [report.control,report.trainingBase,report.coin].entries())
    assert.ok(Math.abs(report.uncertainty[i].mean-(b-report.combined))<1e-12);
  assert.throws(()=>measureDelta("QQQ",rows,[...prices,prices[0]]),/Duplicate/);
  assert.throws(()=>measureDelta("QQQ",rows,prices.slice(1)),/Wrong price/);
  prices[0].closeAt=prices[1].closeAt;
  assert.throws(()=>measureDelta("QQQ",rows,prices),/Wrong price/);
});
