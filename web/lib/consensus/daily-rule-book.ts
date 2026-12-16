import records from "./daily-rule-releases.json" with {type:"json"};
import {dailyRules,dailyRuleHashes,ruleFunds,type DailyRule} from "./daily-rule-protocol.ts";
import {ENGINE_VERSION as original} from "./engines/v2.ts";
import {INSTRUMENTS,type Instrument} from "./types.ts";

// Public decisions disclose the reviewed definition and commitments only.
// The operator's receipts and independent fund results stay on the publishing host.
export type DailyRuleDecision = Readonly<{
  version:string;previous:string;decidedAt:string;action:"approve"|"retire";rule:DailyRule;scope:Instrument;
  policySha256:string;reviewSha256:string;authorizationSha256:string;
}>;
const sha=(s:string)=>typeof s==="string" && /^[a-f0-9]{64}$/.test(s) && !/^0+$/.test(s);
export const nextRuleVersion=(sequence:number)=>"consensus-rules-3."+sequence+".0";
export const validRuleScope=(rule:DailyRule,scope:Instrument)=>
  Object.hasOwn(dailyRules,rule) && INSTRUMENTS.includes(scope) &&
  (scope==="MARKET"?dailyRules[rule].scope==="market":
    dailyRules[rule].scope!=="market" && ruleFunds(rule).includes(scope));
const fields="action,authorizationSha256,decidedAt,policySha256,previous,reviewSha256,rule,scope,version";

export function readRuleBook(input:unknown) {
  if(!Array.isArray(input))throw Error("Invalid daily rule decisions");
  const versions=new Map<string,ReadonlyArray<DailyRuleDecision>>();
  const active=new Map<string,DailyRuleDecision>();
  const consumed=new Set<string>(), approvals=new Set<string>(), receipts=new Set<string>();
  const rows:DailyRuleDecision[]=[];
  let current:string=original, lastAt="";
  for(const data of input){
    const d=data as DailyRuleDecision;
    if(!d || Object.keys(d).sort().join()!==fields || !validRuleScope(d.rule,d.scope) ||
       d.version!==nextRuleVersion(rows.length+1) || d.previous!==current ||
       (d.action!=="approve" && d.action!=="retire") || !sha(d.reviewSha256) || !sha(d.authorizationSha256) ||
       receipts.has(d.authorizationSha256) || d.policySha256!==dailyRuleHashes[d.rule] ||
       typeof d.decidedAt!=="string" || !(d.decidedAt>lastAt) || !Number.isFinite(Date.parse(d.decidedAt)) ||
       new Date(d.decidedAt).toISOString()!==d.decidedAt)throw Error("Invalid daily rule release sequence");
    const key=dailyRules[d.rule].family+"/"+d.scope;
    const item=Object.freeze({...d});
    if(d.action==="approve") {
      if(consumed.has(key) || approvals.has(d.reviewSha256))throw Error("Repeated daily rule attempt");
      consumed.add(key);
      approvals.add(d.reviewSha256);
      active.set(key,item);
    } else {
      const past=active.get(key);
      if(!past || past.rule!==d.rule || past.reviewSha256!==d.reviewSha256)throw Error("Cannot retire an inactive or different rule");
      active.delete(key);
    }
    current=item.version;
    lastAt=item.decidedAt;
    receipts.add(d.authorizationSha256);
    rows.push(item);
    versions.set(current,Object.freeze([...active.values()]));
  }
  return Object.freeze({
    current, rows:Object.freeze(rows),
    includes:(version:string)=>versions.has(version),
    forVersion:(version:string,cutoff:string,issuedAt=cutoff)=>{
      const grants=versions.get(version);
      const index=rows.findIndex(d=>d.version===version);
      const release=rows[index],next=rows[index+1];
      if(!grants || !release || !Number.isFinite(Date.parse(cutoff)) ||
          new Date(cutoff).toISOString()!==cutoff || cutoff<release.decidedAt ||
          !Number.isFinite(Date.parse(issuedAt)) || new Date(issuedAt).toISOString()!==issuedAt ||
          issuedAt<cutoff || (next && issuedAt>=next.decidedAt))
        throw Error("Unapproved daily engine version, premature cutoff or superseded issue");
      return grants;
    },
  });
}

export const dailyRuleBook=readRuleBook(records);
export type RuleBook=typeof dailyRuleBook;
