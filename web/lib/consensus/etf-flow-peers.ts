import { createHash } from "node:crypto";
import { join } from "node:path";
import { immutableSourceReceipt } from "../publication-storage.ts";
import type { PublicDocument } from "./calendars.ts";
import type { Signal, Snapshot } from "./types.ts";
import { isDeepStrictEqual } from "node:util";
import { flowUpdate, flowWindow, latestFlow, validPair } from "./etf-flow-window.ts";

export const FLOW_FUNDS = ["SPY", "QQQ", "IWM", "DIA", "TLT"] as const;
type Fund = typeof FLOW_FUNDS[number];
type Category = "Stocks" | "Bonds";
type Peer = [ticker: string, direction: number];
type VerifiedRow = { roundTripUsd: number | null; ticker: string; category: Category | null; status: string; flowUsd: number | null; flowPct: number | null; navDate: string | null };
type Amount = { fund: Fund; category: Category; usd: number; percent: number; navDate: string };
type Basket = { asOf: string; sha256: string; peers: Record<Category, Peer[]>; funds: Amount[] };
type Confirmation = { fund: Fund; asOf: string; navDate: string; usd: number; sha256: string };
type Capture<T> = { value: T; at: string };
export type FlowPeers = { category: Category; creations: number; redemptions: number; flat: number; navDate: string;
  url: string; historySha256: string; observedThrough: string; seal: string };

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const canonical = (value: string) => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const hashPattern = /^[0-9a-f]{64}$/;
const categoryFor = (fund: Fund): Category => fund === "TLT" ? "Bonds" : "Stocks";
const historyURL = (fund: Fund) => "https://etfiq.com/data/flows/funds/" + fund.toLowerCase() + ".json";
const issuers: Record<Fund, [issuer: string, series: string | null]> = {
  SPY: ["State Street", null], QQQ: ["Invesco", "S000101292"], IWM: ["iShares", "S000004344"],
  DIA: ["State Street", null], TLT: ["iShares", "S000004360"],
};
const dailyKeys = new Set(["d", "flow", "navDate", "src", "house", "status", "held", "spans", "spansSessions",
  "spanDays", "why", "heartbeat", "split"]);
const directory = (root: string, sha: string) => join(root, ".consensus/private-etfiq-flow-peers/v1", sha);
function checkedPath(root: string, sha: string) {
  if (!hashPattern.test(sha)) throw Error("Invalid ETFIQ aggregate hash");
  return directory(root, sha);
}
function ensureDocument(doc: PublicDocument, cutoff: string) {
  if (!canonical(doc.retrievedAt) || doc.retrievedAt > cutoff || hash(doc.text) !== doc.sha256)
    throw Error("Unverified ETFIQ response clock or bytes");
}

/** Keep only permitted computed flows, signs, categories and observation identities. */
function project(asOf: string, sha256: string, rows: VerifiedRow[]): Basket {
  const peers: Record<Category, Peer[]> = { Stocks: [], Bonds: [] };
  const funds: Amount[] = [];
  for (const row of rows) {
    if (row.status !== "ok" || !row.category || row.flowUsd === null) continue;
    peers[row.category].push([row.ticker, Math.sign(row.flowUsd)]);
    const fund = FLOW_FUNDS.find(symbol => symbol === row.ticker);
    if (fund && row.category === categoryFor(fund) && row.navDate && row.flowPct !== null)
      funds.push({ fund, category: row.category, usd: row.flowUsd, percent: row.flowPct, navDate: row.navDate });
  }
  for (const peersOfCategory of Object.values(peers)) peersOfCategory.sort(([a], [b]) => a.localeCompare(b, "en"));
  return { asOf, sha256, peers, funds };
}

function matchHistory(doc: PublicDocument, asOf: string, row: Amount, license: string, vintage = asOf) {
  if (Buffer.byteLength(doc.text) > 700_000) throw Error("Oversized ETFIQ fund history");
  const body = JSON.parse(doc.text);
  const [issuer, series] = issuers[row.fund];
  if (body?.schemaVersion !== 3 || body.ticker !== row.fund || body.category !== row.category ||
    body.issuer !== issuer || body.seriesId !== series || body.coverage !== "daily" ||
    body.asOf !== vintage || body.cite?.publisher !== "ETFIQ" || body.cite.class !== "ETFIQ-computed" ||
    body.cite.license !== license || body.cite.as_of !== vintage || body.cite.methodology !== "https://etfiq.com/methodology/flows" ||
    body.cite.page !== "https://etfiq.com/funds/" + row.fund.toLowerCase() ||
    !Array.isArray(body.daily) || body.daily.length > 5000)
    throw Error("ETFIQ fund history has a different identity, licence or vintage");
  const matches = body.daily.filter((day: { d?: unknown } | null) => day?.d === asOf);
  const day = matches[0];
  if (matches.length !== 1 || day.flow !== row.usd || day.navDate !== row.navDate || day.house !== issuer ||
    body.daily.filter((item: {navDate?: unknown} | null) => item?.navDate === row.navDate).length !== 1 ||
    !["history", "capture"].includes(day.src) || Object.keys(day).some(key => !dailyKeys.has(key)) ||
    ["held", "spans", "spansSessions"].some(key => key in day && day[key] !== false) ||
    (day.spanDays !== undefined && day.spanDays !== 1) ||
    (day.why != null && day.why !== "") || (day.status !== undefined && day.status !== "ok"))
    throw Error("ETFIQ fund history disagrees with its single-session aggregate");
  if ("split" in day && (!Number.isFinite(day.split) || day.split <= 0 || day.split === 1))
    throw Error("Invalid ETFIQ split annotation");
  if ("heartbeat" in day && !(Array.isArray(body.heartbeats) && body.heartbeats.some((leg: { in?: string; out?: string } | null) =>
    leg?.in && leg.out && canonical(leg.in + "T00:00:00.000Z") && canonical(leg.out + "T00:00:00.000Z") &&
    leg.in < leg.out && (leg.in === asOf || leg.out === asOf))))
    throw Error("No matching ETFIQ round-trip dates");
  return { fund: row.fund, asOf, navDate: day.navDate as string, usd: day.flow as number, sha256: doc.sha256 };
}

async function save<T>(path: string, name: string, value: T, at: string, now: string) {
  return immutableSourceReceipt<Capture<T>>(path, name, async () => ({ value, at }), saved => {
    if (!canonical(saved.at) || saved.at > now || JSON.stringify(saved.value) !== JSON.stringify(value))
      throw Error("ETFIQ source receipt differs from the verified response");
  });
}

function evidence(basket: Capture<Basket>, history: Capture<Confirmation>, amount: Amount): FlowPeers {
  const fund = amount.fund;
  const confirmations = history.value;
  if (confirmations.fund !== fund || confirmations.asOf !== basket.value.asOf || confirmations.usd !== amount.usd ||
      confirmations.navDate !== amount.navDate || amount.category !== categoryFor(fund)) throw Error("Inconsistent flow receipts");
  let creations = 0, redemptions = 0, flat = 0, self = 0;
  for (const [ticker, sign] of basket.value.peers[amount.category]) {
    if (ticker === fund) {
      if (sign !== Math.sign(amount.usd)) throw Error("Own ETFIQ flow sign differs");
      self++;
    } else if (sign === 1) creations++;
    else if (sign === -1) redemptions++;
    else if (sign === 0) flat++;
    else throw Error("Invalid peer flow sign");
  }
  if (self !== 1 || creations + redemptions + flat === 0) throw Error("No verified ETFIQ comparison group");
  return { category: amount.category, creations, redemptions, flat, navDate: amount.navDate, url: historyURL(fund),
    historySha256: confirmations.sha256, observedThrough: basket.at > history.at ? basket.at : history.at,
    seal: hash(JSON.stringify([basket, history])) };
}

/** A basket can roll before an issuer releases its next count. Verify the
 * exact count required for this opening against a fresh issuer history.
 * Its original observation, comparison seal and timestamps never move. */
export async function confirmMissingCounts(root: string, aggregate: PublicDocument, asOf: string, rows: VerifiedRow[],
  read: (url: string) => Promise<PublicDocument>, license: string, now: () => string, prior: Snapshot) {
  const verified = new Map<Fund, Signal>();
  const span = flowWindow(aggregate.retrievedAt);
  if (!span || span.update !== asOf || prior.issuedAt >= aggregate.retrievedAt ||
    flowWindow(prior.issuedAt)?.target !== span.target) return verified;
  ensureDocument(aggregate, now());
  const path = checkedPath(root, aggregate.sha256);
  for (const fund of FLOW_FUNDS) {
    // A held, revised or multi-session row is never a missing listing.
    if (rows.some(r => r.ticker === fund)) continue;
    const first = prior.signals.find(s => s.id === "etfiq-flow-" + fund);
    const peers = first?.etfFlowPeers;
    if (!first || !peers || first.etfFlowUpdate || first.failureKind || first.collectionNote ||
      first.status !== "available" || first.source.observedAt !== span.count || peers.navDate !== span.nav ||
      first.source.retrievedAt < span.closed || first.source.retrievedAt > prior.cutoff ||
      peers.observedThrough < span.closed || first.source.sha256 === aggregate.sha256) continue;
    try {
      const { candidate } = await replayFlowPeers(root, first, fund, prior.cutoff);
      const history = await read(historyURL(fund));
      ensureDocument(history, now());
      if (history.retrievedAt < aggregate.retrievedAt) continue;
      const value = matchHistory(history, span.count, {fund, category: categoryFor(fund),
        navDate: span.nav, usd:first.series[0].value, percent:candidate}, license);
      // Reject an inconsistent response advertising a later day inside
      // an earlier vintage. Never erase a newer or non-comparable count.
      if (JSON.parse(history.text).daily.some((d: {d?:string}) => !d?.d || !canonical(d.d + "T00:00:00.000Z") || d.d > span.count)) continue;
      const proof:MissingProof={fund,target:span.target,prior:peers.seal,aggregate:aggregate.sha256,
        receivedAt:aggregate.retrievedAt,basket:hash(JSON.stringify(project(asOf,aggregate.sha256,rows))),
        checkedAt:history.retrievedAt,value,absent:FLOW_FUNDS.filter(f=>!rows.some(r=>r.ticker===f))};
      await save(path,confirmedName(fund,aggregate.retrievedAt),{proof,seal:hash(JSON.stringify(proof))},
        history.retrievedAt,now());
      verified.set(fund, first);
    } catch {
      console.warn("ETFIQ could not confirm the previous count for", fund);
    }
  }
  return verified;
}

export async function captureFlowPeers(root: string, doc: PublicDocument, asOf: string, rows: VerifiedRow[],
  read: (url: string) => Promise<PublicDocument>, license: string, now: () => string) {
  ensureDocument(doc, now());
  const path = checkedPath(root, doc.sha256), projection = project(asOf, doc.sha256, rows);
  const basket = await save(path, "aggregate.json", projection, doc.retrievedAt, now());
  const results = await Promise.allSettled(projection.funds.map(async row => {
    const history = await read(historyURL(row.fund));
    ensureDocument(history, now());
    const matched = matchHistory(history, asOf, row, license);
    const saved = await save(path, row.fund + "-" + history.sha256 + ".json", matched, history.retrievedAt, now());
    // Recheck the preceding count against this newer history, including the
    // issuer and NAV identity. A revision disables pairing only. Do not
    // change the file or first receipt used by the single-session study.
    const span = flowWindow(history.retrievedAt);
    if (span && asOf === span.update && row.navDate === span.count) {
      const day = JSON.parse(history.text).daily.find((d: {d?:string} | null) => d?.d === span.count);
      if (day && Number.isSafeInteger(day.flow) && day.navDate === span.nav) {
        try {
          const earlier = matchHistory(history, span.count, { ...row, usd:day.flow, navDate:span.nav }, license, asOf);
          const roundTrip = rows.find(r=>r.ticker===row.fund)!.roundTripUsd;
          await save(path, pairFile(row.fund, history.sha256), {earlier, roundTrip}, history.retrievedAt, now());
        } catch { console.warn("ETFIQ preceding count not verified for", row.fund); }
      }
    }
    return [row.fund, evidence(basket, saved, row)] as const;
  }));
  const verified = new Map<Fund, FlowPeers>();
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") verified.set(...result.value);
    else console.warn("ETFIQ peer comparison unavailable for", projection.funds[index].fund, String(result.reason));
  }
  return verified;
}

export function validateFlowPeers(signal: Signal, cutoff: string) {
  const p = signal.etfFlowPeers;
  if (p === undefined) return;
  const fund = FLOW_FUNDS.find(ticker => signal.id === "etfiq-flow-" + ticker);
  if (!p || !fund || signal.status !== "available" || !signal.source.observedAt || !signal.source.sha256 ||
    Object.keys(p).sort().join() !== "category,creations,flat,historySha256,navDate,observedThrough,redemptions,seal,url" ||
    p.category !== categoryFor(fund) || p.url !== historyURL(fund) || !hashPattern.test(p.historySha256) || !hashPattern.test(p.seal) ||
    !canonical(p.observedThrough) || p.observedThrough > cutoff || p.observedThrough.slice(0,10) < signal.source.observedAt ||
    typeof p.navDate !== "string" || !canonical(p.navDate + "T00:00:00.000Z") || p.navDate > signal.source.observedAt ||
    ![p.creations, p.redemptions, p.flat].every(n => Number.isSafeInteger(n) && n >= 0) ||
    p.creations + p.redemptions + p.flat < 1 || p.creations + p.redemptions + p.flat >= 20_000 ||
    !signal.metrics.some(m => m.label === "Flow / previous net assets" && m.unit === "%"))
    throw Error("Invalid saved ETFIQ peer comparison");
}

/** Replay both privately sealed projections and match the as-issued public commitment. */
export async function replayFlowPeers(root: string, signal: Signal, fund: Fund, cutoff: string) {
  validateFlowPeers(signal, cutoff);
  const p = signal.etfFlowPeers;
  if (!p || signal.id !== "etfiq-flow-" + fund || !signal.source.sha256) throw Error("Missing as-issued ETFIQ comparison");
  const { readResearchReceipt } = await import("./research-price-capture.ts");
  const path = checkedPath(root, signal.source.sha256);
  const [basket, history] = await Promise.all([
    readResearchReceipt<Capture<Basket>>(join(path, "aggregate.json")),
    readResearchReceipt<Capture<Confirmation>>(join(path, fund + "-" + p.historySha256 + ".json")),
  ]);
  const row = basket?.value.funds.find(amount => amount.fund === fund);
  if (!basket || !history || !row || !canonical(basket.at) || !canonical(history.at) ||
    basket.value.sha256 !== signal.source.sha256 || basket.value.asOf !== signal.source.observedAt ||
    row.usd !== signal.series[0]?.value || row.percent !== signal.metrics.find(m => m.label === "Flow / previous net assets")?.value ||
    JSON.stringify(evidence(basket, history, row)) !== JSON.stringify(p))
    throw Error("ETFIQ private receipts differ from the issued comparison");
  return { candidate: row.percent, control: (p.creations - p.redemptions) / (p.creations + p.redemptions + p.flat) };
}

const pairFile = (fund:Fund, sha:string) => fund + "-" + sha + "-prior.json";

async function replayPair(root: string, first: Signal, next: Signal, cutoff: string) {
  const fund = FLOW_FUNDS.find(f => first.id === "etfiq-flow-" + f);
  if (!fund || !next.etfFlowPeers || !next.source.sha256) throw Error("Unrecognized ETFIQ pair");
  await Promise.all([replayFlowPeers(root,first,fund,cutoff), replayFlowPeers(root,next,fund,cutoff)]);
  const {readResearchReceipt} = await import("./research-price-capture.ts");
  const sha = next.etfFlowPeers.historySha256;
  const packet = await readResearchReceipt<Capture<{earlier:Confirmation;roundTrip:number}>>(
    join(checkedPath(root,next.source.sha256),pairFile(fund,sha)));
  if (!packet || !canonical(packet.at) || packet.at > cutoff || packet.at > next.etfFlowPeers.observedThrough ||
      packet.value.roundTrip !== next.metrics[1].value ||
      !isDeepStrictEqual(packet.value.earlier, {fund,asOf:first.source.observedAt,navDate:first.etfFlowPeers?.navDate,
        usd:first.series[0].value,sha256:sha}))
    throw Error("The newer ETFIQ history did not confirm the published count");
}

function original(signal: Signal) {
  const first = {...signal};
  delete first.etfFlowUpdate;
  return first;
}

/** Keep both observations only inside the same pre-open window. The
 * published two-session row, not a reconstructed price or clock, is used.
 * Unavailable or revised evidence leaves the newer fund reading alone. */
export async function withFlowUpdates(root:string, snapshot:Snapshot, previous?:Snapshot|null):Promise<Snapshot> {
  const window = flowWindow(snapshot.issuedAt);
  const same = window && previous && flowWindow(previous.issuedAt)?.target === window.target;
  const signals = await Promise.all(snapshot.signals.map(async row => {
    if (!row.id.startsWith("etfiq-flow-")) return row;
    const next = latestFlow(row);
    const prior = same && previous.signals.find(s=>s.id === row.id);
    if (!prior) return next;
    const first = original(prior);
    if (!validPair(first,next,window,snapshot.cutoff)) return next;
    try {
      await replayPair(root,first,next,snapshot.cutoff);
      return {...first,etfFlowUpdate:flowUpdate(next)};
    } catch {
      console.warn("ETFIQ preserved the newer count only for", row.instruments[0]);
      return next;
    }
  }));
  return {...snapshot,signals};
}

// A missing ticker is different from a held or multi-session row. Bind the
// private recheck to this precise aggregate visit. A second visit returning
// identical basket bytes must still obtain a fresh issuer confirmation.
type MissingProof={
  fund:Fund;target:string;prior:string;aggregate:string;receivedAt:string;basket:string;
  checkedAt:string;value:Confirmation;absent:Fund[];
};
const confirmedName=(fund:Fund,receivedAt:string)=>
  fund+"-"+hash("etfiq-missing-v1:"+receivedAt)+"-confirmed.json";

function sameBasket(row:Signal,market?:Signal){
  return market?.status==="available" && market.source.sha256 &&
    row.source.observedAt===market.source.observedAt && row.source.sha256===market.source.sha256 &&
    row.source.retrievedAt===market.source.retrievedAt;
}

function mixedFlows(snapshot:Snapshot){
  const market=snapshot.signals.find(s=>s.id==="etfiq-flow-MARKET");
  const rows=snapshot.signals.filter(s=>!s.etfFlowUpdate && s.status==="available" &&
    FLOW_FUNDS.some(f=>s.id==="etfiq-flow-"+f) && !s.collectionNote && !s.failureKind &&
    !sameBasket(s,market));
  return {market,rows};
}
export function needsFlowReview(snapshot:Snapshot){
  return snapshot.signals.some(s=>s.etfFlowUpdate!==undefined)||mixedFlows(snapshot).rows.length>0;
}

async function replayMissing(root:string,snapshot:Snapshot,previous?:Snapshot|null){
  const {market,rows}=mixedFlows(snapshot);
  if(!rows.length)return;
  if(!market || !previous || !market.source.sha256 || market.status!=="available" ||
     market.collectionNote || market.failureKind || !canonical(market.source.retrievedAt) ||
     market.source.retrievedAt>snapshot.cutoff)throw Error("ETFIQ missing count requires the newer basket and base issue");
  const received=market.source.retrievedAt, span=flowWindow(received);
  const unchanged=isDeepStrictEqual(market,previous.signals.find(s=>s.id===market.id));
  if(!span || market.source.observedAt!==span.update || (!unchanged &&
     (previous.issuedAt>=received || flowWindow(snapshot.issuedAt)?.target!==span.target ||
      flowWindow(previous.issuedAt)?.target!==span.target)))
    throw Error("ETFIQ missing count is outside the original opening window");
  const {readResearchReceipt}=await import("./research-price-capture.ts");
  const path=checkedPath(root,market.source.sha256);
  const basket=await readResearchReceipt<Capture<Basket>>(join(path,"aggregate.json"));
  if(!basket || !canonical(basket.at) || basket.at>received || basket.value.sha256!==market.source.sha256 ||
     basket.value.asOf!==span.update)throw Error("ETFIQ missing count has no matching aggregate");
  for(const row of rows){
    const prior=previous.signals.find(s=>s.id===row.id);
    const fund=FLOW_FUNDS.find(f=>row.id==="etfiq-flow-"+f)!;
    const peer=row.etfFlowPeers;
    if(!prior || !isDeepStrictEqual(prior,row) || !peer || row.source.observedAt!==span.count ||
       peer.navDate!==span.nav || row.source.sha256===market.source.sha256 ||
       row.source.retrievedAt<span.closed || row.source.retrievedAt>previous.cutoff ||
       peer.observedThrough<span.closed || peer.observedThrough>previous.cutoff ||
       basket.value.funds.some(item=>item.fund===fund) ||
       Object.values(basket.value.peers).some(list=>list.some(([ticker])=>ticker===fund)))
      throw Error("ETFIQ missing count no longer matches the original fund");
    await replayFlowPeers(root,prior,fund,previous.cutoff);
    const confirmation=await readResearchReceipt<Capture<{proof:MissingProof;seal:string}>>(
      join(path,confirmedName(fund,received)));
    const proof=confirmation?.value.proof;
    if(!confirmation || !proof || !canonical(confirmation.at) || confirmation.at<received ||
       confirmation.at>snapshot.cutoff || (unchanged && confirmation.at>previous.cutoff) ||
       confirmation.value.seal!==hash(JSON.stringify(proof)) || proof.checkedAt!==confirmation.at ||
       proof.fund!==fund || proof.target!==span.target || proof.prior!==peer.seal ||
       proof.aggregate!==market.source.sha256 || proof.receivedAt!==received ||
       proof.basket!==hash(JSON.stringify(basket.value)) || !proof.absent.includes(fund) ||
       !hashPattern.test(proof.value.sha256) || !isDeepStrictEqual(proof.value,
        {fund,asOf:span.count,navDate:span.nav,usd:prior.series[0].value,sha256:proof.value.sha256}))
      throw Error("ETFIQ original confirmation is missing, late or changed");
  }
}

/** Invoked on the reviewed draft, then under the publication lock. */
export async function verifyFlowUpdates(root:string,snapshot:Snapshot,previous?:Snapshot|null) {
  if(!needsFlowReview(snapshot))return;
  await replayMissing(root,snapshot,previous);
  const market=snapshot.signals.find(s=>s.id==="etfiq-flow-MARKET");
  const window = flowWindow(snapshot.issuedAt);
  for (const row of snapshot.signals) {
    if (row.etfFlowUpdate === undefined) continue;
    const prior = previous?.signals.find(s=>s.id===row.id);
    const first = original(row), next = latestFlow(row);
    if (!window || !prior || !previous || flowWindow(previous.issuedAt)?.target !== window.target ||
        !isDeepStrictEqual(original(prior),first) || !sameBasket(next,market) || !validPair(first,next,window,snapshot.cutoff))
      throw Error("ETFIQ pair no longer matches the base issue or the intended open");
    await replayPair(root,first,next,snapshot.cutoff);
  }
}
