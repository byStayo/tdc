/** Isolated software acceptance only. No public request, real price, historical
 * label, project registration or production decision is consumed or created.
 * Deliberately not part of the fast test glob. */
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {durableJSON} from "../../lib/publication-storage.ts";
import {freezeConsensus} from "../../lib/consensus/as-issued.ts";
import {dailyRuleBook,nextRuleVersion,readRuleBook} from "../../lib/consensus/daily-rule-book.ts";
import {dailyPoint} from "../../lib/consensus/daily-rule-features.ts";
import {matchingTrialReview,recordRuleDecision} from "../../lib/consensus/daily-rule-review.ts";
import {dailyTrialPolicy} from "../../lib/consensus/daily-rule-protocol.ts";
import {fitSecondary,scoreSecondary,secondaryForecast} from "../../lib/consensus/secondary-study-model.ts";
import {dailyRuleTrials} from "../../lib/consensus/daily-rule-trials.ts";
import {adjacent,dailyRuleWindow} from "../../lib/consensus/daily-rule-window.ts";
import {applyScoringPolicy,ENGINE_VERSION} from "../../lib/consensus/engines/v2.ts";
import {dailyConsensus,issuedDailyPoints,projectedSignals} from "../../lib/consensus/engines/v3.ts";
import {availableExchangeSessions,exchangeSession,exchangeCalendarVersion} from "../../lib/consensus/exchange-calendar.ts";
import {nyFedReverseRepo,reverseRepoURL} from "../../lib/consensus/fed-market-data.ts";
import {digest,validateSnapshot} from "../../lib/consensus/history.ts";
import {MARKET_HISTORY_SOURCE} from "../../lib/consensus/market-history-settlement.ts";
import {COMPLETED_EVALUATIONS,PUBLIC_OUTCOME_INDEX} from "../../lib/consensus/outcome-ledger.ts";
import {recordPreopenReceipt} from "../../lib/consensus/preopen-receipt.ts";
import {OUTCOME_PRICE_BASIS} from "../../lib/consensus/price-basis.ts";
import {repoOriginalId} from "../../lib/consensus/repo-use.ts";
import {retainRepoOriginal,withRepoUse} from "../../lib/consensus/repo-use-source.ts";
import {dailyTrialReadiness} from "../../lib/consensus/study-readiness.ts";
import type {HistoryEntry,Snapshot} from "../../lib/consensus/types.ts";

const rule="bond-repo-use",fund="TLT";
const {study}=dailyRuleTrials.find(t=>t.rule===rule)!;
const sample=JSON.parse(await readFile("public/consensus/2026-12-13T05-19-25-787Z.json","utf8")) as Snapshot;
const stamp=(day:string,hhmm:string)=>day+"T"+hhmm+":00.000Z";
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const op=(date:string,value:number)=>({
  operationDate:date,settlementDate:date,auctionStatus:"Results",operationType:"Reverse Repo",operationMethod:"Fixed Rate",
  term:"Overnight",totalAmtAccepted:value,totalAmtSubmitted:value,participatingCpty:5,acceptedCpty:5,lastUpdated:date+" 13:15:05",
  details:[{securityType:"Treasury",amtAccepted:value}],note:"synthetic",
});

async function fixture(root:string,session:string,n:number) {
  const date=dailyRuleWindow(session)!.prior.session;
  const before=adjacent(date,-1)!.session;
  const cutoff=stamp(session,"11:30"),issuedAt=stamp(session,"12:00");
  const text=JSON.stringify({repo:{operations:[op(date,n%2?200_000_000:400_000_000),op(before,300_000_000)]}});
  await retainRepoOriginal(root,reverseRepoURL(session),{text,sha256:hash(text),retrievedAt:cutoff});
  const macro=nyFedReverseRepo(text,cutoff);
  const signals=[repoOriginalId,"fred-DGS10"].map(id=>{
    // Use only the public schema and source attribution as a fixture template.
    const s=structuredClone(sample.signals.find(x=>x.id===id)!);
    const repo=id===repoOriginalId;
    s.series=repo?macro.series:[{date:before,value:4.25},{date,value:n%4<2?4.3:4.2}];
    const [a,b]=s.series.map(p=>p.value);
    s.source={...s.source,observedAt:date,releasedAt:repo?macro.releasedAt:date+"T20:30:00.000Z",
      retrievedAt:cutoff,sha256:repo?hash(text):digest(s.series)};
    s.metrics=s.metrics.map((m,i)=>({...m,date,value:i?b-a:b}));
    s.summary="Synthetic fixture for acceptance only.";
    return s;
  });
  const snapshot=freezeConsensus(await withRepoUse(root,applyScoringPolicy({
    schemaVersion:1,id:issuedAt.replace(/[:.]/g,"-"),issuedAt,cutoff,origin:"prospective",engineVersion:ENGINE_VERSION,
    signals,catalysts:[],sourcesAttempted:2,collectionErrors:[],
  })));
  validateSnapshot(snapshot,"archive");
  assert.equal(dailyPoint(snapshot,rule,fund,session)?.candidate,n%2?1:-1,session);
  return snapshot;
}

test("a strong fit that loses calibration on unseen sessions fails despite a majority of correct signs",()=>{
  const policy=dailyTrialPolicy(rule);
  const sessions=availableExchangeSessions("2026-12-14","2028-12-31").filter(d=>dailyRuleWindow(d));
  const candidate=(i:number)=>i%2?1:-1;
  const rows=sessions.slice(0,400).map((day,i)=>({
    id:"synthetic-"+day, engineVersion:policy.method, issuedAt:stamp(day,"12:02"),
    labelKnownAt:stamp(day,"21:15"), features:[0,candidate(i)], up:(i%2?1:0) as 0|1,
  }));
  const fit=fitSecondary(rows.slice(0,300),rows.slice(300),policy);
  assert.ok(fit.candidate.weights[1]>0);
  const forecasts=sessions.slice(400,500).map((day,i)=>({
    id:"synthetic-"+day,prediction:secondaryForecast(fit,0,candidate(i)),
  }));
  // Both classes are balanced. Each group of ten contains six matches.
  const held=forecasts.map((f,i)=>({...f,up:i%10<6?i%2:1-i%2}));
  assert.equal(held.filter(({up,prediction})=>Number(prediction.signal>0.5)===up).length,60);
  const result=scoreSecondary(fund,policy,digest(policy),fit,held);
  assert.equal(result.testCount,100);
  assert.ok(result.testBrier>0.25);
  assert.deepEqual(result.comparators.map(c=>c.name),["control","base","coin"]);
  for (const c of result.comparators) {
    assert.ok(c.meanImprovement<0);
    assert.ok(c.pValue>policy.alpha);
  }
  assert.equal(result.passes,false);
  assert.equal(result.promoted,false);
});

test("synthetic daily rule traverses 300 + 100 + 100 distinct, witnessed and sealed decisions",async t=>{
  const root=await mkdtemp(join(tmpdir(),"daily-consensus-synthetic-"));
  try {
    const start="2026-12-13T18:00:00.000Z";
    t.mock.timers.enable({apis:["Date"],now:Date.parse(start)});
    const advance=(at:string)=>t.mock.timers.setTime(Date.parse(at));
    await study.register(root);
    const dates=availableExchangeSessions("2026-12-14","2028-12-31").filter(d=>{
      const w=dailyRuleWindow(d);
      return w && w.prior.session>start.slice(0,10) && adjacent(w.prior.session,-1);
    });
    assert.ok(dates.length>=502);
    const history:HistoryEntry[]=[],outcomes: {snapshotId:string;engineVersion:string;instrument:"TLT";horizon:"daily"}[]=[];
    const before=join(root,"public/consensus/index.json");
    const pending=join(root,".consensus/evaluation-transaction.json");
    await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),[]);
    let last:Snapshot|undefined,reads=0;
    for(const [i,session] of dates.slice(0,500).entries()){
      advance(stamp(session,"12:01"));
      const s=await fixture(root,session,i);
      const {id,issuedAt,engineVersion}=s;
      last=s;
      const file=join(root,"public/consensus",id+".json");
      const clock=exchangeSession(session)!;
      history.push({id,issuedAt,engineVersion,sha256:digest(s)});
      await durableJSON(file,s);
      await durableJSON(before,history);
      await recordPreopenReceipt(root,session,id,await readFile(file),await readFile(before),stamp(session,"12:01"));
      advance(stamp(session,"12:02"));
      assert.equal((await study.enroll(root,session,id)).enrolled,1,"pre-open "+session);
      assert.equal(reads,i);
      advance(stamp(session,"21:15"));
      const transaction=randomUUID();
      await durableJSON(pending,{schemaVersion:1,id:transaction,synthetic:true});
      const errors:string[]=[];
      await study.stage(root,transaction,[{snapshotId:id,issuedAt,instrument:fund,horizon:"daily",source:MARKET_HISTORY_SOURCE,
        entryAt:clock.openAt,exitAt:clock.closeAt,adjustment:OUTCOME_PRICE_BASIS,calendarVersion:exchangeCalendarVersion(session,session),
        direction:()=>{reads++;return i%2?1:0;}
      }],history,[],reason=>errors.push(reason));
      assert.equal(reads,i+1,"first settlement "+session+" "+errors.join(","));
      outcomes.push({snapshotId:id,engineVersion,instrument:fund,horizon:"daily"});
      await durableJSON(join(root,PUBLIC_OUTCOME_INDEX),outcomes);
      await durableJSON(join(root,COMPLETED_EVALUATIONS,transaction+".json"),JSON.parse(await readFile(pending,"utf8")));
      await rm(pending);
      if([300,400,500].includes(i+1)){
        advance(stamp(session,"21:16"));
        const phase=(await study.status(root,true)).cohorts[0];
        assert.equal(phase.stage,i===299?"collecting_validation":i===399?"collecting_test":"evaluated_privately");
        assert.ok("confirmed" in phase,"rehearsal must have a complete cohort report");
        assert.equal(phase.confirmed,i+1);
        assert.equal(phase.train,300);
        assert.equal(phase.validation,i<300?0:100);
        assert.equal(phase.test,i<400?0:100);
        console.log("Synthetic private rehearsal",i+1,phase.stage);
      }
    }
    assert.equal(reads,500);
    const rows=await dailyTrialReadiness(root);
    const proof=matchingTrialReview(rows,rule,fund);
    assert.ok(proof.sha256);
    assert.equal(matchingTrialReview(rows,rule,"TLT").sha256,proof.sha256);
    assert.equal(dailyRuleBook.rows.length,0,"fixture requires the initial release book");
    const sandbox=join(root,"lib/consensus");
    await durableJSON(join(sandbox,"daily-rule-releases.json"),[]);
    await durableJSON(join(sandbox,"models.json"),{models:[]});
    await durableJSON(join(sandbox,"current.json"),last!);
    // A new decision is confined to the temporary folder. No live publisher
    // command, external authorization or production checkout is touched.
    const decision=await recordRuleDecision(root,"approve",rule,fund,proof.sha256,"--confirm-method-and-rights");
    const book=readRuleBook([decision]);
    const first=dates[501];
    advance(stamp(first,"12:03"));
    const revised={...await fixture(root,first,501),engineVersion:book.current};
    assert.equal(issuedDailyPoints(revised,fund,book).length,1);
    assert.equal(issuedDailyPoints(revised,"SPY",book).length,0);
    const original=digest(revised);
    const enabled=dailyConsensus(revised,fund,"daily",book);
    assert.equal(enabled.families.find(f=>f.id==="liquidity")?.score,1);
    for (const frequency of ["weekly","monthly"] as const)
      assert.equal(projectedSignals(revised,fund,frequency,book),revised.signals);
    // Model the next explicit withdrawal in memory. Its new revision must
    // leave the archived daily reading reproducible even after retirement.
    const retiredAt=stamp(first,"12:04");
    advance(retiredAt);
    const retired=readRuleBook([decision,{...decision,action:"retire",previous:book.current,
      version:nextRuleVersion(2),decidedAt:retiredAt,authorizationSha256:hash("fictional-retirement")}]);
    assert.deepEqual(dailyConsensus(revised,fund,"daily",retired),enabled);
    const after={...revised,cutoff:retiredAt,issuedAt:retiredAt,engineVersion:retired.current};
    assert.equal(issuedDailyPoints(after,fund,retired).length,0);
    assert.equal(dailyConsensus(after,fund,"daily",retired).families.find(f=>f.id==="liquidity")?.score,null);
    assert.throws(()=>issuedDailyPoints({...after,engineVersion:book.current},fund,retired),/superseded/);
    assert.equal(digest(revised),original);
    assert.equal(dailyRuleBook.rows.length,0);
    assert.equal(reads,500);
  }finally{
    await rm(root,{recursive:true,force:true});
  }
});
