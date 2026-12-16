import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { exchangeSession } from "./exchange-calendar.ts";
import { FIRST_RATE_SOURCE } from "./firstrate.ts";
import { digest } from "./history.ts";
import { KIBOT_SUBSCRIBER_EOD_SOURCE } from "./kibot-eod-disclosure.ts";
import { MARKET_HISTORY_SOURCE } from "./market-history-settlement.ts";
import { MARKETPARQUET_SOURCE } from "./marketparquet.ts";
import { OPTION_PRESSURE_POLICY as policy, OPTION_PRESSURE_SHA } from "./option-pressure-policy.ts";
import { hasProfiles, profileId } from "./option-profile.ts";
import { verifyOptionOriginals } from "./option-profile-source.ts";
import { verifyPreopenWithMorningConfirmation } from "./preopen-receipt.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { createSecondaryStudy, type StudyPoint } from "./secondary-study.ts";
import type { StudyFund } from "./secondary-study-model.ts";
import { newYorkDate } from "./time.ts";
import type { Snapshot } from "./types.ts";

const eventId=(fund:StudyFund,day:string)=>"option-turnover:"+fund+":"+day;
const valid=(value:number)=>Number.isSafeInteger(value) && value>=-2 && value<=2;

export async function optionPressureInput(root:string,snapshot:Snapshot,session:string,registeredAt:string) {
  const clock=exchangeSession(session);
  if (!clock || Date.parse(clock.closeAt)-Date.parse(clock.openAt)!==390*60_000)
    return {reason:"calendar"} as const;
  if (!snapshot.signals.some(hasProfiles)) return {reason:"missing"} as const;
  if (!rangeInstant(registeredAt) || !rangeInstant(snapshot.issuedAt) || !rangeInstant(snapshot.cutoff) ||
      snapshot.cutoff>snapshot.issuedAt || snapshot.issuedAt>=clock.openAt ||
      priorRegularDay(clock.openAt)!==priorRegularDay(snapshot.cutoff)) return {reason:"clock"} as const;
  await verifyOptionOriginals(root,snapshot.signals,snapshot.cutoff);
  const observedThrough=snapshot.signals.find(hasProfiles)!.source.retrievedAt;
  if (observedThrough<=registeredAt) return {reason:"clock"} as const;
  const points=policy.instruments.map(instrument=>{
    const signal=snapshot.signals.find(s=>s.id===profileId(instrument))!;
    const [turnover,skew]=signal.metrics.map(m=>m.value);
    return {instrument,eventId:eventId(instrument,session),observedThrough,issuedAt:snapshot.issuedAt,
      candidate:3-turnover,control:3-skew,sourceSeal:digest({signal,cutoff:snapshot.cutoff,session})};
  });
  return {reason:null,points} as const;
}

async function witnessedPoints(root:string,session:string,edition:string,only:StudyFund|undefined,
  registeredAt:string):Promise<StudyPoint[]> {
  if (!/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(edition)) throw Error("Invalid option study edition");
  const bytes=await readFile(join(root,"public/consensus",edition+".json"));
  const proof=await verifyPreopenWithMorningConfirmation(root,session,edition,bytes,new Date().toISOString());
  if (newYorkDate(proof.observedAt)!==session) return [];
  const snapshot=JSON.parse(bytes.toString("utf8")) as Snapshot;
  const result=await optionPressureInput(root,snapshot,session,registeredAt);
  return result.reason!==null ? [] : result.points.filter(p=>!only || p.instrument===only)
    .map(p=>({...p, recordedAt:proof.observedAt}));
}

export const optionPressureStudy=createSecondaryStudy({
  directory:".consensus/private-option-turnover-study/v1",
  earliest:"2026-12-13T07:16:25.000Z",policy,policySha:OPTION_PRESSURE_SHA,
  requireNewRelease:true,disjointTests:true,readPoints:witnessedPoints,
  validFeature:e=>e.id===eventId(e.fund,e.session) && valid(e.control) && valid(e.candidate),
  granted:(fund,source)=>source===MARKETPARQUET_SOURCE || source===KIBOT_SUBSCRIBER_EOD_SOURCE ||
    (fund==="TLT" ? source===MARKET_HISTORY_SOURCE : source===FIRST_RATE_SOURCE),
});
