import type {DailyRuleBoard} from "./daily-rule-board.ts";
import {dailyPoint,dailyReleaseAfter,nextRuleTarget} from "./daily-rule-features.ts";
import {sourceBreakdown,type SourceGroup} from "./daily-source-gaps.ts";
import {dailyRuleStatus} from "./daily-rule-status.ts";
import {verifyDailyPoint,withDailyRuleBatch} from "./daily-rule-trials.ts";
import {COLLECTION_REVIEW_MS} from "./history.ts";
import type {Snapshot} from "./types.ts";

type Group=DailyRuleBoard["groups"][number];
type DraftState="unavailable"|"original_failed"|"verified";
type Change="first"|"gained"|"lost"|"same";
type Entry={
  scope:Group["scope"];family:Group["family"];provider:string;
  state:DraftState;change:Change;sourceDate:string|null;
  tests:number;postRegistration:number;reason:string;
};

// A prepared issue is not a morning witness. Reproduce the same dated
// points as the collector without opening an outcome or writing to a study.
// A market observation is checked once even when four tests depend on it.
export async function inspectPendingRules(root:string, draft:Snapshot, issued:DailyRuleBoard) {
  const {asOf}=issued;
  const target=nextRuleTarget(draft.issuedAt);
  const deadline=new Date(Date.parse(draft.cutoff)+COLLECTION_REVIEW_MS).toISOString();
  if(asOf<draft.issuedAt || draft.issuedAt<draft.cutoff || new Date(asOf).toISOString()!==asOf)
    throw Error("Invalid private preview clock");
  if(asOf>deadline || !target || target!==nextRuleTarget(draft.cutoff) || target!==nextRuleTarget(asOf))
    return {status:"expired" as const,target,deadline};
  const sameTarget=target===issued.target;
  const rows:Entry[]=[],inspected:SourceGroup[]=[];
  const sources=dailyRuleStatus(draft);
  if(sources.length!==issued.groups.length)throw Error("Daily trial list changed");
  await withDailyRuleBatch(async()=>{
    for(const source of sources) {
      const {rule,scope,family,provider,comparisons,sourceDate}=source;
      const group=issued.groups.find(g=>g.rule===rule && g.scope===scope);
      if(!group || group.family!==family || group.target!==issued.target ||
          comparisons.length!==group.checks.length ||
          !comparisons.every(f=>group.checks.some(c=>c.instrument===f)))
        throw Error("Unknown comparison in draft");
      const dated=source.state==="dated" || source.state==="voting";
      const p=dailyPoint(draft,rule,scope,target);
      const before=group.checks.every(c=>c.native===true);
      let state:DraftState="unavailable",reason=source.reason;
      let fresh:Group["checks"]=[];
      if(dated) {
        if(!p)throw Error("Could not reproduce the draft date");
        try {
          await verifyDailyPoint(root,draft,p);
          state="verified";
          fresh=group.checks.filter(c=>c.registeredAt && dailyReleaseAfter(draft,p,c.registeredAt));
          reason=fresh.length?"Review the draft and confirm the final public edition before the open.":
            group.checks.every(c=>c.registeredAt)?"The input predates registration.":"Registration is incomplete.";
          if(source.state==="voting")reason="The draft reproduces an already authorized rule.";
        }catch{
          state="original_failed";
          reason="Check the dated delivery and its original records before release.";
        }
      }
      const after=state==="verified";
      const change:Change=!sameTarget?"first":before===after?"same":after?"gained":"lost";
      rows.push({scope,family,provider,state,change,sourceDate,tests:comparisons.length,postRegistration:fresh.length,reason});
      inspected.push({...source,checks:group.checks.map(c=>({
        instrument:c.instrument,
        gate:source.state!=="dated" && source.state!=="voting"?source.state:
          state!=="verified"?"unverified":!c.registeredAt?"unregistered":fresh.includes(c)?"draft":"predates",
      }))});
    }
  });
  const count=(pred:(row:Entry)=>boolean)=>rows.filter(pred).reduce((n,r)=>n+r.tests,0);
  if(count(()=>true)!==issued.comparisons)throw Error("Daily comparison count changed");
  const postRegistration=rows.reduce((n,r)=>n+r.postRegistration,0);
  return {status:"checked" as const,target,deadline,sameTarget,rows,comparisons:issued.comparisons,
    breakdown:sourceBreakdown(draft,inspected,issued.comparisons,postRegistration),
    verified:count(r=>r.state==="verified"),originalFailed:count(r=>r.state==="original_failed"),
    gained:sameTarget?count(r=>r.change==="gained"):null,lost:sameTarget?count(r=>r.change==="lost"):null,
    postRegistration};
}
export type PendingRuleCheck=Awaited<ReturnType<typeof inspectPendingRules>>;
