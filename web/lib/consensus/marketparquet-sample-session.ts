/** Owner-only suitability check. Never feeds a settlement, model or publication. */
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {ETF_CASH_SOURCES, officialCashLocation, type CashDistribution} from "./corporate-adjustment.ts";
import {availableExchangeSessions, exchangeSession, EXCHANGE_CALENDAR} from "./exchange-calendar.ts";
import {evaluateOutcome} from "./evaluation.ts";
import {isFullKibotSession} from "./kibot.ts";
import {ETF_SYMBOLS, MARKETPARQUET_SOURCE, marketParquetEvidence, reconcileMarketParquet, type ReferenceBars, type MarketParquetDay} from "./marketparquet.ts";
import {validateOutcomeAvailability, type OutcomeAvailability} from "./outcome-availability.ts";
import {dailySessionOutcomes} from "./outcome-coverage-audit.ts";
import {rangeInstant} from "./regular-session-range.ts";
import type {Outcome, Snapshot} from "./types.ts";

type Fund = typeof ETF_SYMBOLS[number];
type Issuer = {symbol:Fund;source:string;responseUrl:string;capturedAt:string;sha256:string;cash:CashDistribution[];actionsSha256:string};
export type FreeLedger = {schemaVersion:1;capturedAt:string;bars:MarketParquetDay[];distributions:Issuer[]};
export type SampleEvaluation = {schemaVersion:1;source:string;through:string;evaluatedAt:string;engineVersion:string;
  trainingPerformed:false;outcomes:Outcome[];availability:OutcomeAvailability;inputs:{
    mode:"sample";sameRunSessions:string[];files:{session:string;sha256:string}[];issuers:{symbol:Fund;sha256:string}[]}};
export type Control = {open:number;close:number;cash:CashDistribution[];
  prior?:{session:string;open:number;close:number}};
type Boundary = "verified"|"unresolved"|"prior-session-missing";

// The one-day outcome begins after the payout. Establish the price basis
// across an ex-date separately, using the same two-day controls as the full
// reconciliation. Do not bridge a gap with a different sample run.
function verifyBoundaries(calendar:string[],sample:FreeLedger, report:SampleEvaluation,
  controls:Record<Fund,Control>, cash:Record<Fund,CashDistribution[]>) {
  const day=calendar.at(-1)!, prior=calendar.at(-2);
  const result=new Map<Fund,Boundary>();
  const actions={} as Record<Fund,CashDistribution[]>;
  for(const fund of ETF_SYMBOLS){
    actions[fund]=cash[fund].filter(a=>a.session===day);
    if(actions[fund].length)result.set(fund,"prior-session-missing");
  }
  if(!result.size||!prior)return result;
  const clock=exchangeSession(prior);
  if(!clock||!isFullKibotSession(clock.openAt,clock.closeAt) ||
    !report.inputs.sameRunSessions.includes(prior))return result;
  const left=sample.bars.at(-2);
  if(!left||left.session!==prior||left.sha256===sample.bars.at(-1)?.sha256||
    report.inputs.sameRunSessions.filter(s=>s===prior).length!==1 ||
    sample.bars.filter(b=>b.session===prior).length!==1 ||
    !isDeepStrictEqual(report.inputs.files.filter(f=>f.session===prior),[{session:prior,sha256:left.sha256}]))
    throw Error("Sample and prior distribution file differ");
  const days=[prior,day], pair=sample.bars.slice(-2),reference={} as ReferenceBars;
  // Validate both vendor records and apply the action once, to the earlier
  // share basis only. The current session's return is computed separately.
  marketParquetEvidence(days,pair,actions);
  for(const symbol of ETF_SYMBOLS){
    const {prior:base,open,close}=controls[symbol];
    reference[symbol]=[{session:day,open,close}];
    if(!base||!result.has(symbol))continue;
    if(base.session!==prior||base.close<=actions[symbol][0].amount)throw Error("Invalid prior cash reference");
    reference[symbol].unshift(base);
  }
  const checks=reconcileMarketParquet(days,pair,actions,reference,
    {openBps:3,closeBps:15},{requireDirection:true});
  for(const {symbol,boundaries} of checks.symbols)if(result.has(symbol)){
    if(boundaries.length!==1||boundaries[0].priorSession!==prior)throw Error("Unverified prior date");
    result.set(symbol,boundaries[0].status);
  }
  return result;
}

function cashHash(cash:CashDistribution[]) {
  const hash=createHash("sha256");
  for(const row of cash){
    const number=Buffer.alloc(8);
    number.writeDoubleBE(row.amount);
    hash.update(row.session,"ascii").update(number);
  }
  return hash.digest("hex");
}

export function compareSampleDay(day:string, issue:Snapshot, sample:FreeLedger, report:SampleEvaluation,
  controls:Record<Fund,Control>, now:string) {
  const clock=exchangeSession(day);
  if(!clock||!isFullKibotSession(clock.openAt,clock.closeAt)||!rangeInstant(now)||
      !rangeInstant(report.evaluatedAt)||!rangeInstant(sample.capturedAt)||report.evaluatedAt>now||
      report.evaluatedAt<sample.capturedAt||sample.capturedAt<=clock.closeAt||
      report.schemaVersion!==1||report.through!==day||report.engineVersion!==issue.engineVersion||
      report.source!==MARKETPARQUET_SOURCE||report.trainingPerformed!==false||
      report.inputs.mode!=="sample"||report.inputs.sameRunSessions.filter(d=>d===day).length!==1||
      sample.schemaVersion!==1||"licensedCapture" in sample||"expectedSessions" in sample||
      sample.bars.at(-1)?.session!==day||sample.bars.some(b=>"download" in b)||
      sample.distributions.length!==ETF_SYMBOLS.length)
    throw Error("Expected a private sample run ending on the completed full session");
  validateOutcomeAvailability(report.availability,report.outcomes,report.evaluatedAt);
  const file=sample.bars.at(-1)!;
  if(sample.bars.filter(b=>b.session===day).length!==1||
      !isDeepStrictEqual(report.inputs.files.filter(f=>f.session===day),[{session:day,sha256:file.sha256}]))
    throw Error("Sample and evaluated file differ");
  const calendar=availableExchangeSessions(EXCHANGE_CALENDAR.from,day);
  const cash={} as Record<Fund,CashDistribution[]>;
  for(const symbol of ETF_SYMBOLS){
    const action=sample.distributions.find(c=>c.symbol===symbol);
    if(!action||!rangeInstant(action.capturedAt)||action.capturedAt<=clock.closeAt||action.capturedAt>sample.capturedAt||
        !/^[0-9a-f]{64}$/.test(action.sha256)||action.source!==ETF_CASH_SOURCES[symbol]||
        !officialCashLocation(symbol,action.source,action.responseUrl)||cashHash(action.cash)!==action.actionsSha256||
        !isDeepStrictEqual(report.inputs.issuers.filter(q=>q.symbol===symbol),[{symbol,sha256:action.sha256}]))
      throw Error("Unverified sample issuer receipt for "+symbol);
    const through=(events:CashDistribution[])=>events.filter(e=>e.session<=day);
    cash[symbol]=through(action.cash);
    if(!cash[symbol].length||!isDeepStrictEqual(cash[symbol],through(controls[symbol].cash)))
      throw Error("Issuer cash history differs for "+symbol);
  }
  // Opening a position on the ex-date earns no distribution for that date.
  const prices=marketParquetEvidence(calendar,[file],cash);
  const outcomes=prices.map(p=>evaluateOutcome(issue,p,"daily",report.evaluatedAt));
  const saved=report.outcomes.filter(o=>o.snapshotId===issue.id&&o.horizon==="daily");
  if(outcomes.some(o=>o===null)||!isDeepStrictEqual(outcomes,saved))
    throw Error("Saved five-fund outcomes do not reproduce from this day's sample");
  const session=dailySessionOutcomes([issue],saved,day,issue.engineVersion,
    {asOf:report.evaluatedAt,ledgerObservedAt:report.evaluatedAt});
  const boundaries=verifyBoundaries(calendar,sample,report,controls,cash);
  const funds=session.funds.map(row=>{
    const symbol=row.instrument as Fund, ref=controls[symbol], bar=file.bars[symbol];
    if(![ref.open,ref.close].every(n=>Number.isFinite(n)&&n>0))throw Error("Invalid comparison for "+symbol);
    const openBps=Math.abs(bar.open/ref.open-1)*10000, closeBps=Math.abs(bar.close/ref.close-1)*10000;
    const sameDirection=Math.sign(bar.close-bar.open)===Math.sign(ref.close-ref.open);
    return {fund:symbol,eligible:row.inputEligible&&row.status==="resolved",decision:row.asIssuedCall,
      exDate:boundaries.has(symbol),boundary:boundaries.get(symbol)??null,openExact:ref.open===bar.open,closeExact:ref.close===bar.close,
      openBps:+openBps.toFixed(4),closeBps:+closeBps.toFixed(4),sameDirection,
      matched:openBps<=3&&closeBps<=15&&sameDirection};
  });
  return {scope:"private_sample_only",day,edition:issue.id,eligibleOutcomes:session.eligibleOutcomes,
    boundariesDue:boundaries.size,boundariesVerified:funds.filter(x=>x.boundary==="verified").length,
    matched:funds.filter(x=>x.matched).length,funds,settlements:0,modelVotes:0};
}
