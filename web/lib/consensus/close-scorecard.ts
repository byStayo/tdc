import {isDeepStrictEqual} from "node:util";
import {openingPanel,openingPanelVersion} from "./opening-panel.ts";
import {panelBalance, type PanelScore} from "./directional-panel.ts";
import {asIssuedOutcomeCall} from "./evaluation.ts";
import {exchangeSession, availableExchangeSessions, EXCHANGE_CALENDAR, REVIEWED_EXCHANGE_THROUGH} from "./exchange-calendar.ts";
import {ENGINE_VERSION, FAMILIES} from "./registry.ts";
import {isFullKibotSession} from "./kibot.ts";
import {permitsModelInputs} from "./model.ts";
import {familyTrainingPrefix} from "./prospective-family-outcomes.ts";
import {validateOutcomeIndex} from "./outcome-ledger.ts";
import {latestDailyEditions} from "./outcome-coverage-audit.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {ETF_SYMBOLS} from "./marketparquet.ts";
import type {EvaluationReservation} from "./learning-audit.ts";
import type {ClosingCheck} from "./closing-checks.ts";
import type {verifiedPrivateSession} from "./kibot-verified-session.ts";
import type {Snapshot} from "./types.ts";

export const scorecardMethod="witnessed-daily-close-v1";
const first="2026-11-19";
type Replayed=Awaited<ReturnType<typeof verifiedPrivateSession>>;
type Fund=typeof ETF_SYMBOLS[number];
type Proof={observedAt:string; check?:ClosingCheck};
type Day={session:string;edition:Snapshot};
export type ScorecardInputs={
  asOf:string; snapshots:Snapshot[]; reservations:EvaluationReservation[];
  checkedDates:string[];
  witness:(day:Day)=>Promise<Proof|null>;
  replay:(day:Day)=>Promise<Replayed>;
};

function requireClose(ok:unknown,detail:string):asserts ok{
  if(!ok)throw Error("Private closing comparison withheld. "+detail);
}

export function readingResult(score:PanelScore, actual:"up"|"flat"|"down"|null) {
  if(score===null)return "missing";
  if(score===0)return "neutral";
  if(!actual)return "pending";
  return (score>0)===(actual==="up")?"match":"miss";
}

// Snapshot selection and calls must be complete for ALL requested dates before
// the first original is read. One reserved fund vetoes the entire private read.
async function prepare(inputs:ScorecardInputs){
  const {asOf,snapshots,reservations,checkedDates}=inputs;
  requireClose(rangeInstant(asOf) && snapshots.length && snapshots.every((s,i)=>
    rangeInstant(s.issuedAt) && s.id===s.issuedAt.replace(/[:.]/g,"-") && s.issuedAt<=asOf &&
    (i===0 || s.issuedAt>snapshots[i-1].issuedAt)),"Expected ordered, verified editions.");
  requireClose(new Set(checkedDates).size===checkedDates.length,"Repeated closing receipt.");
  const calendar=availableExchangeSessions(EXCHANGE_CALENDAR.from,REVIEWED_EXCHANGE_THROUGH);
  const editions=latestDailyEditions(snapshots,calendar);
  const selected=new Map<string,Proof>();
  for (const session of calendar.slice().reverse()) {
    const edition=editions.get(session),clock=exchangeSession(session)!;
    if(session<first || clock.closeAt>=asOf || !isFullKibotSession(clock.openAt,clock.closeAt) || !edition)continue;
    const checked=checkedDates.includes(session);
    if(!checked && selected.size)continue;
    const witness=await inputs.witness({session,edition});
    if(!witness && !checked)continue;
    requireClose(witness && !!witness.check===checked && rangeInstant(witness.observedAt) &&
      witness.observedAt>=edition.issuedAt && witness.observedAt<clock.openAt,
      "Missing or inconsistent witness on "+session);
    selected.set(session,witness);
  }
  requireClose(selected.size && checkedDates.every(s=>selected.has(s)),"No eligible window for a closing receipt.");
  return [...selected].map(([session,witness])=>{
    const edition=editions.get(session)!;
    const {openAt,closeAt}=exchangeSession(session)!;
    requireClose(edition.origin==="prospective" && edition.engineVersion===ENGINE_VERSION &&
      rangeInstant(edition.cutoff) && edition.cutoff<=edition.issuedAt && edition.issuedAt<openAt,
      "Ineligible edition on "+session);
    const checked=witness.check;
    if(checked)requireClose(rangeInstant(checked.checkedAt) && closeAt<=checked.checkedAt && checked.checkedAt<=asOf &&
      isDeepStrictEqual(checked.verified,ETF_SYMBOLS.filter(f=>checked.verified.includes(f))) &&
      isDeepStrictEqual(checked.eligible,checked.verified),"Unverified fund eligibility on "+session);
    const plans=ETF_SYMBOLS.map(fund=>{
      requireClose(permitsModelInputs(edition,fund,"daily") &&
        familyTrainingPrefix(snapshots,reservations,fund,edition.issuedAt,asOf)==="training_prefix",
        "Input permissions or protected evaluation window on "+session);
      const readings=openingPanel(edition,fund,openAt);
      const balance=panelBalance(readings);
      const call=asIssuedOutcomeCall(edition,fund,"daily").call;
      return {fund,call,balance,readings:readings.map(({id,kind,score,rule})=>({id,kind,score,rule}))};
    });
    return {session,edition,openAt,closeAt,witness,plans};
  });
}

function attachOutcome(report:Replayed|undefined, fund:Fund, call:string, verified:Fund[]) {
  const row=report?.funds.find(f=>f.instrument===fund);
  if(!verified.includes(fund)){
    requireClose(!report || (row && row.status==="awaiting_approved_prices" && row.inputEligible &&
      row.actualDirection===null && row.returnPct===null && row.directionCorrect===null && row.asIssuedCall===call),
      "Unexpected pending row for "+fund);
    return {actual:null,publishedMatch:null};
  }
  requireClose(row?.status==="resolved" && row.inputEligible && row.asIssuedCall===call &&
    typeof row.returnPct==="number" && Number.isFinite(row.returnPct) && row.returnPct > -100,
    "Missing private proof for "+fund);
  const actual=row.returnPct>0?"up" as const:row.returnPct<0?"down" as const:"flat" as const;
  const publishedMatch=call==="withheld"?null:call===actual;
  requireClose(row.actualDirection===actual && row.directionCorrect===publishedMatch,"Conflicting close for "+fund);
  return {actual,publishedMatch};
}

type CheckedDay=Awaited<ReturnType<typeof prepare>>[number];
async function replayDay(inputs:ScorecardInputs,{session,edition,openAt,closeAt,witness,plans:funds}:CheckedDay){
    const {check}=witness,verified=check?.verified??[];
    const report=check?await inputs.replay({session,edition}):undefined;
    requireClose(!check || (report && report.session===session && report.edition===edition.id &&
      report.openAt===openAt && report.closeAt===closeAt && report.asOf===inputs.asOf &&
      report.ledgerObservedAt===inputs.asOf && report.eligibleOutcomes===verified.length &&
      isDeepStrictEqual(report.funds.map(f=>f.instrument),[...ETF_SYMBOLS])),
      "Private proof differs from the selected date or edition on "+session);
    const rows=funds.map(({fund,call,balance,readings})=>{
      const {actual,publishedMatch}=attachOutcome(report,fund,call,verified);
      const cells=readings.map(m=>({...m,result:readingResult(m.score,actual)}));
      const matches=cells.filter(c=>c.result==="match").length;
      const paired=matches+cells.filter(c=>c.result==="miss").length;
      return {fund,actual,call,publishedMatch,balance,matches,paired,baseline:actual==="up"?paired:0,cells};
    });
    return {session,edition:edition.id,issuedAt:edition.issuedAt,observedAt:witness.observedAt,
      openAt,closeAt,checkedAt:check?.checkedAt??null,verified:verified.length,rows};
}

export async function privateScorecard(inputs:ScorecardInputs) {
  const plans=await prepare(inputs);
  const dates:Awaited<ReturnType<typeof replayDay>>[]=[];
  for(const plan of plans)dates.push(await replayDay(inputs,plan));
  const families=FAMILIES.map(({id,label})=>{
    const active=dates.flatMap(d=>d.rows.flatMap(f=>{
      const cell=f.cells.find(c=>c.id===id)!;
      return cell.result==="match"||cell.result==="miss"?[{correct:cell.result==="match",up:f.actual==="up"}]:[];
    }));
    return {id,label,paired:active.length,matches:active.filter(a=>a.correct).length,baseline:active.filter(a=>a.up).length};
  });
  return {method:scorecardMethod,scope:"private_training_prefix" as const,panel:openingPanelVersion(dates.map(d=>d.session).sort().at(-1)??""),
    asOf:inputs.asOf,verified:dates.reduce((sum,d)=>d.verified+sum,0),dates,families};
}
type Study=Awaited<ReturnType<typeof privateScorecard>>;
export type PrivateScorecard=Study & {
  openingComparisons?:{session:string;recordedAt:string|null;rows:ReturnType<typeof import("./opening-balance.ts").matchOpeningRecord>}[];
  settlements?:{session:string;settled:Fund[]}[]};

// Identities only. This link to the separate public ledger cannot supply
// missing movements, edit the original comparison or add trials to its scores.
export function withPublishedDays(report:Study,index:unknown):PrivateScorecard {
  validateOutcomeIndex(index);
  const settlements=report.dates.map(d=>{
    const matches=index.filter(r=>r.snapshotId===d.edition && r.horizon==="daily");
    if(matches.some(r=>r.engineVersion!==ENGINE_VERSION))throw Error("Wrong settlement engine");
    const settled=d.rows.filter(r=>matches.some(m=>m.instrument===r.fund)).map(r=>r.fund);
    if(settled.length!==matches.length)throw Error("Inconsistent settlement identities");
    return {session:d.session,settled};
  });
  return {...report,settlements};
}
