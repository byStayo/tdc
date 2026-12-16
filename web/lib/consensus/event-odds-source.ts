import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { immutableSourceReceipt } from "../publication-storage.ts";
import { publicDate } from "../public-normalization.ts";
import { CORE_ODDS, FED_ODDS, ODDS_IDS, ODDS_CITATIONS, MONTHS, coreThreshold, dayMs, isClock, lastOddsSession,
  missingOdds, oddsSignal, validateEventOdds, type CoreAnchor, type OddsId } from "./event-odds.ts";
import { loadReviewedOriginal } from "./review-sources.ts";
import type { ReviewedSource } from "./reviewed.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { readWithOneReconnect, sourceResponse, sourceChunk, sourceFailureKind } from "./source-failure.ts";
import { newYorkTimestamp } from "./time.ts";
import type { HistoryEntry, Signal, Snapshot } from "./types.ts";

const origin = "https://predictionmarketspicks.com";
export const ODDS_ENDPOINT = {
  [CORE_ODDS]: origin+"/api/public/inflation-tracker",
  [FED_ODDS]: origin+"/api/public/fed-divergence",
};
const maximumBytes = 750_000;
const now = () => new Date().toISOString();
const hash = (s:string) => createHash("sha256").update(s).digest("hex");
const folder = (root:string) => join(root,".consensus/private-event-odds-v1");
const two = (n:number) => String(n).padStart(2,"0");
const quote = (n:unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
const weekday = new Intl.DateTimeFormat("en-US",{ weekday:"long", timeZone:"UTC" });

export type OddsReceipt = {
  url:string; serverDate:string; attribution:string; receivedAt:string; sha256:string; raw:string;
};
type Reading = { id:OddsId; value:Signal } | { id:OddsId; failure:"transport"|"validation" };

/** Use the preceding release's reported annual change. Selecting a strike
 * by the current odds or the observed volume would change the question. */
export function coreReference(source:ReviewedSource, body:Buffer): CoreAnchor {
  if (createHash("sha256").update(body).digest("hex") !== source.sha256) throw Error("Changed BLS original");
  const doc = body.toString("utf8")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi," ")
    .replace(/<[^>]+>|&nbsp;|&#160;/gi," ").replace(/&(?:n|m)dash;|&#(?:8211|8212);|[–—]/gi,"-").replace(/\s+/g," ");
  const date = new Date(source.publishedAt);
  const month = source.publishedAt.slice(0,7);
  const prior = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth()-1, 1));
  const title = "CONSUMER PRICE INDEX - "+MONTHS[prior.getUTCMonth()].toUpperCase()+" "+prior.getUTCFullYear();
  const yearly = [...doc.matchAll(/The index for all items less food and energy (rose|increased|fell|decreased|declined) (\d{1,2}\.\d) percent over the (?:past|last) 12 months\b/gi)];
  const next = [...doc.matchAll(/The Consumer Price Index news release for (\w+) (\d{4}) is scheduled to be published on (\w+), (\w+) (\d{1,2}), (\d{4}), at (\d{1,2}):(\d\d) a\.m\. \(ET\)/gi)];
  if (!doc.includes(title) || yearly.length !== 1 || next.length !== 1 ||
      next[0][1] !== MONTHS[date.getUTCMonth()] || next[0][2] !== String(date.getUTCFullYear()))
    throw Error("Unverified core CPI period, annual rate or release clock");
  const [, , , weekdayName, name, day, year, hour, minute] = next[0];
  const releaseDate = year+"-"+two(MONTHS.indexOf(name)+1)+"-"+two(Number(day));
  const nextRelease = newYorkTimestamp(releaseDate.replaceAll("-","")+"T"+two(Number(hour))+minute+"00");
  if (!nextRelease || Number(hour) < 1 || Number(hour) >= 12 || weekday.format(Date.parse(releaseDate)) !== weekdayName)
    throw Error("Inconsistent BLS release day or time");
  const threshold = Number(yearly[0][2]) * (/rose|increased/i.test(yearly[0][1]) ? 1 : -1);
  const anchor = { source, month, nextRelease, threshold };
  coreThreshold(anchor,source.retrievedAt);
  return anchor;
}

async function anchorFrom(root:string, source:ReviewedSource) {
  const original = await loadReviewedOriginal(root,source);
  return coreReference(original.source,original.bytes);
}

async function fetchOriginal(id: OddsId, fetcher:typeof fetch): Promise<OddsReceipt> {
  const url = ODDS_ENDPOINT[id];
  const r = await sourceResponse(fetcher,url,{ redirect:"error",cache:"no-store",credentials:"omit",
    signal:AbortSignal.timeout(45_000),headers:{ Accept:"application/json",
      "User-Agent":"TheDailyConsensus/1.0 (+https://thedailyconsensus.com)" } });
  const chunks:Uint8Array[] = [];
  const reader = r.body!.getReader();
  try {
    if (r.status !== 200 || (r.url && r.url !== url) || r.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
      throw Error("Unexpected probability source response");
    let size = 0;
    for (;;) {
      const {value,done} = await sourceChunk(reader);
      if (done) break;
      if ((size += value.byteLength) > maximumBytes) throw Error("Excessive event response size");
      chunks.push(value);
    }
  } catch (error) { await reader.cancel().catch(()=>undefined); throw error; }
  finally { reader.releaseLock(); }
  const raw = new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks));
  return { url, serverDate:r.headers.get("date") ?? "", attribution:r.headers.get("x-attribution") ?? "",
    receivedAt:now(),sha256:hash(raw),raw };
}

function record(value:unknown): Record<string,unknown> {
  if (!value || Array.isArray(value) || typeof value !== "object") throw Error("Invalid probability response");
  return value as Record<string,unknown>;
}

function checkedBody(id:OddsId, doc:OddsReceipt) {
  const credit = "PredictionMarketsPicks.com - " + (id === FED_ODDS ? ODDS_CITATIONS[id] : origin);
  const served = Date.parse(doc.serverDate);
  if (Object.keys(doc).sort().join() !== "attribution,raw,receivedAt,serverDate,sha256,url" ||
      doc.url !== ODDS_ENDPOINT[id] || doc.attribution !== credit ||
      typeof doc.raw !== "string" || !doc.raw || Buffer.byteLength(doc.raw)>maximumBytes || hash(doc.raw)!==doc.sha256 ||
      !isClock(doc.receivedAt) || doc.receivedAt > now() || !Number.isFinite(served) ||
      new Date(served).toUTCString() !== doc.serverDate || served > Date.parse(doc.receivedAt) ||
      Date.parse(doc.receivedAt)-served > 900_000) throw Error("Event dataset, attribution, time or original changed");
  return record(JSON.parse(doc.raw));
}

function inflationRow(body:Record<string,unknown>, doc:OddsReceipt, anchor:CoreAnchor) {
  const at = body.updated_at as string;
  if (body.slug !== "inflation-tracker" || body.section !== "macro" || body.title !== "CPI Inflation Probability Tracker" ||
      !isClock(at) || Date.parse(at) >= Date.parse(doc.serverDate)+1000 ||
      !Array.isArray(body.data) || !body.data.length || body.data.length>1000)
    throw Error("Expected the timestamped CPI market");
  const { contract,label } = coreThreshold(anchor,at);
  const rows = new Map<string,{probability:number;volume:number}>();
  for (const item of body.data) {
    const row = record(item);
    if (typeof row.outcome !== "string" || rows.has(row.outcome) || row.source !== "kalshi" ||
        row.snapshot_at !== at || !quote(row.probability) || typeof row.volume_24h !== "number" ||
        !Number.isSafeInteger(row.volume_24h) || row.volume_24h < 0) throw Error("Ambiguous CPI row or timestamp");
    rows.set(row.outcome,{probability:row.probability,volume:row.volume_24h});
  }
  const match = rows.get(label);
  if (!match || !match.volume) throw Error("No active contract for the prior core CPI rate");
  return oddsSignal({method:"pmp-core-price-v1",anchor,contract,probability:match.probability,volume24h:match.volume},
    {observedAt:at,retrievedAt:doc.receivedAt,sha256:hash(JSON.stringify(doc))});
}

function fedRow(body:Record<string,unknown>, doc:OddsReceipt, legacy=false) {
  const meeting = record(body.meeting), labels = record(body.venueLabels), coverage = record(body.coverage);
  const observedAt = lastOddsSession(doc.receivedAt);
  const previousDay = lastOddsSession(observedAt+"T16:00:00.000Z");
  if (body.source !== "PredictionMarketsPicks.com — Free to use with attribution" || body.toolUrl !== ODDS_CITATIONS[FED_ODDS] ||
      body.basis !== "per_meeting" || typeof body.basisNote !== "string" || !body.basisNote.includes("KXFEDDECISION") ||
      typeof body.attribution !== "string" || !body.attribution.includes(ODDS_CITATIONS[FED_ODDS]) ||
      meeting.decision !== null || typeof meeting.date !== "string" || labels.kalshi !== "Kalshi" ||
      !Array.isArray(body.series) || body.series.length !== coverage.rows ||
      body.series.length > 5000 || !Array.isArray(body.outcomes) || body.outcomes.filter(v=>v==="HOLD").length !== 1)
    throw Error("The Fed comparison is not an attributed per-meeting observation");
  const outcomes=body.outcomes;
  const sides=["CUT-25","HIKE-25"];
  const paired=!legacy && sides.every(key=>outcomes.filter(v=>v===key).length===1);
  const prices = new Map<string,number>();
  for (const item of body.series) {
    const row = record(item);
    if (typeof row.day !== "string" || row.day.length!==10 || publicDate(row.day)!==row.day ||
        row.day > doc.receivedAt.slice(0,10)) throw Error("Unexpected Fed series date");
    if ((row.day!==observedAt && row.day!==previousDay) || row.venue!=="kalshi" ||
        typeof row.outcome!=="string" || (row.outcome!=="HOLD" && !(paired && sides.includes(row.outcome)))) continue;
    const key=row.day+"/"+row.outcome;
    if (row.source!=="live" || prices.has(key) || !quote(row.probability))
      throw Error("Unexpected Fed revision or duplicate outcome");
    prices.set(key,row.probability);
  }
  const latest=(name:string)=>prices.get(observedAt+"/"+name);
  const prior=(name:string)=>prices.get(previousDay+"/"+name);
  const kalshi=latest("HOLD"),previous=prior("HOLD");
  if(kalshi===undefined || previous===undefined) throw Error("Two consecutive Kalshi Fed observations are required");
  const base={meeting:meeting.date,kalshi,previousDay,previous};
  const meta={observedAt,retrievedAt:doc.receivedAt,sha256:hash(JSON.stringify(doc))};
  // Keep both independently verified hold prices even if the provider omits
  // one of the less active sides. A missing price never becomes zero.
  if(prices.size!==6 || !paired) return oddsSignal({method:"pmp-fed-decision-v1",...base},meta);
  return oddsSignal({method:"pmp-fed-decision-v2",...base,cut:latest("CUT-25")!,hike:latest("HIKE-25")!,
    priorCut:prior("CUT-25")!,priorHike:prior("HIKE-25")!},meta);
}

export function verifiedOdds(id:OddsId, doc:OddsReceipt, anchor?:CoreAnchor) {
  const data = checkedBody(id,doc);
  if (id===FED_ODDS) return fedRow(data,doc);
  if (!anchor) throw Error("CPI odds need a verified prior release");
  return inflationRow(data,doc,anchor);
}

// The editorial packet rolls weekly and the release is monthly. After a
// provider outage only a previously issued and hash-matched release can
// bridge that gap. A harvested but unreviewed CPI is never a fallback.
async function archivedCpi(root:string, previous:Snapshot) {
  const dir = join(root,"public/consensus");
  const index:HistoryEntry[] = JSON.parse(await readFile(join(dir,"index.json"),"utf8"));
  if (index.at(-1)?.id !== previous.id || index.at(-1)?.sha256 !== hash(JSON.stringify(previous)))
    throw Error("CPI reference archive head changed");
  for (let i=index.length-1; i>=0; i--) {
    const entry=index[i];
    if (Date.parse(previous.cutoff)-Date.parse(entry.issuedAt)>62*dayMs) break;
    if (!isClock(entry.issuedAt) || entry.issuedAt > previous.issuedAt ||
        entry.id!==entry.issuedAt.replace(/[:.]/g,"-")) throw Error("Unknown CPI reference edition");
    const issue:Snapshot = i===index.length-1 ? previous : JSON.parse(await readFile(join(dir,entry.id+".json"),"utf8"));
    if (issue.id!==entry.id || issue.issuedAt!==entry.issuedAt || hash(JSON.stringify(issue))!==entry.sha256)
      throw Error("CPI reference archive differs from its receipt");
    const info=issue.signals.find(s=>s.id===CORE_ODDS)?.eventOdds;
    const records=[...(issue.review?.sources ?? []).filter(s=>s.id.startsWith("release-cpi-")),
      ...(info?.method==="pmp-core-price-v1" ? [info.anchor.source] : [])];
    if (records.length) return records;
  }
  return [];
}

async function resolveAnchor(root:string, reviewed:ReviewedSource[], previous:Snapshot|null) {
  const prior = previous?.signals.find(s=>s.id===CORE_ODDS)?.eventOdds;
  const sources = [...reviewed.filter(s=>s.id.startsWith("release-cpi-")),
    ...(prior?.method==="pmp-core-price-v1" ? [prior.anchor.source] : [])];
  if (!sources.length && previous) sources.push(...await archivedCpi(root,previous));
  sources.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
  if (!sources.length || sources.some(s=>s.publishedAt===sources[0].publishedAt && s.sha256!==sources[0].sha256))
    throw Error("Ambiguous or absent CPI release");
  const reference=await anchorFrom(root,sources[0]);
  if (reference.nextRelease<=now()) throw Error("The reviewed CPI reference has expired");
  return reference;
}

/** Called before the cutoff. Network and source failures are isolated per dataset. */
export async function captureEventOdds(root:string, reviewed:ReviewedSource[], previous:Snapshot|null,
  fetcher:typeof fetch = fetch):Promise<Reading[]> {
  return Promise.all(ODDS_IDS.map(async(id):Promise<Reading>=>{
    try {
      const anchor = id===CORE_ODDS ? await resolveAnchor(root,reviewed,previous) : undefined;
      const doc = await readWithOneReconnect(() => fetchOriginal(id,fetcher),ODDS_ENDPOINT[id]);
      const value = verifiedOdds(id,doc,anchor);
      await immutableSourceReceipt(folder(root),value.source.sha256+".json",async()=>doc,stored=>{
        if (!isDeepStrictEqual(stored,doc)) throw Error("Conflicting dated event original");
      });
      return {id,value};
    } catch(error) {
      const failure = sourceFailureKind(error);
      console.warn("Event source unavailable",id,failure,error instanceof Error ? error.message.slice(0,130) : "");
      return {id,failure};
    }
  }));
}

/** A scoped update may reuse a current observation. A previous expiry or
 * revised calendar never moves forward with the new issue clock. */
export function attachEventOdds(snapshot:Snapshot, fresh?:Reading[]):Snapshot {
  const current = snapshot.signals.filter(s=>ODDS_IDS.some(id=>s.id===id));
  if (!fresh && !current.length) return snapshot;
  const ids = new Set<string>(["prediction-markets",...ODDS_IDS]);
  const signals = snapshot.signals.filter(s=>!ids.has(s.id));
  const clean = {...snapshot,signals};
  const additions = ODDS_IDS.map(id=>{
    const received = fresh?.find(row=>row.id===id);
    const signal = fresh ? (received && "value" in received ? received.value : null) : current.find(s=>s.id===id);
    if (signal?.id===id) {
      try { validateEventOdds(signal,clean); return signal; }
      catch { console.warn("The event odds failed the issue calendar or cutoff check",id); }
    }
    return missingOdds(id,snapshot.cutoff,received && "failure" in received ? received.failure : "validation");
  });
  return {...clean,signals:[...signals,...additions],sourcesAttempted:snapshot.sourcesAttempted+(fresh ? ODDS_IDS.length : 0),
    collectionErrors:[...snapshot.collectionErrors.filter(msg=>!ids.has(msg.split(":")[0])),
      ...additions.filter(s=>s.status!=="available").map(s=>s.id+": "+s.summary)]};
}

export async function verifyOddsOriginals(root:string, snapshot:Snapshot) {
  for (const signal of snapshot.signals) {
    if (!signal.eventOdds) continue;
    await replayEventOdds(root,snapshot,signal);
  }
}

export async function replayEventOdds(root:string,snapshot:Snapshot,signal:Signal) {
    const info=signal.eventOdds;
    if (!info) throw Error("Missing event probability");
    validateEventOdds(signal,snapshot);
    if (Date.parse(snapshot.issuedAt)-Date.parse(signal.source.observedAt!) > signal.staleAfterDays*dayMs ||
        (signal.id===FED_ODDS && lastOddsSession(snapshot.issuedAt)!==signal.source.observedAt))
      throw Error("Event probabilities expired between collection and publication");
    const original = await readResearchReceipt<OddsReceipt>(join(folder(root),signal.source.sha256+".json"));
    const anchor = info.method==="pmp-core-price-v1" ? await anchorFrom(root,info.anchor.source) : undefined;
    if (!original || !isDeepStrictEqual(signal,info.method==="pmp-fed-decision-v1" ?
        fedRow(checkedBody(FED_ODDS,original),original,true) : verifiedOdds(signal.id as OddsId,original,anchor)))
      throw Error("Prediction market observation differs from the private original");
    return info;
}
