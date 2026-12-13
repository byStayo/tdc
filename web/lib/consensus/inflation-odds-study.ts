import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CORE_ODDS, dayMs, isClock, lastOddsSession } from "./event-odds.ts";
import { replayEventOdds } from "./event-odds-source.ts";
import { exchangeSession, hasReviewedCalendar } from "./exchange-calendar.ts";
import { FIRST_RATE_SOURCE } from "./firstrate-technicals.ts";
import { digest } from "./history.ts";
import { INFLATION_ODDS_POLICY } from "./inflation-odds-study-policy.ts";
import { KIBOT_SUBSCRIBER_EOD_SOURCE } from "./kibot-eod-disclosure.ts";
import { MARKETPARQUET_SOURCE } from "./marketparquet.ts";
import { verifyPreopenWithMorningConfirmation } from "./preopen-receipt.ts";
import { createSecondaryStudy, type StudyPoint } from "./secondary-study.ts";
import { newYorkDate } from "./time.ts";
import type { Snapshot } from "./types.ts";

const eventId = (session:string) => "core-cpi-acceleration:SPY:"+session;

/** Shared with the read-only board. A match here grants no enrollment.
 * Disjoint quote windows prevent one snapshot counting on two sessions. */
export async function inflationOddsInput(root:string, snapshot:Snapshot, session:string, registeredAt:string) {
  const c=hasReviewedCalendar(session) && exchangeSession(session);
  if (!c || Date.parse(c.closeAt)-Date.parse(c.openAt)!==390*60000) return {reason:"calendar"} as const;
  const signal=snapshot.signals.find(s=>s.id===CORE_ODDS);
  if (!signal || signal.status!=="available" || signal.eventOdds?.method!=="pmp-core-price-v1")
    return {reason:"missing"} as const;
  const prior=exchangeSession(lastOddsSession(c.openAt));
  const observedThrough=signal.source.observedAt;
  if (signal.eventOdds.anchor.nextRelease<=c.closeAt) return {reason:"release"} as const;
  if (!prior || !observedThrough || !isClock(registeredAt) || !isClock(observedThrough) ||
      observedThrough<=registeredAt || observedThrough<=prior.closeAt || observedThrough>snapshot.cutoff ||
      snapshot.cutoff>snapshot.issuedAt || snapshot.issuedAt>=c.openAt ||
      Date.parse(c.openAt)-Date.parse(observedThrough)>=dayMs)
    return {reason:"clock"} as const;
  const info=await replayEventOdds(root,snapshot,signal);
  if (info.method!=="pmp-core-price-v1") throw Error("Unexpected inflation odds contract");
  return {reason:null, eventId:eventId(session), observedThrough,
    control:info.anchor.threshold, candidate:50-100*info.probability,
    sourceSeal:digest({session, signal, cutoff:snapshot.cutoff})} as const;
}

async function witnessedPair(root:string,session:string,edition:string,registeredAt:string):Promise<StudyPoint[]> {
  if (!/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(edition)) throw Error("Invalid inflation study edition");
  const bytes=await readFile(join(root,"public/consensus",edition+".json"));
  const witness=await verifyPreopenWithMorningConfirmation(root,session,edition,bytes,new Date().toISOString());
  if (newYorkDate(witness.observedAt)!==session) return [];
  const snapshot=JSON.parse(bytes.toString("utf8")) as Snapshot;
  const row=await inflationOddsInput(root,snapshot,session,registeredAt);
  if (row.reason!==null) return [];
  return [{instrument:"SPY", eventId:row.eventId, issuedAt:snapshot.issuedAt, recordedAt:witness.observedAt,
    sourceSeal:row.sourceSeal, control:row.control, candidate:row.candidate, observedThrough:row.observedThrough}];
}

export const inflationOddsStudy=createSecondaryStudy({
  directory:".consensus/private-inflation-odds-study/v1",
  earliest:"2026-12-13T04:12:12.000Z",
  policy:INFLATION_ODDS_POLICY,
  policySha:"1e2804c74d4067c746769314497cbcd41fef3ee87f2b2976ec2f0067c4804f5b",
  requireNewRelease:true,
  disjointTests:true,
  readPoints:(root,session,edition,fund,registeredAt)=>
    fund===undefined || fund==="SPY" ? witnessedPair(root,session,edition,registeredAt) : Promise.resolve([]),
  validFeature:e=>e.fund==="SPY" && e.id===eventId(e.session) && Math.abs(e.candidate)<=50 &&
    Math.abs(e.control)<=100 && Number.isSafeInteger(e.control*10),
  granted:(fund,source)=>fund==="SPY" && [FIRST_RATE_SOURCE,MARKETPARQUET_SOURCE,KIBOT_SUBSCRIBER_EOD_SOURCE].includes(source),
});
