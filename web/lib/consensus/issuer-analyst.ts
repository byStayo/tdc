import {maxHoldingAge,sampleFund,sampleId,samples,type SampleFund} from "./analyst-holdings.ts";
import {isDeepStrictEqual} from "node:util";
import {exchangeSession, trailingExchangeSessions} from "./exchange-calendar.ts";
import {priorRegularDay} from "./regular-daily-delivery.ts";
import {rangeInstant} from "./regular-session-range.ts";
import {DEALER_POLICY,validateDealerPolicy} from "./dealer-policy.ts";
import {effectiveStatus} from "./engine.ts";
import {missingSignals} from "./registry.ts";
import {newYorkDate} from "./time.ts";
import type {Instrument, Signal, Snapshot} from "./types.ts";

export const TARGET_ID = "issuer-price-target-breadth";
export const REVENUE_ID = "issuer-revenue-expectations";
export const ANALYST_NAMES = ["AAPL","AMD","MSFT","NVDA","QCOM"] as const;
export const GUIDED_NAMES = ["AMD","MSFT","NVDA","QCOM"] as const;
export type AnalystName = typeof ANALYST_NAMES[number];
export const ANALYST_CITATION = "https://sentisense.ai/docs/api/analyst-ratings/";
const scope: Instrument[] = ["MARKET","SPY","QQQ"];
const gap = "analyst-revisions";
const pending = "earnings-expectations";
export const isIssuerObservation = (id: string) => id === TARGET_ID || id === REVENUE_ID || !!sampleFund(id);
const shift = (day: string, n: number) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0,10);
const words = ["zero","one","two","three","four","five"];
const reportCount = (n:number) => words[n] + (n===1 ? " company" : " companies");
const list = new Intl.ListFormat("en-US",{style:"long",type:"conjunction"});
const counter = (n: number) => Number.isSafeInteger(n) && n >= 0;
type Counts = [number,number,number];
type Provenance = {retrievedAt: string; sha256: string};

export function targetWindow(cutoff: string) {
  const to = shift(newYorkDate(cutoff),-1);
  const from = shift(to,-29);
  const session = priorRegularDay(cutoff);
  const previous = trailingExchangeSessions(from,session).at(-6);
  if (!previous) throw Error("Need five prior trading days for target comparison");
  return {from,to,session,previous};
}

function common(stamp: Provenance) {
  if (!rangeInstant(stamp.retrievedAt) || !/^[a-f0-9]{64}$/.test(stamp.sha256))
    throw Error("Analyst observation lacks a source timestamp or digest");
  return {
    name: "SentiSense · Analyst Ratings", url: ANALYST_CITATION, releasedAt: null, ...stamp,
    attribution: "The Daily Consensus analysis of SentiSense analyst data and reviewed issuer evidence.",
    usage: "Cross-company calculations only. Individual estimates and price targets stay private.",
  };
}

export function targetBreadth([higher,lower,unchanged]: Counts, observedAt: string, stamp: Provenance): Signal {
  const {session,previous} = targetWindow(stamp.retrievedAt);
  const size = higher + lower + unchanged;
  if (![higher,lower,unchanged].every(counter) || size < 3 || size > ANALYST_NAMES.length ||
      !rangeInstant(observedAt) || observedAt > stamp.retrievedAt || newYorkDate(observedAt) !== session ||
      !exchangeSession(session)) throw Error("Invalid analyst panel comparison");
  const change = Math.round(100 * (higher-lower) / size);
  const skipped = ANALYST_NAMES.length-size;
  const changes = [higher && "rose for "+reportCount(higher), lower && "fell for "+reportCount(lower),
    unchanged && "held steady for "+reportCount(unchanged)].filter((v): v is string => typeof v==="string");
  return {
    id:TARGET_ID, family:"analysts", title:"Analyst target changes · five issuers", shortLabel:"Analyst targets",
    instruments:[...scope], directionalInstruments:[], status:"available", staleAfterDays:5,
    unit:"%", scores:{daily:null,weekly:null,monthly:null},
    summary:`From ${previous} to ${session}, the mean price target ${list.format(changes)}.` +
      (skipped ? " We excluded "+reportCount(skipped)+" because the analyst count changed." : ""),
    methodology:"Use the daily snapshots for Apple, AMD, Microsoft, NVIDIA and Qualcomm five trading sessions apart. Count each company once when at least three analysts contributed on each date and the count was unchanged. Subtract the share with lower targets from the share with higher targets.",
    limitation:"Analyst membership can change even with the same headcount. The provider may carry earlier targets forward. These are changes in the published averages for selected companies. They give no ETF return forecast.",
    series:[{date:session,value:change}],
    metrics:["Higher targets","Lower targets","Unchanged targets","Changed analyst count"].map((label,i) =>
      ({label,value:[higher,lower,unchanged,skipped][i],unit:"companies",date:session})),
    source:{...common(stamp),observedAt,frequency:"dated analyst snapshots"},
  };
}

export function holdingTargets(fund:SampleFund,period:string,weight:number,counts:Counts,observedAt:string,stamp:Provenance):Signal {
  const {session,previous}=targetWindow(stamp.retrievedAt);
  if(!/^\d{4}-\d\d-\d\d$/.test(period) || !Number.isFinite(Date.parse(period)) || shift(period,0)!==period ||
     period>=previous || shift(session,-maxHoldingAge)>period || !Number.isFinite(weight) || weight<=0 || weight>100 ||
     Math.round(weight*1000)/1000!==weight)throw Error("Invalid fund holdings date or weight");
  const names=list.format(samples[fund].map(([ticker])=>ticker));
  const base=targetBreadth(counts,observedAt,stamp);
  return {
    ...base,id:sampleId(fund),title:fund+" · Analyst targets for five holdings",instruments:[fund],
    summary:base.summary+" The five selected companies represented "+weight+"% of "+fund+" on "+period+".",
    methodology:"Match "+names+" in the fund’s "+period+" SEC Form N-PORT with the SEC ticker directory before comparing targets five trading sessions apart. Require at least three analysts per company on both dates. Exclude companies with a changed analyst count. Subtract the share with lower targets from the share with higher targets, weighting each remaining company equally.",
    limitation:"These five companies represent only part of the last reported portfolio. Its holdings may have changed. "+base.limitation,
    metrics:[...base.metrics,{label:"Five holdings in the filed portfolio",date:period,value:weight,unit:"%"}],
    source:{...base.source,attribution:"The Daily Consensus calculations using SentiSense analyst data, SEC Form N-PORT and the SEC ticker directory."},
  };
}

export function revenueExpectations([below,inside,above]: Counts, stamp: Provenance): Signal {
  const source = common(stamp);
  if (![below,inside,above].every(counter) || below+inside+above !== GUIDED_NAMES.length)
    throw Error("Incomplete issuer outlook comparison");
  const day = newYorkDate(stamp.retrievedAt);
  const comparison = [below && words[below]+" below", inside && words[inside]+" within", above && words[above]+" above"]
    .filter((v): v is string => typeof v==="string");
  return {
    id:REVENUE_ID, family:"earnings", title:"Revenue expectations and company guidance", shortLabel:"Revenue outlook",
    instruments:[...scope], directionalInstruments:[], status:"available", staleAfterDays:3, unit:"%",
    scores:{daily:null,weekly:null,monthly:null},
    summary:inside===GUIDED_NAMES.length
      ? `On ${day}, analysts’ average revenue estimates were within guidance for AMD, Microsoft, NVIDIA and Qualcomm.`
      : `On ${day}, the four companies’ mean revenue estimates were ${list.format(comparison)} management’s guidance ranges.`,
    methodology:"Compare the current U.S. dollar revenue estimates for AMD, Microsoft, NVIDIA and Qualcomm with each company’s guidance for the same fiscal quarter. Require at least three contributing analysts. Count a value at either endpoint as inside the range.",
    limitation:"This is a snapshot of expectations when collected. The provider gives no initial estimate time. No financial results have been compared with these estimates and no earnings beat is inferred.",
    series:[{date:day,value:100*inside/GUIDED_NAMES.length}],
    metrics:["Below guidance","Within guidance","Above guidance"].map((label,i) =>
      ({label,value:[below,inside,above][i],unit:"companies",date:day})),
    source:{...source,observedAt:stamp.retrievedAt,frequency:"forward estimates at collection"},
  };
}

function outstandingResults(signal: Signal, present: boolean) {
  if (!present || signal.id !== pending) return signal;
  const reason = "Forward estimates are available for selected companies. A comparison with reported results needs a later filing for that same fiscal quarter.";
  return {...signal, summary:reason, reason, limitation:reason};
}

export function validateAnalystPanel(snapshot: Pick<Snapshot,"cutoff"|"signals">) {
  const {signals,cutoff} = snapshot;
  const issued = signals.filter(s => isIssuerObservation(s.id));
  if (!issued.length) return;
  if (!rangeInstant(cutoff) || new Set(issued.map(s => s.id)).size !== issued.length)
    throw Error("Duplicate or undated analyst series");
  for (const s of issued) {
    const {retrievedAt,observedAt,sha256} = s.source;
    if (typeof sha256 !== "string" || !rangeInstant(observedAt) || !rangeInstant(retrievedAt) ||
        retrievedAt > cutoff || newYorkDate(retrievedAt) !== newYorkDate(cutoff))
      throw Error("Analyst panel has expired or was captured after the cutoff");
    const values = s.metrics.slice(0,3).map(metric => metric.value) as Counts;
    const fund=sampleFund(s.id);
    const rebuilt = fund ? holdingTargets(fund,s.metrics[4]?.date,s.metrics[4]?.value,values,observedAt,{retrievedAt,sha256}) :
      s.id === TARGET_ID ? targetBreadth(values,observedAt,{retrievedAt,sha256}) :
      revenueExpectations(values,{retrievedAt,sha256});
    if (!isDeepStrictEqual(rebuilt,s)) throw Error("Unexpected analyst fields, votes or totals");
    if (s.id !== REVENUE_ID && signals.some(row => row.id === gap && row.instruments.some(i => s.instruments.includes(i))))
      throw Error("Overlapping analyst source coverage");
  }
}

export function replaceAnalystPanel(snapshot: Snapshot, rows: Signal[]) {
  if (rows.some(row => !isIssuerObservation(row.id))) throw Error("Unexpected analyst observation");
  const missing = missingSignals(snapshot.cutoff);
  const covered = new Set(rows.filter(s=>s.id!==REVENUE_ID).flatMap(s=>s.instruments));
  // Professional rate revisions cover the bond view only. They never fill
  // the issuer results gap, or the company target series used by equities.
  validateDealerPolicy(snapshot.signals,snapshot.cutoff);
  if(snapshot.signals.some(s=>s.id===DEALER_POLICY && effectiveStatus(s,snapshot.cutoff)==="available"))covered.add("TLT");
  const forward = rows.some(s => s.id === REVENUE_ID);
  const analyst = missing.find(s => s.id === gap)!;
  analyst.instruments = analyst.instruments.filter(i => !covered.has(i));
  const results = outstandingResults(missing.find(s => s.id === pending)!,forward);
  const signals = snapshot.signals.filter(s => !isIssuerObservation(s.id) && s.id !== gap && s.id !== pending);
  const gaps=analyst.instruments.length?[analyst,results]:[results];
  signals.push(...gaps,...rows);
  const collectionErrors = snapshot.collectionErrors.filter(msg =>
    ![gap,pending].some(id => msg.startsWith(id + ":")) && !isIssuerObservation(msg.split(":")[0]));
  collectionErrors.push(...gaps.map(s => s.id + ": " + s.instruments.join(", ") + ". " + s.summary));
  const updated = {...snapshot,signals,collectionErrors,sourcesAttempted:snapshot.sourcesAttempted+4};
  validateAnalystPanel(updated);
  return updated;
}
