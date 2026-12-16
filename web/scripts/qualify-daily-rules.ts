import { fileURLToPath } from "node:url";
import { acquirePublicationLock,finishPublicationLock } from "../lib/publication-lock.ts";
import { monitoredTrials,trialDecision,unspentReviews } from "../lib/consensus/daily-trial-monitor.ts";
import { dailyRuleBook } from "../lib/consensus/daily-rule-book.ts";
import { dailyRules, type DailyRule } from "../lib/consensus/daily-rule-protocol.ts";
import { recordRuleDecision,registerDailyTrials } from "../lib/consensus/daily-rule-review.ts";
import type { Instrument } from "../lib/consensus/types.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const [action="--status",...rest]=process.argv.slice(2);
if (!((action==="--register" || action==="--status") && !rest.length ||
    (action==="--approve" || action==="--retire") && rest.length===4))
  throw Error("Expected --status, --register, or a scoped rule decision with its reviewed digest and acknowledgment");
async function status(){
  const rows=await monitoredTrials(root);
  const needsReview=rows.filter(r=>r.stage==="private_evidence_needs_review").length;
  console.log(JSON.stringify({engine:dailyRuleBook.current,rules:Object.keys(dailyRules).length,
    families:new Set(rows.map(r=>r.family)).size,cohorts:rows.length,
    registered:rows.filter(r=>r.registeredAt).length,needsReview,
    approved:dailyRuleBook.rows.reduce((n,d)=>n+(d.action==="approve"?1:-1),0),
    eligibleForReview:unspentReviews(rows),automaticPromotion:false,
    status:rows.map(({rule,scope,instrument,stage,enrolled,confirmed,train,validation,test})=>
      ({rule,scope,instrument,stage,enrolled,confirmed,train,validation,test,decision:trialDecision(rule,scope)?.action??null}))}));
  if(needsReview || action==="--register" && rows.some(r=>!r.registeredAt))process.exitCode=1;
}

if(action==="--status")await status();
else {
  const release=await acquirePublicationLock(root,"daily-rules");
  let failure;
  try {
    if(action==="--register") {
      await registerDailyTrials(root);
      await status();
    } else {
      const [rule,scope,review,acknowledgment]=rest;
      if(action==="--approve" && !unspentReviews(await monitoredTrials(root)).some(r=>
        r.rule===rule && r.scope===scope && r.sha256===review))
        throw Error("This scope has no unspent review with complete evidence");
      console.log(JSON.stringify(await recordRuleDecision(root,action==="--approve"?"approve":"retire",
        rule as DailyRule,scope as Instrument,review,acknowledgment)));
    }
  } catch(error){failure={error};throw error;}
  finally{await finishPublicationLock(release,failure);}
}
