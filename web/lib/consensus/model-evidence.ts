import { outcomeKey, outcomeWindowSessions, SESSION_HORIZONS } from "./evaluation.ts";
import { availableExchangeSessions, exchangeSession, EXCHANGE_CALENDAR, REVIEWED_EXCHANGE_THROUGH } from "./exchange-calendar.ts";
import { permitsModelInputs } from "./model.ts";
import { validateOutcomeIndex } from "./outcome-ledger.ts";
import { RANGE_FUNDS, rangeInstant, type RangeFund } from "./regular-session-range.ts";
import { HORIZONS, type Horizon, type Snapshot } from "./types.ts";

type ClosedWindow = {
  horizon: Horizon;
  entry: string;
  exit: string;
  finalEdition: string;
  issuedAt: string;
  editions: number;
  funds: {
    instrument: RangeFund;
    state: "eligible" | "earlier_engine" | "restricted" | "missing";
    // A later published edition may still be waiting for its price. Never
    // imply that it was the edition that supplied the model observation.
    selected: string | null;
  }[];
};

/** Explain the evaluation using public identities only. This performs no fit,
 * reads no results and never requests a reserved label. The second selection
 * assumes every elapsed window was approved, including superseding editions. */
export function evaluatedEvidence(history:Snapshot[], identities:unknown, engine:string, asOf:string) {
  validateOutcomeIndex(identities);
  if (!rangeInstant(asOf) || !history.length || !/^consensus-rules-\d+\.\d+\.\d+$/.test(engine) ||
      new Set(history.map(s=>s.id)).size!==history.length ||
      history.some((s,i)=>!rangeInstant(s.issuedAt) || s.issuedAt>asOf || s.id!==s.issuedAt.replace(/[:.]/g,"-") ||
        (i>0 && history[i-1].issuedAt>=s.issuedAt)))
    throw Error("Model evidence requires an ordered, evaluated history");
  const approved=new Map(identities.map(r=>[outcomeKey(r),r.engineVersion]));
  const dates=availableExchangeSessions(EXCHANGE_CALENDAR.from,REVIEWED_EXCHANGE_THROUGH);
  const sessions: ClosedWindow[]=[];
  const result=HORIZONS.flatMap(horizon=>{
    const byOpen = new Map<string, ClosedWindow>();
    const windows=history.flatMap(issue=>{
      const datesForIssue=outcomeWindowSessions(issue.issuedAt,horizon,dates);
      const last=datesForIssue.at(-1);
      if (!last || exchangeSession(last)!.closeAt>asOf) return [];
      const entry=datesForIssue[0], earlier=byOpen.get(entry);
      byOpen.set(entry,{horizon,entry,exit:last,finalEdition:issue.id,issuedAt:issue.issuedAt,
        editions:(earlier?.editions ?? 0)+1,funds:[]});
      return [{issue,entry}];
    });
    sessions.push(...byOpen.values());
    return RANGE_FUNDS.map(instrument=>{
      let confirmed=0;
      const actual=new Map<string,Snapshot>(),complete=new Map<string,Snapshot>();
      for (const {issue,entry} of windows) {
        complete.set(entry,issue);
        const key=outcomeKey({snapshotId:issue.id,instrument,horizon});
        const version=approved.get(key);
        if (!version) continue;
        if (version!==issue.engineVersion) throw Error("Price evidence refers to a different rules version");
        approved.delete(key);
        confirmed++;
        actual.set(entry,issue);
      }
      const selected=[...actual.values()];
      const current=selected.filter(issue=>issue.engineVersion===engine);
      const allowed=(issue:Snapshot)=>permitsModelInputs(issue,instrument,horizon);
      let permitted=0;
      for(const [entry,row] of byOpen) {
        const issue=actual.get(entry);
        const state=!issue ? "missing" : issue.engineVersion!==engine ? "earlier_engine" :
          allowed(issue) ? "eligible" : "restricted";
        if(state==="eligible") permitted++;
        row.funds.push({instrument,state,selected:issue?.id ?? null});
      }
      const eligibleIfComplete=[...complete.values()].filter(issue=>issue.engineVersion===engine);
      return {instrument,horizon,elapsed:windows.length,confirmed,distinct:actual.size,current:current.length,
        permitted,fullPriceCount:eligibleIfComplete.filter(allowed).length,distinctIfComplete:complete.size,
        currentIfComplete:eligibleIfComplete.length};
    });
  });
  if (approved.size) throw Error("A settlement falls outside the elapsed archive");
  // Reveal the weekdays with no forecast separately. A date without an issue
  // has no price obligation and must never enlarge any model denominator.
  const closed=dates.filter(d=>exchangeSession(d)!.closeAt<=asOf);
  const first=outcomeWindowSessions(history[0].issuedAt,"daily",dates)[0];
  const start=first ? closed.indexOf(first) : -1;
  const noIssue: Pick<ClosedWindow,"entry"|"exit"|"horizon">[]=[];
  const issued=new Set(sessions.map(s=>s.horizon+"/"+s.entry));
  if(start>=0)for(const horizon of HORIZONS) {
    const width=SESSION_HORIZONS[horizon];
    for(let i=start;i+width<=closed.length;i++){
      const entry=closed[i], exit=closed[i+width-1];
      if(issued.has(horizon+"/"+entry))continue;
      // Do not bridge a gap in the reviewed exchange calendar.
      const window=outcomeWindowSessions(new Date(Date.parse(exchangeSession(entry)!.openAt)-1).toISOString(),horizon,dates);
      if(window.length===width && window[0]===entry && window.at(-1)===exit)
        noIssue.push({entry,exit,horizon});
    }
  }
  return {evidence:result,sessions,noIssue};
}

export function modelEvidence(history:Snapshot[], identities:unknown, engine:string, asOf:string) {
  return evaluatedEvidence(history,identities,engine,asOf).evidence;
}
