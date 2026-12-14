import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { contractTerms, futuresMarkets as contracts, optionsTableURL } from "./cftc-account-pairs.ts";
import { replayPublicOriginal, retainPublicOriginal } from "./public-original-receipt.ts";
import { publishedAtNewCadence, shorterReportPair, twiceWeekly } from "./cftc-cadence.ts";
import { publicDate } from "../public-normalization.ts";
import type { PublicDocument } from "./calendars.ts";
import { sourceFailureKind } from "./source-failure.ts";
import type { Instrument, Signal } from "./types.ts";


// Preserve the exact URL on previously issued deliveries. A current request
// adds the account fields and VIX contract to this same public table.
const url = optionsTableURL(true);
const legacyURL = optionsTableURL(false);

const prefix = "tff-options-";
const unit = "futures equivalents";
const attribution = "US Commodity Futures Trading Commission";
const usage = "Public-domain CFTC report data with attribution";
const labels = ["Options contribution", "Futures-only open interest", "Combined open interest"] as const;
type Contract = typeof contracts[number];

function instruments(contract: Contract): Instrument[] {
  return ["MARKET", contract.symbol];
}

function baseSignal(contract: Contract, retrievedAt: string): Signal {
  return {
    id: prefix + contract.code,
    family: "institutions",
    title: `${contract.label} · futures options positioning`,
    shortLabel: contract.label,
    instruments: instruments(contract),
    directionalInstruments: [],
    status: "unavailable",
    summary: "A matching CFTC futures-only and combined report is unavailable.",
    source: {
      name: "CFTC · Traders in Financial Futures",
      url,
      retrievedAt,
      observedAt: null,
      releasedAt: null,
      frequency: "weekly",
      attribution,
      usage,
      sha256: null,
    },
    methodology: "Subtract futures-only open interest from combined open interest for the same contract and report date. CFTC converts options into futures equivalents using exchange delta factors.",
    limitation: "Weekly futures positioning context. ETF option chains, put/call totals, IV and gamma require separate data. Changes can reflect changing deltas as well as positions.",
    series: [],
    metrics: [],
    scores: { daily: null, weekly: null, monthly: null },
    staleAfterDays: 14,
    unit,
  };
}

const week=7*86_400_000;
function recentPairs(rows: Record<string, unknown>[], contract: Contract, cutoff: string) {
  const matching = rows.filter(row => row.cftc_contract_market_code === contract.code);
  const normalized = matching.map(row => {
    const timestamp = row.report_date_as_yyyy_mm_dd;
    const kind = row.futonly_or_combined;
    const name = row.market_and_exchange_names;
    const units = row.contract_units;
    const rawInterest = row.open_interest_all;
    if (typeof timestamp !== "string" || !/^\d{4}-\d{2}-\d{2}T00:00:00\.000$/.test(timestamp))
      throw new Error("Invalid CFTC report timestamp");
    const date = timestamp.slice(0, 10);
    const interest = typeof rawInterest === "string" && /^\d+$/.test(rawInterest) ? Number(rawInterest) : NaN;
    if (publicDate(date) !== date || date > cutoff.slice(0, 10) ||
        (kind !== "FutOnly" && kind !== "Combined") ||
        typeof name !== "string" || !name.trim() || typeof units !== "string" || !units.trim() ||
        !Number.isSafeInteger(interest) || interest <= 0)
      throw new Error("Invalid CFTC open-interest record");
    return { date, kind, name, units, interest, row };
  });
  const dates = [...new Set(normalized.map(row=>row.date))].sort().slice(-2);
  if (!dates.length) throw Error("Missing CFTC open interest");
  const shorter = dates.length === 2 && shorterReportPair(dates[0], dates[1]);
  // Off-schedule holidays and missing weeks still supply the level alone.
  if(!shorter && dates.length===2 && Date.parse(dates[1])-Date.parse(dates[0])!==week)dates.shift();
  const [title, basis] = contractTerms(contract.code);
  return dates.map(date=>{
    const selected=normalized.filter(r=>r.date===date);
    const future=selected.find(r=>r.kind==="FutOnly");
    const both=selected.find(r=>r.kind==="Combined");
    if(selected.length!==2 || !future || !both || selected.some(r=>r.units!==basis||r.name!==title) ||
       both.interest<future.interest)
      throw Error("CFTC open-interest pair is incomplete or inconsistent");
    if (shorter) for (const {row,kind} of selected) {
      const created = row[":created_at"], updated = row[":updated_at"];
      if (row.id !== date.slice(2).replaceAll("-","") + contract.code + (kind === "FutOnly" ? "F" : "C") ||
          typeof created !== "string" || !publishedAtNewCadence(date,created) ||
          typeof updated !== "string" || !Number.isFinite(Date.parse(updated)) ||
          new Date(updated).toISOString() !== updated || updated < created || updated > cutoff)
        throw Error("Missing publication clocks for the shorter report pair");
    }
    return {date,futures:future.interest,combined:both.interest,value:both.interest-future.interest,shorter};
  });
}

export async function collectFuturesOptions(
  read: (url: string) => Promise<PublicDocument>,
  now = () => new Date().toISOString(),
  archiveRoot?:string,
): Promise<Signal[]> {
  let doc: PublicDocument;
  let rows: Record<string, unknown>[];
  try {
    doc = await read(url);
    if (!publicDate(doc.retrievedAt) || new Date(doc.retrievedAt).toISOString() !== doc.retrievedAt ||
        doc.retrievedAt > now() || createHash("sha256").update(doc.text).digest("hex") !== doc.sha256)
      throw new Error("Invalid CFTC provenance");
    const data: unknown = JSON.parse(doc.text);
    if (!Array.isArray(data) || data.length > 120 || (archiveRoot && data.length > 56) ||
        data.some(row => !row || typeof row !== "object" || Array.isArray(row)))
      throw new Error("Invalid CFTC response");
    rows = data;
    if(archiveRoot)await retainPublicOriginal(archiveRoot,"cftc-option-interest",url,doc);
  } catch (error) {
    return contracts.map(contract => ({ ...baseSignal(contract, now()), failureKind: sourceFailureKind(error) }));
  }
  return contracts.map(contract => {
    const base = baseSignal(contract, doc.retrievedAt);
    try {
      const pairs=recentPairs(rows,contract,doc.retrievedAt);
      const {date,value,shorter}=pairs.at(-1)!;
      return {
        ...base,
        status: "available",
        summary: `${value.toLocaleString("en-US")} futures equivalents from options on ${date}.`,
        series: pairs.map(({date,value})=>({date,value})),
        metrics: pairs.flatMap(({date,value,futures,combined})=>
          [value,futures,combined].map((value,i)=>({label:labels[i],value,unit,date}))),
        source: { ...base.source, observedAt: date, sha256: doc.sha256, ...(shorter && {frequency:twiceWeekly}) },
        ...(shorter && {limitation: base.limitation!.replace("Weekly", "Twice-weekly")}),
      };
    } catch {
      return { ...base, failureKind: "validation" };
    }
  });
}

export function validateFuturesOptions(signal: Signal): void {
  if (!signal.id.startsWith(prefix)) return;
  const contract = contracts.find(({ code }) => signal.id === prefix + code);
  const { source, series, metrics } = signal;
  const shorter = source.frequency === twiceWeekly;
  if (!contract || signal.family !== "institutions" || signal.instruments.join() !== instruments(contract).join() ||
      signal.directionalInstruments?.length !== 0 || Object.values(signal.scores).some(value => value !== null) ||
      signal.unit !== unit || signal.staleAfterDays !== 14 || (source.url !== url && source.url !== legacyURL) ||
      (shorter ? source.url !== url || signal.status !== "available" : source.frequency !== "weekly") || source.attribution !== attribution || source.usage !== usage ||
      source.releasedAt !== null)
    throw new Error("Invalid CFTC futures options scope or provenance");
  if (signal.status === "unavailable") {
    if (series.length || metrics.length || source.observedAt !== null || source.sha256 !== null)
      throw new Error("Unavailable CFTC options signal contains values");
    return;
  }
  const date = source.observedAt;
  if (signal.status !== "available" || !date || publicDate(date) !== date || date > source.retrievedAt.slice(0, 10) || !source.sha256 ||
      ![1,2].includes(series.length) || metrics.length!==series.length*labels.length ||
      series.at(-1)?.date!==date || (series.length===2 && (shorter ?
        !shorterReportPair(series[0].date,date) : Date.parse(date)-Date.parse(series[0].date)!==week)))
    throw new Error("Invalid saved CFTC options period");
  for(const [i,point] of series.entries()){
    const entries=metrics.slice(i*3,i*3+3);
    const [contribution,futures,combined]=entries;
    if(publicDate(point.date)!==point.date||point.value!==contribution.value||
       entries.some((metric,j)=>metric.date!==point.date||metric.unit!==unit||metric.label!==labels[j]||
         !Number.isSafeInteger(metric.value)||metric.value<0)||
       futures.value<=0||combined.value-futures.value!==contribution.value)
      throw new Error("Invalid saved CFTC options comparison");
  }
}

// Each two-date comparison belongs to one unmodified table. The database may
// revise earlier weeks, so both observations must come from this same delivery.
export async function verifyOptionInterest(root:string,signals:Signal[],cutoff:string){
  const comparisons=signals.filter(s=>s.id.startsWith(prefix)&&(s.series.length>1||s.source.frequency===twiceWeekly));
  const bundles=new Map<string,Signal[]>();
  for(const item of comparisons){
    validateFuturesOptions(item);
    const {retrievedAt,sha256}=item.source;
    if(!sha256||retrievedAt>cutoff)throw Error("CFTC option evidence arrived after cutoff");
    const key=item.source.url+":"+retrievedAt+":"+sha256;
    let retained=bundles.get(key);
    if(!retained){
      const text=await replayPublicOriginal(root,"cftc-option-interest",item.source.url,{receivedAt:retrievedAt,sourceHash:sha256});
      retained=await collectFuturesOptions(async()=>({text,retrievedAt,sha256}),()=>cutoff);
      bundles.set(key,retained);
    }
    const expected=retained.find(s=>s.id===item.id);
    if(!expected || expected.source.frequency!==item.source.frequency ||
       !isDeepStrictEqual(expected.series.slice(-item.series.length),item.series) ||
       !isDeepStrictEqual(expected.metrics.slice(-item.metrics.length),item.metrics) ||
       expected.summary!==item.summary||expected.shortLabel!==item.shortLabel)
      throw Error("CFTC option inputs differ from the retained original");
  }
}
