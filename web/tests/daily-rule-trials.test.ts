import assert from "node:assert/strict";
import {mkdtemp, readFile, readdir, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {durableDirectory,durableJSON} from "../lib/publication-storage.ts";
import {freezeConsensus} from "../lib/consensus/as-issued.ts";
import {positioning} from "../lib/consensus/collector.ts";
import {completeTrialLinks,monitoredTrials} from "../lib/consensus/daily-trial-monitor.ts";
import {dailyRuleBoard} from "../lib/consensus/daily-rule-board.ts";
import {openingDelivery} from "../lib/consensus/opening-delivery.ts";
import {inspectPendingRules} from "../lib/consensus/pending-rule-check.ts";
import {privateCollectionStatus} from "../lib/consensus/private-collection-status.ts";
import {recentOpenings} from "../lib/consensus/opening-history.ts";
import {renderOpeningHistory,renderOpeningDelivery,renderPendingRules,renderRuleProgress} from "../lib/consensus/private-study-board.ts";
import {dailyRuleWindow, dailyPoint, dailyReleaseAfter, nextRuleTarget} from "../lib/consensus/daily-rule-features.ts";
import {dailyRuleIds, dailyRules, dailyRuleHashes, ruleFunds, ruleInstrument, dailyTrialPolicy} from "../lib/consensus/daily-rule-protocol.ts";
import {recordRuleDecision, registerDailyTrials, trialReviews} from "../lib/consensus/daily-rule-review.ts";
import {twEquityId,twBondId} from "../lib/consensus/tw-institution-point.ts";
import {dailyEventId,dailyRuleTrials, verifyDailyPoint, withDailyRuleBatch} from "../lib/consensus/daily-rule-trials.ts";
import {applyScoringPolicy, ENGINE_VERSION} from "../lib/consensus/engines/v2.ts";
import {exchangeCalendarVersion, exchangeSession} from "../lib/consensus/exchange-calendar.ts";
import {digest, validateSnapshot} from "../lib/consensus/history.ts";
import {MARKET_HISTORY_SOURCE} from "../lib/consensus/market-history-settlement.ts";
import {COMPLETED_EVALUATIONS,EVALUATION_RELEASE_STATE,PUBLIC_OUTCOME_INDEX} from "../lib/consensus/outcome-ledger.ts";
import {recordPreopenReceipt} from "../lib/consensus/preopen-receipt.ts";
import {OUTCOME_PRICE_BASIS} from "../lib/consensus/price-basis.ts";
import type {NewCoreSettlement} from "../lib/consensus/secondary-study.ts";
import {studyIntake} from "../lib/consensus/study-intake-receipt.ts";
import {dailyTrialReadiness} from "../lib/consensus/study-readiness.ts";
import type {Snapshot} from "../lib/consensus/types.ts";

const registered="2026-12-13T14:15:00.000Z", session="2026-12-21";
const issuedAt=session+"T13:02:00.000Z", edition=issuedAt.replace(/[:.]/g,"-");
const transaction="aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const base="public/consensus/2026-12-13T05-19-25-787Z.json";
const active=dailyRuleTrials.find(t=>t.rule==="bond-managers")!;

test("one predeclared hypothesis per scope and family, with no duplicate tests or social activation",()=>{
  const slots=new Set<string>();
  for(const rule of dailyRuleIds){
    const policy=dailyTrialPolicy(rule);
    assert.equal(digest(policy),dailyRuleHashes[rule]);
    assert.equal(policy.alpha,.01/405);
    assert.notEqual(dailyRules[rule].family,"social");
    for(const fund of ruleFunds(rule)){
      const slot=[policy.family,ruleInstrument(rule,fund),fund].join("/");
      assert.ok(!slots.has(slot),slot);
      slots.add(slot);
    }
  }
  assert.ok(slots.size<=15*9);
  assert.equal(nextRuleTarget("2026-12-18T21:01:00.000Z"),session);
  assert.equal(nextRuleTarget("2026-12-21T14:30:00.000Z"),"2026-12-22");
  assert.equal(dailyRuleWindow("2026-11-27"),null);
  assert.equal(dailyRuleWindow("2026-11-30"),null);
  assert.equal(dailyRuleWindow("2026-12-20"),null);
});

test("the registered method commits to implementation bytes as well as the rule text",async()=>{
  const {methodDigest,assertMethod}=await import("../lib/consensus/daily-rule-method.ts");
  const expected=dailyTrialPolicy("fund-session").implementationSha256;
  assert.equal(await methodDigest(),expected);
  await assertMethod(expected);
  const other=await methodDigest(async name=>{
    const bytes=await readFile(new URL("../lib/consensus/"+name+".ts",import.meta.url));
    return name==="secondary-study-model"?Buffer.concat([bytes,Buffer.from(" ")]):bytes;
  });
  const same=await methodDigest(async name=>{
    const bytes=await readFile(new URL("../lib/consensus/"+name+".ts",import.meta.url));
    return name==="treasury-bank-calendar"?Buffer.concat([bytes,Buffer.from(" ")]):bytes;
  });
  assert.equal(expected,same,"a future calendar extension cannot invalidate already sealed trials");
  assert.notEqual(expected,other);
  await assert.rejects(assertMethod(other),/preregistered digest/);
});

test("Taiwan Tuesday and the following Monday’s CFTC release never cancel each other out",()=>{
  for(const [rule,scope,code] of [["fund-managers","SPY","13874A"],["bond-managers","TLT","020601"],["market-managers","MARKET","13874A"]] as const){
    const tw={rule,scope,target:"2026-12-15",sourceDate:"2026-12-15",anchor:scope==="TLT"?twBondId:twEquityId};
    const us={...tw,target:"2026-12-21",anchor:"cftc-"+code+"-asset"};
    assert.notEqual(dailyEventId(tw),dailyEventId(us));
    assert.equal(dailyEventId(tw),dailyEventId({...tw}));
    assert.equal(dailyEventId(us),dailyEventId({...us}));
    assert.throws(()=>dailyEventId({...us,anchor:tw.anchor}),/Unexpected positioning/);
    assert.throws(()=>dailyEventId({...tw,anchor:us.anchor}),/Unexpected positioning/);
  }
});

test("the institutional calendar chooses the source before observing trades",async()=>{
  const {isWeeklyOpening}=await import("../lib/consensus/daily-rule-window.ts");
  assert.equal(isWeeklyOpening("2026-12-11","2026-12-14"),true);
  assert.equal(isWeeklyOpening("2027-01-15","2027-01-19"),true,"Monday holiday");
  assert.equal(isWeeklyOpening("2027-01-19","2027-01-20"),false);
  assert.equal(isWeeklyOpening("2027-12-31","2028-01-03"),true);
  assert.equal(isWeeklyOpening("2026-12-23","2026-12-24"),false);
});

test("ETFIQ uses exactly the second preceding full session with four matched original dates",async()=>{
  const {creationWindow}=await import("../lib/consensus/daily-rule-window.ts");
  const {flowEligibleForSession}=await import("../lib/consensus/etf-flow-study.ts");
  const {withDailyBreadth}=await import("../lib/consensus/daily-rule-breadth.ts");
  const raw=JSON.parse(await readFile(base,"utf8")) as Snapshot;
  const trade="2026-12-14";
  const check=(data:Snapshot)=>dailyPoint(data,"market-creation","MARKET",trade);
  const p=check(raw);
  assert.ok(p);
  assert.equal(p.sourceDate,"2026-12-10");
  assert.equal(p.inputs.length,4);
  assert.equal(p.candidate,Math.sign(p.inputs.reduce((n,id)=>n+Math.sign(raw.signals.find(s=>s.id===id)!.metrics[0].value),0)));
  assert.equal(withDailyBreadth(raw).signals.find(s=>s.id===p.anchor)?.source.observedAt,p.sourceDate);
  assert.equal(dailyReleaseAfter(raw,p,"2026-12-10T00:00:00.000Z"),false);
  for(const fund of ["SPY","QQQ","IWM","DIA","TLT"] as const) {
    const s=raw.signals.find(r=>r.id==="etfiq-flow-"+fund)!;
    assert.equal(flowEligibleForSession(s,trade),false,"the original one-session protocol remains separate");
    assert.equal(dailyPoint(raw,"fund-creation",fund,trade)?.sourceDate,"2026-12-10");
  }
  const mixed=structuredClone(raw), one=mixed.signals.find(s=>s.id==="etfiq-flow-DIA")!;
  for(const date of ["2026-12-09","2026-12-11"]) {
    one.source.observedAt=date;
    one.series[0].date=date;
    one.metrics.forEach(m=>m.date=date);
    one.etfFlowPeers!.navDate=date==="2026-12-09"?"2026-12-08":"2026-12-10";
    assert.equal(check(mixed),null);
    assert.equal(dailyPoint(mixed,"fund-creation","DIA",trade),null);
  }
  const early=structuredClone(raw);
  early.signals.find(s=>s.id==="etfiq-flow-SPY")!.etfFlowPeers!.observedThrough="2026-12-11T20:59:59.999Z";
  assert.equal(check(early),null);
  assert.equal(creationWindow("2026-11-30"),null,"exclude the November 27 early close");
  assert.equal(creationWindow("2026-12-11")?.nav.session,"2026-12-09");
});

test("registration survives restarts and a missing test never produces an operator decision",async t=>{
  const root=await mkdtemp(join(tmpdir(),"rule-registration-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.timers.enable({apis:["Date"],now:Date.parse(registered)});
  const lib=join(root,"lib/consensus");
  await durableJSON(join(lib,"daily-rule-releases.json"),[]);
  await durableJSON(join(lib,"models.json"),{models:[]});
  await durableJSON(join(lib,"current.json"),{engineVersion:ENGINE_VERSION,issuedAt:"2026-12-12T16:15:00.000Z"});
  await registerDailyTrials(root);
  t.mock.timers.setTime(Date.parse(registered)+5000);
  await registerDailyTrials(root);
  const rows=await dailyTrialReadiness(root);
  assert.equal(rows.length,dailyRuleIds.reduce((n,r)=>n+ruleFunds(r).length,0));
  assert.ok(rows.every(r=>r.registeredAt===registered && r.train===0 && r.test===0 && r.reviewCandidate===null));
  assert.ok(trialReviews(rows).every(r=>r.sha256===null));
  const decide=(flag:string)=>recordRuleDecision(root,"approve","bond-managers","TLT",digest("missing"),flag);
  await assert.rejects(decide(""),/explicit decision/);
  await assert.rejects(decide("--confirm-method-and-rights"),/fully qualified/);
  assert.deepEqual(JSON.parse(await readFile(join(lib,"daily-rule-releases.json"),"utf8")),[]);
  await rm(join(root,active.study.registrationPath));
  await durableJSON(join(root,active.study.registrationPath.replace("registration.json","events.json")),{});
  await assert.rejects(registerDailyTrials(root),/registration is missing/);
});

async function issued(root:string){
  // Entirely synthetic market, source and calendar. Reuse the published
  // Treasury row's format only, with a synthetic observation and delivery.
  const cutoff=session+"T13:00:00.000Z";
  const cftc=["2026-12-08","2026-12-15"].map((day,i)=>{
    const stamp=(i?"2026-12-18":"2026-12-11")+"T20:30:00.000Z";
    return {
      id:day.replaceAll("-","").slice(2)+"020601F",report_date_as_yyyy_mm_dd:day+"T00:00:00.000",
      cftc_contract_market_code:"020601",market_and_exchange_names:"Synthetic futures market",
      contract_units:"contracts",futonly_or_combined:"FutOnly",open_interest_all:"100",
      asset_mgr_positions_long:i?"50":"20",asset_mgr_positions_short:"10",":created_at":stamp,":updated_at":stamp,
    };
  });
  const signals=await positioning(async()=>new Response(JSON.stringify(cftc)),root);
  const row=signals.find(s=>s.id==="cftc-020601-asset")!;
  const template=JSON.parse(await readFile(base,"utf8")) as Snapshot;
  const rate=template.signals.find(s=>s.id==="fred-DGS10")!;
  rate.series=[{date:"2026-12-17",value:4.5},{date:"2026-12-18",value:4.25}];
  rate.metrics=rate.metrics.map((m,i)=>({...m,date:"2026-12-18",value:i?-.25:4.25}));
  rate.source={...rate.source,retrievedAt:cutoff,observedAt:"2026-12-18",sha256:digest(rate.series)};
  const result=freezeConsensus(applyScoringPolicy({
    schemaVersion:1,id:edition,issuedAt,cutoff,origin:"prospective",engineVersion:ENGINE_VERSION,
    signals:[rate,row],catalysts:[],sourcesAttempted:2,collectionErrors:[],
  }));
  validateSnapshot(result,"archive");
  return result;
}

test("a pending issue can gain or lose a verified comparison but can never be a public witness",async t=>{
  const root=await mkdtemp(join(tmpdir(),"rule-draft-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.timers.enable({apis:["Date"],now:Date.parse(registered)});
  await active.study.register(root);
  t.mock.timers.setTime(Date.parse(session+"T13:00:00.000Z"));
  const initial=await issued(root);
  const at=session+"T13:07:00.000Z";
  t.mock.timers.setTime(Date.parse(at));
  const archive=async(snapshot:Snapshot)=>{
    await durableJSON(join(root,"public/consensus",edition+".json"),snapshot);
    await durableJSON(join(root,"public/consensus/index.json"),[
      {id:edition,issuedAt,engineVersion:ENGINE_VERSION,sha256:digest(snapshot)}]);
    await durableJSON(join(root,"lib/consensus/current.json"),snapshot);
    return dailyRuleBoard(root,edition,at);
  };
  const later=session+"T13:06:00.000Z";
  const drop=freezeConsensus({...initial,signals:initial.signals.slice(0,1),sourcesAttempted:1});
  const board=await archive(drop);
  const draft={...initial,cutoff:session+"T13:05:00.000Z",issuedAt:later,id:later.replace(/[:.]/g,"-")};
  const pin={draft:".consensus/last-collection.json",baseEdition:edition,sha256:digest(draft),signals:2,available:2};
  await durableJSON(join(root,pin.draft),draft);
  const status=await privateCollectionStatus(root,edition,at,pin,board);
  assert.ok(status?.status==="pending" && status.rules?.status==="checked");
  assert.deepEqual([status.rules.verified,status.rules.postRegistration,status.rules.gained,status.rules.lost],[1,1,1,0]);
  const {breakdown}=status.rules;
  assert.equal(breakdown.covered,1);
  assert.equal(breakdown.excluded+breakdown.covered,status.rules.comparisons);
  assert.equal(breakdown.lines.reduce((n,g)=>n+g.count,0),breakdown.excluded);
  const html=renderPendingRules(status.rules);
  assert.match(html,/id="draft-sources"/);
  assert.match(html,/Proposed readings for 2026-12-21/);
  assert.match(html,/One market reading supplies four comparisons/);
  assert.equal(html.match(/<meter /g)?.length,6);
  assert.doesNotMatch(html,/Synthetic futures market|cftc-020601|candidate|private-labels|\\.json/);
  const missing=await inspectPendingRules(join(root,"no-originals"),draft,board);
  assert.ok(missing.status==="checked");
  assert.deepEqual([missing.originalFailed,missing.verified,missing.gained],[1,0,0]);
  assert.equal(missing.breakdown.lines.filter(l=>l.reason==="unverified").reduce((n,l)=>n+l.count,0),1);
  const complete=await archive(initial);
  const fewer=await inspectPendingRules(root,drop,complete);
  assert.ok(fewer.status==="checked");
  assert.deepEqual([fewer.verified,fewer.lost],[0,1]);
  assert.equal((await inspectPendingRules(root,draft,{...board,asOf:session+"T14:30:00.000Z"})).status,"expired");
  const bell=session+"T14:30:00.000Z";
  assert.equal((await inspectPendingRules(root,{...draft,issuedAt:bell},{...board,asOf:bell})).status,"expired");
  const next=await inspectPendingRules(root,draft,{...board,target:"2026-12-18",
    groups:board.groups.map(g=>({...g,target:"2026-12-18"}))});
  assert.ok(next.status==="checked");
  assert.equal(next.gained,null);
  assert.equal(next.lost,null);
  assert.deepEqual(await privateCollectionStatus(root,edition,at,pin,{...board,asOf:later}),{status:"unverified"});
  const trialStatus=await active.study.status(root,false);
  assert.equal(trialStatus.cohorts[0].stage,"collecting_train");
  assert.ok("enrolled" in trialStatus.cohorts[0] && trialStatus.cohorts[0].enrolled===0);
});

test("original CFTC publication through a witnessed opening and first TLT native settlement, once only",async t=>{
  const root=await mkdtemp(join(tmpdir(),"rule-lifecycle-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.timers.enable({apis:["Date"],now:Date.parse(registered)});
  const advance=(time:string)=>t.mock.timers.setTime(Date.parse(time));
  const {study,rule}=active;
  for (const trial of dailyRuleTrials)await trial.study.register(root);
  advance(session+"T13:00:00.000Z");
  const snapshot=await issued(root);
  advance(session+"T13:06:00.000Z");
  const p=dailyPoint(snapshot,rule,"TLT",session)!;
  assert.equal(p?.candidate,1);
  for(const failure of [{collectionNote:"retained"},{failureKind:"transport" as const}]){
    const retained={...snapshot,signals:snapshot.signals.map(s=>s.id===p.anchor?{...s,...failure}:s)};
    assert.equal(dailyPoint(retained,rule,"TLT",session),null);
  }
  assert.equal(dailyPoint(snapshot,rule,"SPY",session),null);
  assert.equal(dailyPoint(snapshot,rule,"MARKET",session),null);
  assert.equal(dailyPoint(snapshot,rule,"TLT","2026-12-22"),null);
  assert.equal(dailyReleaseAfter(snapshot,p,registered),true);
  assert.equal(dailyReleaseAfter(snapshot,p,"2026-12-18T20:30:00.000Z"),false);
  await verifyDailyPoint(root,snapshot,p);
  await assert.rejects(verifyDailyPoint(root,snapshot,{...p,candidate:-1}),/Different/);
  const file=join(root,"public/consensus",edition+".json");
  await durableJSON(file,snapshot);
  await assert.rejects(study.enroll(root,session,edition),/pre-open/i);
  const index=Buffer.from(JSON.stringify([{id:edition,issuedAt,engineVersion:ENGINE_VERSION,sha256:digest(snapshot)}]));
  await durableJSON(join(root,"public/consensus/index.json"),JSON.parse(index.toString()));
  await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),[]);
  const board=()=>dailyRuleBoard(root,edition,new Date().toISOString());
  const check=async()=>{
    const report=await board();
    const group=report.groups.find(g=>g.rule===rule)!;
    assert.equal(group.checks[0].native,true);
    assert.equal(group.provider,"CFTC");
    return group.checks[0].gate;
  };
  assert.equal(await check(),"needs_witness");
  const delivery=async()=>{
    const report=await board();
    assert.ok(report.delivery);
    const row=report.delivery.rows.find(r=>r.family==="institutions" && r.instrument==="TLT");
    return {proof:report.delivery.proof,step:row?.step,review:report.delivery.needsAttention};
  };
  assert.deepEqual(await delivery(),{proof:"missing",step:"confirm",review:true});
  await recordPreopenReceipt(root,session,edition,await readFile(file),index,session+"T13:05:00.000Z");
  assert.deepEqual(await delivery(),{proof:"confirmed",step:"inspect",review:true});
  const enroll=()=>withDailyRuleBatch(()=>study.enroll(root,session,edition));
  assert.equal((await enroll()).enrolled,1);
  advance(session+"T13:07:00.000Z");
  assert.equal((await enroll()).enrolled,1);
  const dir=join(root,".consensus/private-daily-rule-trials/v1",rule,"TLT");
  assert.deepEqual(await readdir(join(dir,"events")),[edition+".json"]);
  assert.equal(await check(),"witnessed");
  assert.deepEqual(await delivery(),{proof:"confirmed",step:"close",review:false});
  const groups=(await board()).groups;
  const inspect=(s:string)=>openingDelivery(root,snapshot,session,s,groups);
  const opened=session+"T14:30:00.000Z";
  await assert.rejects(inspect(opened),/Invalid opening/);
  await assert.rejects(openingDelivery(root,snapshot,"2026-12-22",session+"T13:07:00.000Z",groups),/Invalid opening/);
  const rendered=renderRuleProgress(await board())+renderOpeningDelivery(await board());
  assert.match(rendered,/Morning confirmed/);
  assert.match(rendered,/Wait for the regular close/);
  assert.ok(rendered.includes("Daily voting rules") && rendered.includes("Original matched"));
  assert.doesNotMatch(rendered,/020601F|private-labels|labelCommitment|capturedAt|registrationSha256|eventSha/);
  await durableJSON(join(root,".consensus/evaluation-transaction.json"),{schemaVersion:1,id:transaction,synthetic:true});
  let reads=0;
  const c=exchangeSession(session)!;
  const row:NewCoreSettlement={instrument:"TLT",horizon:"daily",snapshotId:edition,issuedAt,
    entryAt:c.openAt,exitAt:c.closeAt,calendarVersion:exchangeCalendarVersion(session,session),
    source:MARKET_HISTORY_SOURCE,adjustment:OUTCOME_PRICE_BASIS,direction:()=>{reads++;return 1;}};
  const intake=studyIntake({phase:"settlement",transaction});
  const settle=(price=row,archives=[{id:edition,issuedAt}])=>withDailyRuleBatch(
    ()=>study.stage(root,transaction,[price],archives,[],intake.observe(rule)));
  await settle();
  assert.equal(reads,0,"no labels before close");
  advance(session+"T21:10:00.000Z");
  assert.deepEqual(await delivery(),{proof:"confirmed",step:"price",review:false});
  assert.equal((await inspect(opened))?.rows[0].step,"close");
  const justClosed=session+"T21:00:00.000Z";
  assert.equal((await inspect(justClosed))?.rows[0].step,"price");
  const missingWitness=groups.map(g=>({...g,checks:g.checks.map(c=>({...c,
    gate:c.gate==="witnessed"?"needs_witness":c.gate}))}));
  assert.equal((await openingDelivery(root,snapshot,session,opened,missingWitness))?.rows[0].step,"missed");
  assert.equal((await enroll()).enrolled,0);
  const conflict={reservedAt:session+"T21:05:00.000Z",instrument:"TLT",consumedThrough:"2026-12-17T21:00:00.000Z",
    testWindows:[{issuedAt,labelKnownAt:c.closeAt}]};
  const separate={...conflict,testWindows:[{issuedAt:"2026-12-16T13:05:00.000Z",labelKnownAt:"2026-12-16T21:00:00.000Z"}]};
  const guarded=(reservation:typeof conflict)=>study.stage(root,transaction,[row],[{id:edition,issuedAt}],[reservation],intake.observe(rule));
  await guarded(conflict);
  await guarded({...separate,consumedThrough:issuedAt});
  assert.equal(reads,0,"even a reservation made at first settlement must prevent the sign callback");
  await settle({...row,source:"unreviewed"});
  await settle(row,[{id:"another",issuedAt:session+"T13:45:00.000Z"}]);
  await durableJSON(file,{...snapshot,sourcesAttempted:4});
  await settle();
  assert.equal(reads,0,"unlicensed, superseded and unverified issues consume no sign");
  await durableJSON(file,snapshot);
  await guarded(separate);
  await settle();
  assert.equal(reads,1);
  assert.equal(await check(),"settling");
  assert.deepEqual(await delivery(),{proof:"confirmed",step:"transaction",review:true});
  assert.equal(reads,1,"status cannot request the held-out sign");
  await assert.rejects(dailyRuleBoard(root,"../outside",new Date().toISOString()),/Invalid/);
  assert.deepEqual(await readdir(join(dir,"admissions")),[edition+".json"]);
  assert.deepEqual(await readdir(join(dir,"private-labels")),[edition+".json"]);
  const receipt=await intake.save(root);
  assert.ok(receipt.issues.some(i=>i.reason==="admission_failed"));
  assert.ok(receipt.issues.some(i=>i.reason==="superseded"));
  assert.ok(receipt.issues.some(i=>i.reason==="ineligible_source"));
  assert.doesNotMatch(JSON.stringify(receipt),/TLT|020601|private-labels/);
  const outcome={snapshotId:edition,instrument:"TLT",horizon:"daily",engineVersion:ENGINE_VERSION};
  const header=JSON.parse(index.toString())[0];
  const writeIndex=(entries:unknown[])=>durableJSON(join(root,"public/consensus/index.json"),entries);
  await durableJSON(join(root,COMPLETED_EVALUATIONS,transaction+".json"),{schemaVersion:1,id:transaction,synthetic:true});
  await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),[outcome]);
  const status=async()=>(await study.status(root)).cohorts.find(c=>c.instrument==="TLT")?.stage;
  assert.equal(await status(),"collecting_train");
  assert.deepEqual(await delivery(),{proof:"confirmed",step:"accepted",review:false});
  const settled=session+"T21:10:00.000Z";
  const summary=await board();
  await durableJSON(join(root,EVALUATION_RELEASE_STATE),{schemaVersion:1,status:"complete",
    hashes:{[PUBLIC_OUTCOME_INDEX]:digest([outcome])}});
  const closed=await recentOpenings(root,summary);
  assert.ok(closed!=="review" && closed[0]?.proof==="confirmed");
  assert.deepEqual(closed[0].entries,[{family:"institutions",scope:"TLT",fund:"TLT",status:"admitted"}]);
  assert.deepEqual(closed[0].funds[4],{fund:"TLT",settled:true,enrolled:1,settling:0,admitted:1});
  assert.doesNotMatch(renderOpeningHistory(closed),/private-labels|direction|labelCommitment|020601F|eventSha/);
  // A new issue after the bell must keep the original admission visible.
  const laterAt=session+"T21:04:00.000Z",laterId=laterAt.replace(/[:.]/g,"-");
  await writeIndex([header,{...header,id:laterId,issuedAt:laterAt}]);
  assert.deepEqual(await recentOpenings(root,{...summary,edition:laterId,enrolled:0}),closed);
  await writeIndex([header]);
  const extended=await recentOpenings(root,summary,new Set(["2026-12-14",session]));
  assert.ok(extended!=="review");
  assert.deepEqual(extended.slice(0,3),closed);
  assert.deepEqual(extended.map(r=>r.session),[session,"2026-12-18","2026-12-17","2026-12-14"]);
  assert.equal(extended.at(-1)?.proof,"no_issue");
  const problem=await recentOpenings(root,{...summary,enrolled:0});
  assert.ok(problem!=="review" && problem[0].proof==="review");
  await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),[]);
  await assert.rejects(recentOpenings(root,summary),/Recheck/);
  await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),[outcome]);
  await rm(join(root,EVALUATION_RELEASE_STATE));
  assert.equal(reads,1,"the history check never asks for a label");
  assert.equal((await inspect(settled))?.rows[0].step,"admission","a recorded identity alone cannot prove study admission");
  await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),[outcome,outcome]);
  assert.equal((await inspect(settled))?.rows[0].step,"check");
  await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),[outcome]);
  await durableJSON(file,{...snapshot,sourcesAttempted:4});
  const changed=await inspect(settled);
  assert.equal(changed?.proof,"invalid");
  assert.equal(changed?.accepted,0);
  assert.equal(changed?.needsAttention,true);
  await durableJSON(file,snapshot);
  assert.equal(reads,1,"opening delivery never opens an outcome");
  const intact=()=>completeTrialLinks(root,rule,"TLT");
  assert.equal(await intact(),true);
  const where=join(root,study.registrationPath,"..","TLT");
  for(const part of ["events","witnesses"]){
    const path=join(where,part,edition+".json");
    const saved=JSON.parse(await readFile(path,"utf8"));
    await rm(path);
    assert.equal(await intact(),false);
    const later=(await monitoredTrials(root)).find(r=>r.rule===rule && r.instrument==="TLT")!;
    assert.equal(later.stage,"private_evidence_needs_review");
    assert.equal(later.train,null);
    assert.equal(later.reviewCandidate,null);
    assert.equal(reads,1);
    await durableJSON(path,saved,true);
    assert.equal(await intact(),true);
  }
  for(const headers of [[],[header,header],[{...header,sha256:digest("different")}]]){
    await writeIndex(headers);
    assert.equal(await status(),"private_evidence_needs_review");
  }
  await writeIndex([header]);
  await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),[{...outcome,engineVersion:"consensus-rules-3.1.0"}]);
  assert.equal(await status(),"private_evidence_needs_review");
  await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),[outcome]);
  await durableJSON(file,{...snapshot,sourcesAttempted:4});
  assert.equal(await status(),"private_evidence_needs_review");
  await durableJSON(file,snapshot);
  assert.equal(await status(),"collecting_train");
  await rm(join(root,".consensus/private-preopen",session,edition+".json"));
  assert.equal(await status(),"private_evidence_needs_review");
  assert.equal(reads,1,"readiness rechecks identities without touching the held-out outcome");

});

test("a missing dedicated registration requires attention even while its feed is absent",async t=>{
  const root=await mkdtemp(join(tmpdir(),"rule-missing-registration-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.timers.enable({apis:["Date"],now:Date.parse(registered)});
  for(const {study} of dailyRuleTrials)await study.register(root);
  t.mock.timers.setTime(Date.parse(session+"T13:00:00.000Z"));
  const source=await issued(root);
  const snapshot=freezeConsensus({...source,signals:source.signals.slice(0,1),sourcesAttempted:1});
  const at=session+"T13:06:00.000Z";
  t.mock.timers.setTime(Date.parse(at));
  const file=join(root,"public/consensus",edition+".json");
  const index=Buffer.from(JSON.stringify([{id:edition,issuedAt,engineVersion:ENGINE_VERSION,sha256:digest(snapshot)}]));
  await durableJSON(file,snapshot);
  await durableJSON(join(root,"public/consensus/index.json"),JSON.parse(index.toString()));
  await recordPreopenReceipt(root,session,edition,await readFile(file),index,session+"T13:05:00.000Z");
  const board=()=>dailyRuleBoard(root,edition,at);
  const before=await board();
  assert.equal(before.registered,before.comparisons);
  assert.equal(before.delivery?.needsAttention,false);
  const path=join(root,active.study.registrationPath);
  await rm(path);
  const after=await board();
  assert.equal(after.registered,before.comparisons-1);
  assert.equal(after.delivery?.proof,"confirmed");
  assert.equal(after.delivery?.needsAttention,true);
  assert.equal(after.delivery?.review,1);
  assert.deepEqual(after.delivery?.rows,[{rule:active.rule,family:"institutions",scope:"TLT",
    instrument:"TLT",step:"registration"}]);
  const html=renderOpeningDelivery(after);
  assert.match(html,/Verify the original registration/);
  assert.match(html,/bond-managers/);
  assert.doesNotMatch(html,/registration\.json|private-labels|sha256|020601F/);
  await assert.rejects(readFile(path),{code:"ENOENT"});
});

test("a quiet issue still needs a same-day public check on its forecast morning",async t=>{
  const root=await mkdtemp(join(tmpdir(),"rule-quiet-opening-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const day="2026-12-14",evening="2026-12-13T23:30:00.000Z",morning=day+"T12:45:00.000Z";
  t.mock.timers.enable({apis:["Date"],now:Date.parse(morning)});
  const snapshot=JSON.parse(await readFile(base,"utf8")) as Snapshot;
  const inspect=(asOf:string)=>openingDelivery(root,snapshot,day,asOf,[]);
  const missing=await inspect(morning);
  assert.equal(missing?.proof,"missing");
  assert.equal(missing?.needsAttention,true);
  assert.equal(missing?.rows.length,0);
  const file=join(root,"public/consensus",snapshot.id+".json");
  await durableDirectory(join(root,"public/consensus"),0o700);
  await durableJSON(file,snapshot);
  const index=Buffer.from(JSON.stringify([{id:snapshot.id,issuedAt:snapshot.issuedAt,
    engineVersion:snapshot.engineVersion,sha256:digest(snapshot)}]));
  const receipt=async (stamp:string)=>recordPreopenReceipt(root,day,snapshot.id,await readFile(file),index,stamp);
  const first=await receipt(evening);
  assert.equal((await inspect(evening))?.needsAttention,false);
  const early=await inspect(morning);
  assert.equal(early?.proof,"earlier");
  assert.equal(early?.needsAttention,true);
  await receipt(morning);
  const confirmed=await inspect(morning);
  assert.equal(confirmed?.proof,"confirmed");
  assert.equal(confirmed?.needsAttention,false);
  assert.deepEqual(confirmed?.rows,[]);

  // The board prefers the morning proof. Settlement always pins the first observation.
  const {readClosingCheck}=await import("../lib/consensus/closing-checks.ts");
  const archive=await readFile(file),closed=day+"T22:00:00.000Z";
  t.mock.timers.setTime(Date.parse(closed));
  const dir=join(root,".consensus/private-research/closing-checks");
  await durableDirectory(dir,0o700);
  const status={checkedAt:closed,verified:[],eligible:[]};
  const saved={schema:1,session:day,edition:snapshot.id,observedAt:evening,
    archiveSha256:first.archiveSha256,inventory:digest([]),...status};
  const save=async (row:typeof saved)=>durableJSON(join(dir,day+".json"),{receipt:row,sha256:digest(row)});
  await save(saved);
  const review=(at:string,bytes=archive)=>readClosingCheck(root,day,snapshot.id,at,bytes,closed);
  assert.deepEqual(await review(evening),status);
  assert.deepEqual(await review(morning),status);
  assert.equal(await review(day+"T12:46:00.000Z"),"review");
  assert.equal(await review(morning,Buffer.concat([archive,Buffer.from(" ")])),"review");
  await save({...saved,observedAt:"2026-12-13T23:31:00.000Z"});
  assert.equal(await review(morning),"review");
});
