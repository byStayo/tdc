import {inspectionDetail, type dailyRuleStatus} from "./daily-rule-status.ts";
import type {DailyIntakeGate} from "./daily-rule-board.ts";
import type {Snapshot} from "./types.ts";

type Source=ReturnType<typeof dailyRuleStatus>[number];
type Gate=DailyIntakeGate|"draft";
export type SourceGroup=Pick<Source,"rule"|"scope"|"family"|"provider"|"target"|"state"|"comparisons"> & {
  checks:readonly {instrument:Source["scope"];gate:Gate}[];
};

export const gapSteps={
  missing:"Required readings absent",overlap:"Analyst ranges overlap",predates:"Source predates registration",
  calendar:"Waiting for the required date",review:"Check source timing or coverage",unverified:"Recheck the original",
  unregistered:"Registration needed",registered:"Awaiting the morning check",needs_witness:"Verify before the opening",
  missed:"Opening missed",closed:"Study closed",retired:"Rule retired",approved:"Awaiting an approved reading",
  voting:"Already voting",ready:"Study ready for review",
} as const;
type Reason=keyof typeof gapSteps;
type Line={reason:Reason;provider:string;family:Source["family"];count:number;market:number;funds:string[];inputs:string[]};

// Count individual ETF comparisons once. One missing source can also hold
// all four market comparisons. Repeated requirements are not new outages.
export function sourceBreakdown(snapshot:Snapshot,rows:readonly SourceGroup[],expected:number,entered:number) {
  const groups=new Map<string,Line>(),identities=new Set<string>(),missingIds=new Set<string>();
  let covered=0;
  for (const row of rows) {
    if(!row.checks.length || row.comparisons.length!==row.checks.length) throw Error("Incomplete comparison group");
    const detail=inspectionDetail(snapshot,row);
    for(const {instrument,gate} of row.checks){
      const identity=[row.family,row.scope,instrument].join("/");
      if(identities.has(identity) || !row.comparisons.includes(instrument))
        throw Error("Repeated or misassigned comparison");
      identities.add(identity);
      if(gate==="draft" || gate==="witnessed" || gate==="admitted" || gate==="settling"){covered++;continue;}
      const reason:Reason=gate==="review" && detail.overlap?"overlap":gate;
      if(!Object.hasOwn(gapSteps,reason))throw Error("Unknown intake gate");
      const missing=reason==="missing"?detail.absent:[];
      if(reason==="missing" && !missing.length)throw Error("Missing source has no required readings");
      // Attribute a joint comparison only to the missing leg when the
      // evidence identifies it. A valid FX fixing is not a missing close.
      const provider=row.rule==="bond-currency" && missing.length
        ? missing.every(id=>id.startsWith("fx-"))?"ECB"
          : missing.length===1 && missing[0]==="tlt-nasdaq-closing-auctions"?"Market History":row.provider
        : row.provider;
      const key=JSON.stringify([reason,provider,row.family]);
      const line:Line=groups.get(key)??{reason,provider,family:row.family,count:0,market:0,funds:[],inputs:[]};
      line.count++;
      if(row.scope==="MARKET")line.market++;
      else line.funds.push(instrument);
      for(const id of missing){
        missingIds.add(id);
        if(!line.inputs.includes(id))line.inputs.push(id);
      }
      groups.set(key,line);
    }
  }
  const lines=Array.from(groups.values()).sort((a,b)=>b.count-a.count || a.provider.localeCompare(b.provider));
  const excluded=lines.reduce((n,g)=>n+g.count,0);
  if(identities.size!==expected || covered!==entered || excluded+covered!==expected)
    throw Error("Intake totals disagree");
  const missing=lines.filter(g=>g.reason==="missing").reduce((n,g)=>n+g.count,0);
  return {comparisons:expected,covered,excluded,missing,readings:missingIds.size,lines};
}
export type SourceBreakdown=ReturnType<typeof sourceBreakdown>;
