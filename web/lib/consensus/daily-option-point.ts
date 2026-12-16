import {publicDate} from "../public-normalization.ts";
import {allFunds,equities,type RuleFund} from "./daily-rule-protocol.ts";
import {effectiveStatus} from "./engines/v2.ts";
import {exchangeSession,exchangeSessions,hasReviewedCalendarRange} from "./exchange-calendar.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {newYorkDate} from "./time.ts";
import type {Instrument,Signal,Snapshot} from "./types.ts";

// This identifies a trial composite. It is never the id of an ETF signal,
// an incomplete chain placeholder or a source of votes for the market.
export const optionMarketAnchor = "daily-option-equity-breadth";
const profileId = (fund:RuleFund) => "etf-option-profile-"+fund.toLowerCase();
const labels = [
  "Put share of volume less put share of open interest at the prior close",
  "Put versus call implied volatility relative to 30-day volatility",
  "30-day relative to 90-day implied volatility",
];
const sign = (value:number):-1|0|1 => value>0 ? 1 : value<0 ? -1 : 0;
const full = (s:ReturnType<typeof exchangeSession>) => !!s && Date.parse(s.closeAt)-Date.parse(s.openAt)===390*60_000;

type OptionInput = {sourceDate:string;observedThrough:string;anchor:string;inputs:string[];candidate:-1|0|1};

function validProfile(row:Signal,fund:RuleFund,date:string,cutoff:string,asOf:string) {
  const {source,series,metrics,scores} = row;
  if (row.family!=="options" || row.status!=="available" || row.collectionNote!==undefined ||
      row.failureKind!==undefined || "reason" in row || row.staleAfterDays!==5 || row.unit!=="of 5" ||
      !Array.isArray(row.instruments) || row.instruments.length!==1 || row.instruments[0]!==fund ||
      !Array.isArray(row.directionalInstruments) || row.directionalInstruments.length ||
      scores?.daily!==null || scores.weekly!==null || scores.monthly!==null ||
      source?.name!=="SentiSense · ETF option history" || source.url!=="https://sentisense.ai/docs/api/options/" ||
      source.frequency!=="daily after the close" || source.observedAt!==date || source.releasedAt!==null ||
      source.vintageAt!==undefined || source.approvedAt!==undefined ||
      typeof source.sha256!=="string" || !/^[0-9a-f]{64}$/.test(source.sha256) || /^0+$/.test(source.sha256) ||
      !rangeInstant(source.retrievedAt) || source.retrievedAt>cutoff || newYorkDate(source.retrievedAt)<=date ||
      effectiveStatus(row,cutoff)!=="available" || effectiveStatus(row,asOf)!=="available") return false;
  return Array.isArray(metrics) && metrics.length===labels.length && labels.every((label,i) => {
    const m = metrics[i];
    return m?.label===label && m.date===date && m.unit==="of 5" && Object.keys(m).length===4 &&
      Number.isSafeInteger(m.value) && m.value>=1 && m.value<=5;
  }) && Array.isArray(series) && series.length===1 && series[0]?.date===date &&
    series[0].value===metrics[0].value && Object.keys(series[0]).length===2;
}

/** Extract the public bands only. Enrollment separately replays the complete
 * original five-fund packet. The equity composite never counts TLT. */
export function optionDailyInput(snapshot:Snapshot,scope:Instrument,priorSession:string,targetOpenAt:string):OptionInput|null {
  if (snapshot.schemaVersion!==1 || snapshot.origin!=="prospective" ||
      (scope!=="MARKET" && !allFunds.includes(scope)) || !rangeInstant(snapshot.cutoff) ||
      !rangeInstant(snapshot.issuedAt) || !rangeInstant(targetOpenAt) || !publicDate(targetOpenAt) || snapshot.cutoff>snapshot.issuedAt ||
      snapshot.issuedAt>=targetOpenAt || typeof priorSession!=="string" || publicDate(priorSession)!==priorSession ||
      !Array.isArray(snapshot.signals) || !Array.isArray(snapshot.collectionErrors)) return null;
  const targetSession = newYorkDate(targetOpenAt);
  if (!hasReviewedCalendarRange(priorSession,targetSession)) return null;
  const prior = exchangeSession(priorSession), target = exchangeSession(targetSession);
  if (!prior || !target || target.openAt!==targetOpenAt || prior.closeAt>snapshot.cutoff ||
      !full(prior) || !full(target) || exchangeSessions(priorSession,targetSession).length!==2) return null;

  const asOf = new Date(Date.parse(targetOpenAt)-1).toISOString();
  const funds = scope==="MARKET" ? equities : [scope];
  const inputs:string[] = [];
  let packet:Signal["source"]|undefined, net = 0;
  if (scope==="MARKET" && snapshot.signals.some(s=>s?.id===optionMarketAnchor)) return null;
  for (const fund of funds) {
    const id = profileId(fund);
    const rows = snapshot.signals.filter(s=>s?.id===id);
    if (rows.length!==1 || snapshot.collectionErrors.some(e=>typeof e!=="string" || e.startsWith(id+":")) ||
        !validProfile(rows[0],fund,priorSession,snapshot.cutoff,asOf)) return null;
    const row = rows[0];
    if (packet && (packet.sha256!==row.source.sha256 || packet.retrievedAt!==row.source.retrievedAt ||
        packet.attribution!==row.source.attribution || packet.usage!==row.source.usage)) return null;
    packet = row.source;
    inputs.push(id);
    // Only a verified middle quintile contributes zero.
    net += sign(3-row.metrics[0].value);
  }
  if (!packet) return null;
  return {sourceDate:priorSession,observedThrough:packet.retrievedAt,
    anchor:scope==="MARKET" ? optionMarketAnchor : inputs[0],inputs,candidate:sign(net)};
}
