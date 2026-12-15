import {dailyPoint,dailyReleaseAfter,dailyRuleWindow,nextRuleTarget} from "./daily-rule-features.ts";
import {type TrialRow} from "./daily-rule-review.ts";
import {sourceBreakdown} from "./daily-source-gaps.ts";
import {dailyRuleStatus} from "./daily-rule-status.ts";
import {dailyRuleTrials,dailySourceSeal,verifyDailyPoint,withDailyRuleBatch} from "./daily-rule-trials.ts";
import {openingDelivery} from "./opening-delivery.ts";
import {digest} from "./history.ts";
import {iwmStatementStatus} from "./iwm-statement-source.ts";
import {listedIncomeStatus} from "./listed-income-source.ts";
import {readStudyArchive} from "./study-input-preview.ts";
import {monitoredTrials,trialDecision,unspentReviews} from "./daily-trial-monitor.ts";
import {newYorkDate} from "./time.ts";
import type {Snapshot} from "./types.ts";

type PublicCheck=ReturnType<typeof dailyRuleStatus>[number];
type Gate="registered"|"unregistered"|"unverified"|"retired"|"approved"|"voting"|"calendar"|"missing"|"review"|"predates"|
  "needs_witness"|"missed"|"witnessed"|"settling"|"admitted"|"closed"|"ready";
export type DailyIntakeGate=Gate;
type Check={
  gate:Gate;detail:string;native:boolean|null;
  registeredAt:string|null;stage:string;instrument:TrialRow["instrument"];enrolled:number|null;
  confirmed:number|null;train:number|null;validation:number|null;test:number|null;blockers:string[];
};
type Row=PublicCheck & {checks:Check[];ready:boolean};
type Inspection=Pick<Check,"gate"|"detail"|"native">;
const result=(gate:Gate,detail:string,native:boolean|null=null):Inspection=>({gate,detail,native});

// The board can explain a local outage without leaking raw input, credentials or command text.
export function originalCheckFailure(error:unknown,voting:boolean):string {
  const code=(error as NodeJS.ErrnoException|null)?.code;
  if(code==="ETIMEDOUT")return "The local evidence check timed out. Replay the saved issue before relying on this input.";
  if(code==="EAGAIN" || code==="EMFILE" || code==="ENFILE")
    return "Local resources were busy. Recheck the saved issue before collecting new data.";
  if(code==="ENOENT")return "A local file or reader is missing. Check the original capture and the tools used to read it.";
  return voting ? "A voting input lost its original evidence." :
    "Check the original delivery, timestamps and calculation for this issue.";
}

async function examine(root:string,snapshot:Snapshot,seal:string,asOf:string,source:PublicCheck,row:TrialRow):Promise<Inspection> {
  const {rule,scope,target}=source;
  if(row.stage==="private_evidence_needs_review" || (row.registeredAt && row.registeredAt>asOf))
    return result("unverified","Check the registration, witnesses and sealed phase records.");
  const decision=trialDecision(rule,scope);
  if(decision?.action==="retire")return result("retired","A retirement has closed this test. Earlier editions stay as issued.");
  if(source.state==="retired")return result("retired",source.reason);
  if(decision && source.state!=="voting")
    return result("approved","Approved. This edition has no vote from the rule. Wait for a qualifying release after approval.");
  if(row.stage==="failed_gates")return result("closed","This one-time comparison failed. Leave the test set closed.");
  if(row.stage==="ready_for_review" && source.state!=="voting")
    return result("ready","This individual test passed. Confirm every required comparison and review publication rights.");
  if(source.state!=="dated" && source.state!=="voting")return result(source.state,source.reason);
  const window=target && dailyRuleWindow(target);
  const point=target && dailyPoint(snapshot,rule,scope,target);
  if(!window || !point || !target)return result("unverified","The date check did not reproduce.");
  const fresh=!!row.registeredAt && dailyReleaseAfter(snapshot,point,row.registeredAt);
  try{await verifyDailyPoint(root,snapshot,point);}
  catch(error){return result("unverified",originalCheckFailure(error,source.state==="voting"),false);}
  if(source.state==="voting")return result("voting",source.reason,true);
  if(!row.registeredAt)return result("unregistered","Register the rule before a new input arrives.",true);
  if(!fresh)return result("predates","The evidence predates registration. Only a new release can enter.",true);
  const trial=dailyRuleTrials.find(t=>t.rule===rule)!;
  try{
    const intake=await trial.study.intakeFor(root,row.instrument,target,snapshot.id,dailySourceSeal(seal,point),asOf);
    switch(intake){
      case "admitted":return result("admitted","First verified settlement recorded for this issue.",true);
      case "witnessed":return result("witnessed","Saved before the open. Check for a later issue and the first native result.",true);
      case "settling":return result("settling","The first settlement transaction is still open.",true);
      case "not_registered":return result("unverified","The registration changed during review.",true);
      case "not_enrolled":
        if(asOf>=window.target.openAt)return result("missed","This opening passed without a witnessed entry. No backfill.",true);
        if(newYorkDate(asOf)!==target)return result("registered","Verify the final public issue on the forecast morning.",true);
        return result("needs_witness","Verify the final public issue before today’s opening bell.",true);
    }
  }catch{return result("unverified","The saved entry does not match the issued evidence.",true);}
}

/** Owner-only snapshot. No historical replay credit and no private outcome,
 * direction, social counts, paths or scores in the generated rows. */
export async function dailyRuleBoard(root:string,edition:string,asOf:string) {
  const snapshot=await readStudyArchive(root,edition,asOf);
  const seal=digest(snapshot);
  const trials=await monitoredTrials(root);
  const approvals=unspentReviews(trials);
  const target=nextRuleTarget(snapshot.issuedAt);
  const groups:Row[]=[];
  await withDailyRuleBatch(async()=>{
    for(const source of dailyRuleStatus(snapshot)){
      const members=trials.filter(t=>t.rule===source.rule && t.scope===source.scope);
      if(members.length!==source.comparisons.length || !source.comparisons.every(f=>members.some(t=>t.instrument===f)))
        throw Error("Unexpected private trial scope");
      const ready=approvals.some(r=>r.rule===source.rule && r.scope===source.scope);
      const checks:Check[]=[];
      for(const member of members){
        const {registeredAt,stage,instrument,enrolled,confirmed,train,validation,test,blockers}=member;
        const inspection=await examine(root,snapshot,seal,asOf,source,member);
        checks.push({registeredAt,stage,instrument,enrolled,confirmed,train,validation,test,blockers,...inspection});
      }
      groups.push({...source,checks,ready});
    }
  });
  const all=groups.flatMap(g=>g.checks);
  const enrolled=all.filter(c=>["witnessed","admitted","settling"].includes(c.gate)).length;
  const breakdown=sourceBreakdown(snapshot,groups,trials.length,enrolled);
  const delivery=await openingDelivery(root,snapshot,target,asOf,groups);
  if(all.length!==trials.length || digest(await readStudyArchive(root,edition,asOf))!==seal)
    throw Error("Trial inventory or edition changed during inspection");
  return {
    listedReports:await listedIncomeStatus(root,snapshot,asOf),
    iwmReports:await iwmStatementStatus(root,snapshot,asOf),
    edition,asOf,target,groups,delivery,comparisons:all.length,registered:all.filter(c=>c.registeredAt).length,
    verified:all.filter(c=>c.native===true).length,predates:all.filter(c=>c.gate==="predates").length,
    eligible:all.filter(c=>["registered","needs_witness","witnessed","admitted","settling"].includes(c.gate)).length,
    enrolled,breakdown,
    review:all.filter(c=>c.gate==="unverified").length,ready:groups.filter(g=>g.ready && g.state!=="voting" && g.state!=="retired").length,
  };
}

export type DailyRuleBoard=Awaited<ReturnType<typeof dailyRuleBoard>>;
