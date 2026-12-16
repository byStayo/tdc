// Daily signed rules. Replay never reads a private file, current time or
// another edition. Prior versions and all non-daily calculations stay frozen.
import { dailyRuleBook, type RuleBook } from "../daily-rule-book.ts";
import { dailyPoint, dailyReleaseAfter, nextRuleTarget, type DailyPoint } from "../daily-rule-features.ts";
import { dailyRules } from "../daily-rule-protocol.ts";
import type { Horizon,Instrument,Signal,Snapshot } from "../types.ts";
import { applyScoringPolicy, calculateConsensus, effectiveStatus, MACRO_SERIES } from "./v2.ts";

const originalScore = (s:Signal) =>
  MACRO_SERIES.some(m => s.id==="fred-"+m.id && s.family===m.family) ||
  (s.family==="institutions" && /^cftc-(124603|209742|239742|13874A|020601|043602)-(asset|leveraged)$/.test(s.id));

export function dailyPolicy(s:Snapshot, book:RuleBook=dailyRuleBook):Snapshot {
  book.forVersion(s.engineVersion,s.cutoff,s.issuedAt);
  const base=applyScoringPolicy(s);
  // All candidate families keep their original non-voting data. Reject
  // supplied scores that did not originate in the frozen normalization.
  if(base.signals.some(row=>Object.values(row.scores).some(x=>x!==null) && !originalScore(row)))
    throw Error("Unauthorized score on a raw daily-rule input");
  return {...base,engineVersion:s.engineVersion};
}

export function issuedDailyPoints(snapshot:Snapshot, instrument:Instrument,book:RuleBook=dailyRuleBook) {
  const approvals=book.forVersion(snapshot.engineVersion,snapshot.cutoff,snapshot.issuedAt);
  const target=nextRuleTarget(snapshot.issuedAt);
  if(!target)return [];
  const output:DailyPoint[]=[];
  for (const approval of approvals) {
    if (approval.scope!==instrument)continue;
    const p=dailyPoint(snapshot,approval.rule,instrument,target);
    if(!p || !dailyReleaseAfter(snapshot,p,approval.decidedAt))continue;
    const anchor=snapshot.signals.find(s=>s.id===p.anchor);
    if(!anchor || !anchor.instruments.includes(instrument) ||
       anchor.family!==dailyRules[p.rule].family || anchor.scores.daily!==null ||
       effectiveStatus(anchor,snapshot.cutoff)!=="available" || !anchor.source.sha256)
      throw Error("A qualified rule is missing its scoped public evidence");
    if(output.some(row=>dailyRules[row.rule].family===anchor.family))
      throw Error("A family can supply only one daily rule per scope");
    output.push(p);
  }
  return output;
}

// Never mutate stored records. The original anchor can be published with
// multiple scopes but only this view receives the reviewed daily contribution.
export function projectedSignals(snapshot:Snapshot,instrument:Instrument,horizon:Horizon,book:RuleBook=dailyRuleBook):Signal[] {
  const points=horizon==="daily"?issuedDailyPoints(snapshot,instrument,book):[];
  if(!points.length)return snapshot.signals;
  const votes=new Map(points.map(p=>[p.anchor,p.candidate]));
  return snapshot.signals.map(s=>{
    const vote=votes.get(s.id);
    return vote===undefined?s:{...s,directionalInstruments:[instrument],scores:{...s.scores,daily:vote}};
  });
}

export function dailyConsensus(snapshot:Snapshot,instrument:Instrument,horizon:Horizon,book:RuleBook=dailyRuleBook) {
  const canonical=dailyPolicy(snapshot,book);
  if (JSON.stringify(snapshot.signals)!==JSON.stringify(canonical.signals))
    throw Error("Daily votes require the original normalized signals");
  return calculateConsensus(projectedSignals(snapshot,instrument,horizon,book),instrument,horizon,snapshot.cutoff);
}
