import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { dailyRuleBook, nextRuleVersion, readRuleBook, validRuleScope, type DailyRuleDecision, type RuleBook } from "./daily-rule-book.ts";
import { dailyRules,dailyRuleIds,dailyRuleHashes,dailyTrialPolicy,ruleFunds,type DailyRule } from "./daily-rule-protocol.ts";
import { dailyRuleTrials, verifyDailyPoint, withDailyRuleBatch } from "./daily-rule-trials.ts";
import { dailyTrialReadiness } from "./study-readiness.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { digest } from "./history.ts";
import { issuedDailyPoints } from "./engines/v3.ts";
import { INSTRUMENTS, type Instrument, type Snapshot } from "./types.ts";
import { assertNoPendingEvaluation } from "./evaluation-transaction.ts";

export type TrialRow = Awaited<ReturnType<typeof dailyTrialReadiness>>[number];
const directory=".consensus/private-daily-rule-trials/v1/decisions";
const bookFile="lib/consensus/daily-rule-releases.json";
const noScore=(rule:DailyRule,scope:Instrument)=>({rule,scope,sha256:null});
const canonical=(s:unknown):s is string=>typeof s==="string" && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString()===s;

// Digest is review material only. The publishing command independently
// reopens every registration, witness, native admission and sealed phase.
export function matchingTrialReview(rows:readonly TrialRow[], rule:DailyRule, scope:Instrument) {
  if(!validRuleScope(rule,scope))throw Error("This scope is not in the daily rule definition");
  const expected=scope==="MARKET"?ruleFunds(rule):[scope];
  const group=rows.filter(r=>r.rule===rule && r.scope===scope);
  if(group.length!==expected.length)return noScore(rule,scope);
  const parts=[];
  for (const instrument of expected) {
    const row=group.find(r=>r.instrument===instrument);
    const proof=row?.reviewCandidate;
    if(!row || !proof || row.stage!=="ready_for_review" || row.blockers.length ||
       row.family!==dailyRules[rule].family || row.train!==300 || row.validation!==100 || row.test!==100 ||
       !row.remaining || row.remaining.train!==0 || row.remaining.validation!==0 || row.remaining.test!==0 ||
       proof.family!==row.family || proof.instrument!==instrument || proof.automaticPromotion!==false ||
       proof.version!=="secondary-human-review-v1" || proof.method!==dailyTrialPolicy(rule).method ||
       proof.horizon!=="daily" || proof.policySha256!==dailyRuleHashes[rule])return noScore(rule,scope);
    const {sha256,...value}=proof;
    if(sha256!==digest(value) || ![proof.trainingSha256,proof.validationSha256,proof.modelSha256,
       proof.testSha256,proof.resultSha256,proof.registrationSha256].every(h=>/^[a-f0-9]{64}$/.test(h)))
      return noScore(rule,scope);
    parts.push({instrument,sha256,registration:proof.registrationSha256});
  }
  if(new Set(parts.map(p=>p.sha256)).size!==parts.length ||
      new Set(parts.map(p=>p.registration)).size!==1)return noScore(rule,scope);
  return {rule,scope,sha256:digest({version:"daily-rule-review-v1",rule,scope,policy:dailyRuleHashes[rule],parts})};
}

export function trialReviews(rows:readonly TrialRow[]) {
  return dailyRuleIds.flatMap(rule=>{
    const scopes:readonly Instrument[]=dailyRules[rule].scope==="market"?["MARKET"]:ruleFunds(rule);
    return scopes.map(scope=>matchingTrialReview(rows,rule,scope));
  });
}

function decisionReceipt(action:DailyRuleDecision["action"],rule:DailyRule,scope:Instrument,reviewSha256:string,
  decidedAt:string,previous:readonly DailyRuleDecision[]) {
  return {format:"daily-rule-authorization-v1",action,rule,scope,policySha256:dailyRuleHashes[rule],reviewSha256,
    decidedAt,previousBook:digest(previous),rightsAndMethodConfirmed:action==="approve",terms:dailyRules[rule].terms};
}

async function verifyBookOnDisk(root:string) {
  const bytes=await readFile(join(root,bookFile),"utf8");
  if(bytes!==JSON.stringify(dailyRuleBook.rows,null,2)+"\n")throw Error("Reload the reviewed release book before continuing");
}

async function checkReceipt(root:string,d:DailyRuleDecision,history:readonly DailyRuleDecision[]) {
  const actual=await readResearchReceipt<unknown>(join(root,directory,d.authorizationSha256+".json"));
  const expected=decisionReceipt(d.action,d.rule,d.scope,d.reviewSha256,d.decidedAt,history);
  if(!actual || digest(expected)!==d.authorizationSha256 || digest(actual)!==d.authorizationSha256)
    throw Error("Missing original daily rule authorization");
}

// An unissued approval can only be cancelled by retiring that same grant.
// If multiple grants lose one shared source they can be retired together.
// No further approval is possible until the revised engine is issued.
export function followsIssuedEngine(book:RuleBook,last:Pick<Snapshot,"engineVersion"|"issuedAt">,
  action:"approve"|"retire",rule:DailyRule,scope:Instrument,reviewSha256:string) {
  const tail=book.rows.at(-1);
  if(!canonical(last.issuedAt))return false;
  if(last.engineVersion===book.current)return !tail || last.issuedAt>=tail.decidedAt;
  if(!tail || action!=="retire")return false;
  const start=book.rows.findIndex(d=>d.previous===last.engineVersion);
  if(start<0 || (start>0 && book.rows[start-1].decidedAt>last.issuedAt) ||
      last.issuedAt>=book.rows[start].decidedAt)return false;
  const suffix=book.rows.slice(start),first=suffix[0];
  if(suffix.slice(1).some(d=>d.action!=="retire"))return false;
  if(first.action==="approve"){
    const cancel=suffix[1]??{rule,scope,reviewSha256};
    if(first.rule!==cancel.rule || first.scope!==cancel.scope || first.reviewSha256!==cancel.reviewSha256)return false;
  }
  return book.forVersion(book.current,tail.decidedAt).some(d=>
    d.rule===rule && d.scope===scope && d.reviewSha256===reviewSha256);
}

/** Called by the explicit operator command under the shared publication lock.
 * No scheduled process calls this or has an option to approve a rule. */
export async function recordRuleDecision(root:string,action:"approve"|"retire",rule:DailyRule,scope:Instrument,
  reviewSha256:string,acknowledgment:string) {
  if(!validRuleScope(rule,scope) || !/^[a-f0-9]{64}$/.test(reviewSha256) ||
     (action!=="approve" && action!=="retire") ||
     acknowledgment!==(action==="approve"?"--confirm-method-and-rights":"--confirm-retirement"))
    throw Error("A scoped review digest and explicit decision are required");
  await assertNoPendingEvaluation(root);
  await verifyBookOnDisk(root);
  const registry=JSON.parse(await readFile(join(root,"lib/consensus/models.json"),"utf8"));
  if(!Array.isArray(registry.models) || registry.models.length)throw Error("Resolve active model version compatibility before a rule change");
  const last=JSON.parse(await readFile(join(root,"lib/consensus/current.json"),"utf8")) as Snapshot;
  const previous=dailyRuleBook.rows;
  for(const [i,d] of previous.entries())await checkReceipt(root,d,previous.slice(0,i));
  if(action==="approve"){
    const candidate=matchingTrialReview(await dailyTrialReadiness(root),rule,scope);
    if(!candidate.sha256 || candidate.sha256!==reviewSha256)throw Error("No matching fully qualified daily trial");
  }
  const decidedAt=new Date().toISOString();
  if(!canonical(last.issuedAt) || last.issuedAt>=decidedAt ||
      !followsIssuedEngine(dailyRuleBook,last,action,rule,scope,reviewSha256))
    throw Error("Finish the preceding release before another rule decision");
  const receipt=decisionReceipt(action,rule,scope,reviewSha256,decidedAt,previous);
  const record:DailyRuleDecision={
    version:nextRuleVersion(previous.length+1),previous:dailyRuleBook.current,decidedAt,action,rule,scope,
    policySha256:dailyRuleHashes[rule],reviewSha256,authorizationSha256:digest(receipt),
  };
  const revised=readRuleBook([...previous,record]);
  await durableDirectory(join(root,directory),0o700);
  await durableJSON(join(root,directory,record.authorizationSha256+".json"),receipt,true);
  await checkReceipt(root,record,previous);
  await verifyBookOnDisk(root);
  await durableJSON(join(root,bookFile),revised.rows);
  return record;
}

/** Under publication lock. History remains readable without any private files. */
export async function verifyRulePublication(root:string,snapshot:Snapshot) {
  await verifyBookOnDisk(root);
  if(!dailyRuleBook.rows.length)return;
  if(snapshot.engineVersion!==dailyRuleBook.current)throw Error("Use the latest explicitly authorized daily engine");
  const grants=dailyRuleBook.forVersion(snapshot.engineVersion,snapshot.cutoff,snapshot.issuedAt);
  for(const [i,d] of dailyRuleBook.rows.entries())await checkReceipt(root,d,dailyRuleBook.rows.slice(0,i));
  const rows=grants.length?await dailyTrialReadiness(root):[];
  for(const d of grants) {
    const approval=matchingTrialReview(rows,d.rule,d.scope);
    if(!approval.sha256 || d.reviewSha256!==approval.sha256)throw Error("Released daily rule no longer matches its sealed trial");
  }
  await withDailyRuleBatch(async()=>{
    for(const scope of INSTRUMENTS)
      for(const point of issuedDailyPoints(snapshot,scope))await verifyDailyPoint(root,snapshot,point);
  });
}

export async function registerDailyTrials(root:string) {
  await assertNoPendingEvaluation(root);
  await verifyBookOnDisk(root);
  for(const {rule,study} of dailyRuleTrials){
    if(digest(dailyTrialPolicy(rule))!==dailyRuleHashes[rule])throw Error("Daily policy changed");
    await study.registration(root);
  }
  for(const {study} of dailyRuleTrials)await study.register(root);
}
