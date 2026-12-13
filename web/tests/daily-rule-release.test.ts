import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {asIssuedConsensus,asIssuedSignals,versionedConsensus} from "../lib/consensus/as-issued.ts";
import {dailyRuleBook,nextRuleVersion,readRuleBook,type DailyRuleDecision} from "../lib/consensus/daily-rule-book.ts";
import {unspentReviews,trialDecision} from "../lib/consensus/daily-trial-monitor.ts";
import {dailyRuleStatus} from "../lib/consensus/daily-rule-status.ts";
import {dailyPoint} from "../lib/consensus/daily-rule-features.ts";
import {dailyRules,dailyRuleHashes,dailyTrialPolicy,equities,type DailyRule,type RuleFund} from "../lib/consensus/daily-rule-protocol.ts";
import {followsIssuedEngine,matchingTrialReview,type TrialRow} from "../lib/consensus/daily-rule-review.ts";
import {effectiveStatus,ENGINE_VERSION} from "../lib/consensus/engines/v2.ts";
import {dailyConsensus,dailyPolicy,issuedDailyPoints,projectedSignals} from "../lib/consensus/engines/v3.ts";
import {digest,validateSnapshot} from "../lib/consensus/history.ts";
import {HORIZONS,INSTRUMENTS,type Instrument,type Snapshot} from "../lib/consensus/types.ts";

const load=async()=>JSON.parse(await readFile("public/consensus/2026-12-13T05-19-25-787Z.json","utf8")) as Snapshot;
const target="2026-12-14";
function simulated(rule:DailyRule,scope:Instrument,index=1):DailyRuleDecision {
  return {version:nextRuleVersion(index),previous:index===1?ENGINE_VERSION:nextRuleVersion(index-1),
    action:"approve",rule,scope,decidedAt:"2026-12-0"+index+"T20:00:00.000Z",policySha256:dailyRuleHashes[rule],
    reviewSha256:digest([rule,scope]),authorizationSha256:digest(["synthetic",index])};
}

test("missing evidence before first publication permits only retirement of the pending approval",()=>{
  const approval=simulated("fund-creation","SPY"), book=readRuleBook([approval]);
  const issued={engineVersion:ENGINE_VERSION,issuedAt:"2026-11-30T13:00:00.000Z"};
  const h=approval.reviewSha256;
  assert.equal(followsIssuedEngine(book,issued,"retire","fund-creation","SPY",h),true);
  assert.equal(followsIssuedEngine(book,issued,"approve","fund-creation","SPY",h),false);
  assert.equal(followsIssuedEngine(book,issued,"retire","fund-creation","QQQ",h),false);
  assert.equal(followsIssuedEngine(book,issued,"retire","fund-creation","SPY",digest("wrong")),false);
  assert.equal(followsIssuedEngine(book,issued,"retire","fund-tone","SPY",h),false);
  assert.equal(followsIssuedEngine(book,{...issued,issuedAt:approval.decidedAt},"retire","fund-creation","SPY",h),false);
  const retirement={...simulated("fund-creation","SPY",2),action:"retire"};
  const retired=readRuleBook([approval,retirement]);
  assert.deepEqual(retired.forVersion(retired.current,retirement.decidedAt),[]);
  assert.equal(followsIssuedEngine(retired,issued,"approve","fund-tone","QQQ",digest("other")),false);
  assert.throws(()=>readRuleBook([approval,retirement,simulated("fund-creation","SPY",3)]),/Repeated/);
});

test("a shared failure may retire two distinct grants before one issue, without another approval",()=>{
  const a=simulated("fund-tone","SPY"), b=simulated("fund-tone","QQQ",2);
  const issued={engineVersion:b.version,issuedAt:"2026-12-02T21:00:00.000Z"};
  const endA={...simulated("fund-tone","SPY",3),action:"retire" as const};
  const endB={...simulated("fund-tone","QQQ",4),action:"retire" as const};
  const one=readRuleBook([a,b,endA]);
  assert.equal(followsIssuedEngine(one,issued,"retire",b.rule,b.scope,b.reviewSha256),true);
  assert.equal(followsIssuedEngine(one,issued,"retire",a.rule,a.scope,a.reviewSha256),false);
  assert.equal(followsIssuedEngine(one,issued,"retire",b.rule,b.scope,a.reviewSha256),false);
  assert.equal(followsIssuedEngine(one,issued,"approve","market-tone","MARKET",digest("other")),false);
  assert.equal(followsIssuedEngine(one,{...issued,engineVersion:a.version},"retire",b.rule,b.scope,b.reviewSha256),false);
  assert.equal(followsIssuedEngine(one,{...issued,issuedAt:endA.decidedAt},"retire",b.rule,b.scope,b.reviewSha256),false);
  const both=readRuleBook([a,b,endA,endB]);
  assert.deepEqual(both.forVersion(endB.version,endB.decidedAt),[]);
  assert.equal(followsIssuedEngine(both,issued,"approve","market-tone","MARKET",digest("other")),false);
  const released={engineVersion:both.current,issuedAt:"2026-12-04T22:00:00.000Z"};
  assert.equal(followsIssuedEngine(both,released,"approve","market-tone","MARKET",digest("other")),true);
  assert.throws(()=>both.forVersion(a.version,a.decidedAt,b.decidedAt),/superseded/);
  assert.throws(()=>both.forVersion(a.version,b.decidedAt),/superseded/);
  assert.throws(()=>both.forVersion(a.version,a.decidedAt,"bad"),/superseded/);
});

test("archived scores, engine and controls stay unchanged across every old view",async()=>{
  const snapshot=await load();
  validateSnapshot(snapshot,"archive");
  assert.equal(snapshot.engineVersion,ENGINE_VERSION);
  assert.equal(dailyRuleBook.includes(ENGINE_VERSION),false);
  for (const fund of INSTRUMENTS)for(const period of HORIZONS){
    assert.equal(asIssuedSignals(snapshot,fund,period),snapshot.signals);
    assert.deepEqual(versionedConsensus(snapshot,fund,period),asIssuedConsensus(snapshot,fund,period));
  }
  assert.throws(()=>validateSnapshot({...snapshot,engineVersion:"consensus-rules-3.8000.0"},"archive"),/Unknown/);
});

test("a simulated single-scope grant projects one signed vote, with no global raw mutation or horizon spill",async()=>{
  const snapshot=await load(),seal=digest(snapshot);
  const approval=simulated("fund-session","QQQ");
  const book=readRuleBook([approval]);
  const next={...snapshot,engineVersion:book.current};
  assert.equal(book.current,approval.version);
  assert.equal(dailyPolicy(next,book).engineVersion,book.current);
  const original=asIssuedConsensus(snapshot,"QQQ","daily");
  const output=dailyConsensus(next,"QQQ","daily",book);
  assert.equal(original.directionalCoverage,3/15);
  assert.equal(output.directionalCoverage,4/15);
  const anchor=snapshot.signals.find(s=>s.id==="mh-session-regular-QQQ")!;
  const vote=output.families.find(f=>f.id==="technicals")!;
  assert.equal(vote.score,anchor.metrics[0].value);
  assert.equal(anchor.scores.daily,null);
  for(const fund of INSTRUMENTS)for(const period of HORIZONS) {
    if(fund==="QQQ"&&period==="daily")continue;
    assert.equal(projectedSignals(next,fund,period,book),snapshot.signals);
    assert.deepEqual(dailyConsensus(next,fund,period,book),asIssuedConsensus(snapshot,fund,period));
  }
  const fake=structuredClone(next);
  fake.signals.find(s=>s.id===anchor.id)!.scores.daily=1;
  assert.throws(()=>dailyConsensus(fake,"QQQ","daily",book),/Unauthorized/);
  const altered=structuredClone(next);
  altered.signals.find(s=>s.id==="fred-DGS10")!.scores.daily=-.543;
  assert.throws(()=>dailyConsensus(altered,"QQQ","daily",book),/original/);
  assert.equal(digest(snapshot),seal);
});

test("the actual DIA first traded minute counts only on the declared observed interval with valid provenance",async()=>{
  const snapshot=await load();
  const anchor=snapshot.signals.find(s=>s.id==="mh-session-premarket-DIA")!;
  assert.equal(anchor.metrics[1].value,247);
  assert.equal(anchor.metrics[2].value,569);
  const market=dailyPoint(snapshot,"market-premarket","MARKET",target);
  assert.equal(market?.inputs.length,5);
  assert.equal(market?.candidate,1);
  assert.equal(dailyPoint(snapshot,"fund-premarket","DIA",target)?.candidate,1);
  for(const change of ["late","hash","bounds","wrong-count","wrong-name","scope","expired","duplicate","future"]){
    const s=structuredClone(snapshot),r=s.signals.find(x=>x.id===anchor.id)!;
    if(change==="late")r.source.retrievedAt="2026-12-14T14:00:00.000Z";
    if(change==="hash")r.source.sha256="0".repeat(64);
    if(change==="bounds")r.metrics[1].value=239;
    if(change==="wrong-count")r.metrics[3].value=330;
    if(change==="wrong-name")r.metrics[2].label="First recorded minute";
    if(change==="scope")r.instruments=["MARKET"];
    if(change==="expired")r.staleAfterDays=1;
    if(change==="duplicate")s.signals.push(r);
    if(change==="future")s.issuedAt="2026-12-14T14:30:00.000Z";
    assert.equal(dailyPoint(s,"fund-premarket","DIA",target),null,change);
    assert.equal(dailyPoint(s,"market-premarket","MARKET",target),null,change);
  }
});

test("each public input diagnostic follows the frozen scope and exposes no private claims",async()=>{
  const snapshot=await load(),before=digest(snapshot);
  const status=dailyRuleStatus(snapshot);
  assert.ok(status.every(r=>r.target===target && r.state!=="voting"));
  assert.equal(status.filter(r=>r.scope==="MARKET").length,11);
  assert.equal(status.find(r=>r.scope==="DIA" && r.family==="premarket")?.state,"dated");
  assert.equal(status.find(r=>r.scope==="TLT" && r.family==="premarket")?.state,"dated");
  assert.equal(status.find(r=>r.scope==="IWM" && r.family==="earnings")?.state,"missing");
  assert.equal(status.find(r=>r.scope==="MARKET" && r.family==="capital")?.state,"dated");
  assert.equal(status.find(r=>r.scope==="MARKET" && r.family==="capital")?.sourceDate,"2026-12-10");
  const stale=structuredClone(snapshot);
  stale.signals.find(s=>s.id==="etfiq-flow-DIA")!.source.observedAt="2026-12-09";
  const gap=dailyRuleStatus(stale).find(r=>r.scope==="MARKET" && r.family==="capital")!;
  assert.equal(gap.state,"calendar");
  assert.match(gap.reason,/2026-12-10/);
  for(const row of status)assert.deepEqual(Object.keys(row).sort(),[
    "comparisons","family","method","provider","reason","rule","scope","sourceDate","state","target",
  ]);
  assert.doesNotMatch(JSON.stringify(status),/private-labels|registeredAt|sha256|authorCount|"candidate"|nativeProof|methodSha256/i);
  assert.equal(digest(snapshot),before);
});

test("a TLT growth comparison preserves the five-company panel, dates, scope and separate directional test",async()=>{
  const {withDailyBreadth,validateDailyBreadth}=await import("../lib/consensus/daily-rule-breadth.ts");
  const {targetBreadth}=await import("../lib/consensus/issuer-analyst.ts");
  const base=await load();
  const subject=targetBreadth([3,1,0],"2026-12-11T19:00:00.000Z",{sha256:digest("example"),retrievedAt:base.cutoff});
  const loaded={...base,signals:[...base.signals,subject]};
  const issue=withDailyBreadth(loaded);
  validateDailyBreadth(issue);
  const point=dailyPoint(issue,"bond-growth-revisions","TLT",target)!;
  assert.equal(point?.candidate,-1);
  assert.equal(dailyPoint(issue,"market-targets","MARKET",target)?.candidate,1);
  assert.equal(dailyPoint(issue,"bond-growth-revisions","MARKET",target),null);
  assert.equal(dailyPoint(issue,"market-targets","TLT",target),null);
  assert.deepEqual(subject.instruments,["MARKET","SPY","QQQ"]);
  const row=issue.signals.find(s=>s.id===point.anchor)!;
  assert.equal(row.series[0].value,-2);
  assert.equal(row.scores.daily,null);
  assert.notEqual(row.source.sha256,subject.source.sha256);
  assert.equal(effectiveStatus(row,target+"T14:29:59.999Z"),"available");
  assert.equal(effectiveStatus(row,target+"T14:30:00.000Z"),"stale");
  const authorization=readRuleBook([simulated("bond-growth-revisions","TLT")]);
  const revised={...issue,engineVersion:authorization.current};
  assert.equal(issuedDailyPoints(revised,"TLT",authorization)[0].candidate,-1);
  assert.deepEqual(issuedDailyPoints(revised,"SPY",authorization),[]);
  assert.throws(()=>issuedDailyPoints({...revised,signals:loaded.signals},"TLT",authorization),/missing its scoped/);
  row.series[0].value=2;
  assert.throws(()=>validateDailyBreadth(issue),/differs/);
  subject.metrics[0].value=1;
  assert.equal(dailyPoint(loaded,"bond-growth-revisions","TLT",target),null);
});

test("the market arm requires every equity, a first post-authorization observation and chronological retirement",async()=>{
  const snapshot=await load();
  const approval=simulated("market-premarket","MARKET");
  const retire={...simulated("market-premarket","MARKET",2),decidedAt:"2026-12-14T14:30:00.000Z",action:"retire" as const};
  const early=readRuleBook([approval]);
  const next={...snapshot,engineVersion:early.current};
  assert.equal(issuedDailyPoints(next,"MARKET",early).length,1);
  assert.equal(issuedDailyPoints(next,"SPY",early).length,0);
  const missing={...next,signals:next.signals.filter(s=>s.id!=="mh-session-premarket-IWM")};
  assert.equal(issuedDailyPoints(missing,"MARKET",early).length,0);
  const late=readRuleBook([{...approval,decidedAt:"2026-12-12T00:01:00.000Z"}]);
  assert.equal(issuedDailyPoints(next,"MARKET",late).length,0);
  const expired=readRuleBook([approval,retire]);
  assert.throws(()=>issuedDailyPoints({...next,engineVersion:expired.current},"MARKET",expired),/premature/);
  assert.throws(()=>issuedDailyPoints({...next,issuedAt:retire.decidedAt},"MARKET",expired),/superseded/);
  assert.deepEqual(issuedDailyPoints({...next,engineVersion:expired.current,cutoff:retire.decidedAt,issuedAt:retire.decidedAt},"MARKET",expired),[]);
  assert.equal(issuedDailyPoints(next,"MARKET",expired).length,1);
  assert.throws(()=>expired.forVersion(approval.version,"2026-11-30T00:00:00.000Z"),/premature/);
  assert.throws(()=>expired.forVersion(ENGINE_VERSION,snapshot.cutoff),/Unapproved/);
  for(const forged of [
    [approval,retire,simulated("market-premarket","MARKET",3)],[approval,simulated("market-premarket","MARKET",2)],
    [approval,{...retire,reviewSha256:digest("swap")}],[approval,{...retire,decidedAt:approval.decidedAt}],
    [{...approval,version:nextRuleVersion(2)}],[{...approval,policySha256:"a".repeat(64)}],
    [{...approval,authorizationSha256:"0".repeat(64)}],[{...approval,scope:"SPY"}],[{...approval,extra:false}],
    [simulated("fund-statements","TLT")],[simulated("fund-managers","TLT")],
  ])assert.throws(()=>readRuleBook(forged));
});

function trial(rule: DailyRule,scope:Instrument,instrument:RuleFund,registration=digest(rule)):TrialRow {
  const family=dailyRules[rule].family;
  const seal=(phase:string)=>digest([rule,scope,instrument,phase]);
  const value={version:"secondary-human-review-v1",automaticPromotion:false,family,instrument,horizon:"daily" as const,
    method:dailyTrialPolicy(rule).method,policySha256:dailyRuleHashes[rule],registrationSha256:registration,
    trainingSha256:seal("training"),validationSha256:seal("validation"),modelSha256:seal("model"),
    testSha256:seal("test"),resultSha256:seal("result")};
  return {family,scope,instrument,rule,horizon:"daily",stage:"ready_for_review",enrolled:500,confirmed:500,
    train:300,validation:100,test:100,remaining:{train:0,validation:0,test:0},
    registeredAt:"2026-12-14T11:00:00.000Z",blockers:[],reviewCandidate:{...value,sha256:digest(value)}};
}

test("the market review requires separate four-fund gates for the same method and registration",()=>{
  const rule="market-session",scope="MARKET";
  const group=equities.map(f=>trial(rule,scope,f));
  const review=(rows:TrialRow[])=>matchingTrialReview(rows,rule,scope).sha256;
  assert.match(review(group)!,/^[a-f0-9]{64}$/);
  assert.equal(review(group),review([...group].reverse()));
  assert.equal(review(group.slice(1)),null);
  assert.equal(review([...group,group[0]]),null);
  for(const bad of [
    group[1], trial(rule,scope,"SPY",digest("other")), trial("fund-session","SPY","SPY"),
    {...group[0],test:99},{...group[0],stage:"failed_gates"},{...group[0],blockers:["unverified"]},
    {...group[0],reviewCandidate:null},
    {...group[0],reviewCandidate:{...group[0].reviewCandidate!,testSha256:digest("different")}},
  ])assert.equal(review([bad,...group.slice(1)] as TrialRow[]),null);
  assert.throws(()=>matchingTrialReview(group,rule,"TLT"),/scope/);
  assert.match(matchingTrialReview([trial("bond-managers","TLT","TLT")],"bond-managers","TLT").sha256!,/^[a-f0-9]{64}$/);
});

test("a sealed success can only appear for new review before a decision",()=>{
  const rule="fund-session",scope="QQQ",group=[trial(rule,scope,scope)];
  const result=matchingTrialReview(group,rule,scope);
  assert.ok(result.sha256);
  const grant={...simulated(rule,scope),reviewSha256:result.sha256};
  const retire={...simulated(rule,scope,2),action:"retire" as const,reviewSha256:result.sha256};
  assert.deepEqual(unspentReviews(group,readRuleBook([])),[result]);
  for(const actions of [[grant],[grant,retire]]){
    const book=readRuleBook(actions);
    assert.deepEqual(unspentReviews(group,book),[]);
    assert.equal(trialDecision(rule,scope,book)?.action,actions.at(-1)?.action);
    assert.deepEqual(matchingTrialReview(group,rule,scope),result);
    const other=unspentReviews([trial(rule,"SPY","SPY")],book);
    assert.equal(other[0].scope,"SPY");
  }
});
