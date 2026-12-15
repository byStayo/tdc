import { isDeepStrictEqual } from "node:util";
import { INTERNATIONAL_FUNDS, INTERNATIONAL_TREND, regionName as labels } from "./international-identity.ts";
import { technicalExpiry } from "./etfiq-technical-panel.ts";
import { exchangeSession } from "./exchange-calendar.ts";
import { missingSignals } from "./registry.ts";
import { priorRegularDay } from "./regular-daily-delivery.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { INSTRUMENTS, type Signal, type Snapshot } from "./types.ts";

// These are U.S. dollar returns during a common U.S. window. Do not treat
// them as local exchange closes, or add them to the forecast universe.
export const INTERNATIONAL_ID = "international-equity-funds";
export { INTERNATIONAL_FUNDS, type InternationalFund } from "./international-identity.ts";
const gap = "global-equities";
const own = (id: string) => id === INTERNATIONAL_ID || id === INTERNATIONAL_TREND || id === gap;
const signed = (x: number) => (x > 0 ? "+" : "") + x.toFixed(1) + "%";

export function internationalSignal(session: string, values: number[], retrievedAt: string, sha256: string): Signal {
  const clock = exchangeSession(session);
  if (!clock || !rangeInstant(retrievedAt) || clock.closeAt > retrievedAt ||
      priorRegularDay(retrievedAt) !== session || !/^[0-9a-f]{64}$/.test(sha256) ||
      values.length !== INTERNATIONAL_FUNDS.length || values.some(v =>
        !Number.isFinite(v) || v <= -100 || v !== Number(v.toFixed(1)) || Object.is(v, -0)))
    throw Error("Invalid international equity observation");
  // VXUS includes the other four regions. Only count the regional funds.
  const regions = values.slice(1);
  const up = regions.filter(v => v > 0).length, down = regions.filter(v => v < 0).length;
  const flat = regions.length - up - down;
  return {
    id: INTERNATIONAL_ID, family: "international", title: "International equities · U.S.-listed funds",
    shortLabel: "International equities", instruments: [...INSTRUMENTS], directionalInstruments: [],
    status: "available", scores: {daily: null, weekly: null, monthly: null}, staleAfterDays: 5, unit: "%",
    summary: "VXUS returned " + signed(values[0]) + " during the U.S. session on " + session + ". Of four regional funds, " +
      up + " rose, " + down + " fell and " + flat + " ended flat at the displayed precision.",
    methodology: "Measure each fund in U.S. dollars from the regular open to the regular close. Round to 0.1 percentage point before counting advances and declines. VXUS overlaps the regional funds and is shown separately.",
    limitation: "Currency moves and U.S. trading after local markets close can affect these funds. The comparison excludes overnight returns and contributes no forecast vote.",
    series: [{date: session, value: values[0]}],
    metrics: INTERNATIONAL_FUNDS.map((ticker, i) => ({
      label: labels[i] + " · " + ticker, date: session, unit: "%", value: values[i],
    })),
    source: {
      name: "Market History", url: "https://getmarkethistory.com/docs/bars/",
      attribution: "U.S. equity bars from Market History. Returns and breadth calculated by The Daily Consensus.",
      usage: "Rounded analysis only. Underlying U.S. equity records stay private.",
      frequency: "completed U.S. regular sessions", observedAt: clock.closeAt, retrievedAt, releasedAt: null, sha256,
    },
  };
}

// Different from a same-session ETF return. No price, daily vote, or
// replacement input for the Market History study comes from this series.
export function regionalTrend(session:string, values:number[], retrievedAt:string, sha256:string):Signal {
  const clock=exchangeSession(session);
  if (!clock || !rangeInstant(retrievedAt) || retrievedAt <= clock.closeAt || retrievedAt >= technicalExpiry(session) ||
      priorRegularDay(retrievedAt)!==session || !/^[a-f0-9]{64}$/.test(sha256) || /^0+$/.test(sha256) ||
      values.length!==INTERNATIONAL_FUNDS.length || values.some(n=>!Number.isSafeInteger(n)||Math.abs(n)>17||Object.is(n,-0)))
    throw Error("Invalid ETFIQ regional balance");
  const regions=values.slice(1), above=regions.filter(n=>n>0).length, below=regions.filter(n=>n<0).length;
  const broad=values[0]===0 ? "an even split" : Math.abs(values[0])+" more "+
    (values[0]>0 ? "bullish than bearish" : "bearish than bullish")+" readings";
  return {
    id:INTERNATIONAL_TREND,family:"international",title:"International equity trends",
    shortLabel:"International equity trends",instruments:[...INSTRUMENTS],directionalInstruments:[],
    status:"available",scores:{daily:null,weekly:null,monthly:null},staleAfterDays:5,unit:"regions",
    series:[{date:session,value:above-below}],
    summary:`On ${session}, ${above} of four regional funds had more bullish readings, ${below} had more bearish readings and ${4-above-below} were tied. VXUS had ${broad}.`,
    methodology:"For each fund subtract bearish from bullish readings across ten moving averages and seven oscillators. Count each region once. VXUS covers much of the same market and is shown separately.",
    limitation:"These U.S.-listed funds trade in dollars. Currency moves and differences in trading hours affect them. The indicators share price history and have no forecast weight.",
    metrics:INTERNATIONAL_FUNDS.map((fund,i)=>({label:labels[i]+" · "+fund,date:session,value:values[i],unit:"net readings"})),
    source:{name:"ETFIQ · Regional indicators",url:"https://etfiq.com/technical-analysis/",
      observedAt:clock.closeAt,retrievedAt,releasedAt:null,frequency:"completed U.S. trading sessions",sha256,
      attribution:"Indicator counts by ETFIQ (etfiq.com). Regional comparison by The Daily Consensus.",
      usage:"ETFIQ computed indicators with attribution under https://etfiq.com/license/."}
  };
}

export function validateInternationalFunds(signals: Signal[], cutoff: string, issuedAt=cutoff) {
  const s = signals.find(row => row.id === INTERNATIONAL_ID || row.id===INTERNATIONAL_TREND);
  if (!s) return;
  const trend=s.id===INTERNATIONAL_TREND;
  if ((trend && (!rangeInstant(issuedAt) || issuedAt<cutoff || issuedAt>=technicalExpiry(priorRegularDay(cutoff)))) ||
      !rangeInstant(cutoff) || !rangeInstant(s.source?.retrievedAt) || s.source.retrievedAt > cutoff ||
      typeof s.source.sha256 !== "string" || signals.filter(row => own(row.id)).length !== 1 ||
      !isDeepStrictEqual(s, (trend ? regionalTrend : internationalSignal)(priorRegularDay(cutoff), s.metrics.map(m => m.value),
        s.source.retrievedAt, s.source.sha256)))
    throw Error("International fund dates, source, scope or returns failed verification");
}

/** One place in the evidence list, including when a prior delivery has expired. */
export function replaceInternationalFunds(snapshot: Snapshot, next: Signal | null): Snapshot {
  const fallback = missingSignals(snapshot.cutoff).find(s => s.id === gap)!;
  const chosen = next ?? fallback;
  if (next && next.id !== INTERNATIONAL_ID && next.id !== INTERNATIONAL_TREND) throw Error("Unexpected international source");
  const index = snapshot.signals.findIndex(s => own(s.id));
  const signals = snapshot.signals.filter(s => !own(s.id));
  signals.splice(index < 0 ? signals.length : index, 0, chosen);
  validateInternationalFunds(signals, snapshot.cutoff);
  const collectionErrors = snapshot.collectionErrors.filter(msg => !own(msg.split(":")[0]));
  if (!next) collectionErrors.push(gap + ": " + fallback.summary);
  return {...snapshot, signals, collectionErrors, sourcesAttempted: snapshot.sourcesAttempted + 1};
}
