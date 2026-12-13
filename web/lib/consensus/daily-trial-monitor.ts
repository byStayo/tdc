import {lstat,readdir} from "node:fs/promises";
import {dirname,join} from "node:path";
import {dailyRuleBook,type RuleBook} from "./daily-rule-book.ts";
import {dailyRules,ruleFunds,type DailyRule} from "./daily-rule-protocol.ts";
import {trialReviews,type TrialRow} from "./daily-rule-review.ts";
import {dailyRuleTrials} from "./daily-rule-trials.ts";
import {dailyTrialReadiness} from "./study-readiness.ts";
import type {Instrument} from "./types.ts";

// A witness must refer to an event and an admission must refer to both.
// An unwitnessed event is possible at the bell. Do not give it credit, try
// to repair it, or open any file to find a missing parent.
async function names(directory:string) {
  try {
    if(!(await lstat(directory)).isDirectory())throw Error("Unexpected evidence directory");
    const entries=await readdir(directory,{withFileTypes:true});
    if(entries.some(e=>!e.isFile() || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/.test(e.name)))
      throw Error("Unexpected study file");
    return new Set(entries.map(e=>e.name));
  }catch(error){
    if((error as NodeJS.ErrnoException).code==="ENOENT")return new Set<string>();
    throw error;
  }
}

export async function completeTrialLinks(root:string,rule:DailyRule,fund:TrialRow["instrument"]){
  const entry=dailyRuleTrials.find(t=>t.rule===rule);
  if(!entry || !ruleFunds(rule).includes(fund))return false;
  const dir=join(root,dirname(entry.study.registrationPath),fund);
  try{
    // Read children first so a concurrent, append-only enrollment remains valid.
    const admissions=await names(join(dir,"admissions"));
    const witnesses=await names(join(dir,"witnesses"));
    const events=await names(join(dir,"events"));
    return [...admissions].every(name=>witnesses.has(name)) && [...witnesses].every(name=>events.has(name));
  }catch{return false;}
}

export async function monitoredTrials(root:string):Promise<TrialRow[]>{
  const rows=await dailyTrialReadiness(root);
  return Promise.all(rows.map(async row=>{
    if(await completeTrialLinks(root,row.rule,row.instrument))return row;
    return {...row,stage:"private_evidence_needs_review",reviewCandidate:null,
      train:null,validation:null,test:null,enrolled:null,confirmed:null,remaining:null,
      blockers:["Check earlier event, witness and admission records for this ETF."]};
  }));
}

// The as-issued engine can predate a subsequent decision. Owner review is
// based on today's whole book. A retired family and scope cannot try again.
export function trialDecision(rule:DailyRule,scope:Instrument,book:RuleBook=dailyRuleBook) {
  return book.rows.filter(d=>dailyRules[d.rule].family===dailyRules[rule].family && d.scope===scope).at(-1);
}
export function unspentReviews(rows:readonly TrialRow[],book:RuleBook=dailyRuleBook){
  return trialReviews(rows).filter(r=>r.sha256 && !trialDecision(r.rule,r.scope,book));
}
