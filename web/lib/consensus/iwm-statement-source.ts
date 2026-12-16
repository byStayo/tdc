/** IWM's filing-day screen is distinct from the much less frequent joint
 * Item 2.02 + statutory-quarter event. It never reads that screen's decision. */
import { isDeepStrictEqual } from "node:util";
import { iwmEarningsWindow, iwmIndexUrl, iwmIssuerLimit } from "./iwm-earnings-point.ts";
import { matchIwmClass, portfolio, shortlist } from "./iwm-earnings-source.ts";
import { iwmStatementId, iwmStatementSignal } from "./iwm-statement-point.ts";
import { minimumFilers } from "./listed-income-point.ts";
import { likePeriods, matchSubmission } from "./listed-income-source.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { accession, digest, earningsArchive, iso, netIncome, parsed, submissions,
  type Document, type Read, type Source, type Window } from "./sec-earnings-archive.ts";
import { newYorkDate } from "./time.ts";
import type { Signal, Snapshot } from "./types.ts";

// Only pre-existing share class identifiers, never a post-event match by name.
function ownership(issuer: Document, window: Window) {
  const r = parsed(issuer).filings.recent;
  const ids: {form:string; acc:string; accepted:string; primary:string}[] = [];
  for (let i = 0; i < r.form.length; i++) {
    const form = r.form[i], filed = r.filingDate[i];
    if (form !== "SCHEDULE 13G" && form !== "SCHEDULE 13G/A") continue;
    if (!iso(filed)) throw Error("Invalid filing date in ownership history");
    if (filed >= window.prior.session || Date.parse(window.prior.session) - Date.parse(filed) > 365 * 86_400_000) continue;
    const acc = r.accessionNumber[i], accepted = r.acceptanceDateTime[i], primary = r.primaryDocument[i];
    if (!accession.test(acc) || !rangeInstant(accepted) || newYorkDate(accepted) > filed ||
        accepted >= window.prior.openAt || accepted > issuer.receivedAt)
      throw Error("Inconsistent ownership acceptance identity");
    ids.push({form, acc, accepted, primary});
  }
  ids.sort((a,b) => b.accepted.localeCompare(a.accepted));
  const id = ids[0];
  return id && ids[1]?.accepted !== id.accepted && /^(?:xslSCHEDULE_13G_X\d+\/)?primary_doc\.xml$/.test(id.primary)
    ? id : null;
}

async function derive(read: Read, w: Window, root?: string) {
  const date = w.prior.session, index = await read(iwmIndexUrl(date),12_000_000);
  const indexAt = index.modifiedAt;
  if (!rangeInstant(indexAt) || indexAt < w.indexAfter || indexAt > index.receivedAt)
    throw Error("IWM statements require the completed SEC index");
  const {members,holdingsDate} = await portfolio(read,w,root);
  const all = shortlist(parsed(index),date,members,"statements");
  const candidates = all.slice(0,iwmIssuerLimit);
  const seen = new Set<string>();
  let higher = 0, lower = 0, unchanged = 0, weight = 0, quarterly = 0, annual = 0;
  const excluded = {issuer:0,listing:0,timing:0,period:0,repeat:0,identity:0,comparison:0};
  for (const c of candidates) {
    const f = {cik:c.cik, form:c.form, acc:c.reportId};
    const issuer = await read(submissions(c.cik),2_000_000);
    const pair = matchSubmission(issuer,f,w,indexAt);
    if (typeof pair === "string") { excluded[pair]++; continue; }
    const id = ownership(issuer,w);
    const holding = id && await matchIwmClass(c,read,id,id.primary === "xslSCHEDULE_13G_X02/primary_doc.xml");
    if (!holding) { excluded.identity++; continue; }
    const identity = /^[A-Z0-9]{20}$/.test(holding.lei) ? holding.lei : holding.cusip;
    if (seen.has(identity)) throw Error("Duplicate IWM statutory issuer");
    seen.add(identity);
    const concept = await read(netIncome(c.cik),1_500_000);
    if (concept.receivedAt < issuer.receivedAt) throw Error("Inconsistent delivery order for IWM income");
    const sign = likePeriods(concept,f,date,pair.end);
    if (sign === null) { excluded.comparison++; continue; }
    if (c.form === "10-K") annual++; else quarterly++;
    if (sign > 0) higher++; else if (sign < 0) lower++; else unchanged++;
    weight += holding.weight;
  }
  return {date,holdingsDate,indexAt,holdings:members.length,screened:candidates.length,candidates:all.length,
    higher,lower,unchanged,quarterly,annual,weight:Number(weight.toFixed(6)),excluded};
}

function output(source: Source, stats: Awaited<ReturnType<typeof derive>>) {
  const receivedAt = source.documents.map(d => d.receivedAt).sort().at(-1)!;
  const verified = stats.quarterly + stats.annual;
  if (Object.values(stats.excluded).reduce((n,v) => n+v,verified) !== stats.screened)
    throw Error("IWM statutory screen counts differ");
  const signals = verified >= minimumFilers ? [iwmStatementSignal({...stats,receivedAt},digest(JSON.stringify(source)))] : [];
  return {
    signals,
    summary: {status: signals.length ? "verified" : "too-few-comparable-filings", prior:source.prior, target:source.target,
      holdingsDate:stats.holdingsDate, identifiedHoldings:stats.holdings, candidates:stats.candidates,
      screened:stats.screened, verified, quarterly:stats.quarterly, annual:stats.annual, excluded:stats.excluded,
      receivedAt, documents:source.documents.length},
  };
}
const archive = earningsArchive({area:"private-iwm-statutory-income",method:"iwm-statutory-income-v2",
  version:"v2",min:5,max:5+4*iwmIssuerLimit,derive,output});
export const prepareIwmStatements = archive.prepare;

export async function loadIwmStatements(root: string, cutoff: string): Promise<Signal[]> {
  const w = iwmEarningsWindow(cutoff);
  return w ? (await archive.replay(root,w,cutoff))?.signals ?? [] : [];
}

export async function iwmStatementStatus(root: string, snapshot: Snapshot, asOf: string) {
  const w = iwmEarningsWindow(asOf);
  if (!w) return null;
  try {
    const saved = await archive.replay(root,w,asOf);
    if (!saved) return null;
    const included = saved.signals.length === 1 && snapshot.cutoff >= saved.summary.receivedAt &&
      isDeepStrictEqual(snapshot.signals.filter(s => s.id === iwmStatementId),saved.signals);
    return {state:"checked" as const, included, summary:saved.summary};
  } catch { return {state:"review" as const}; }
}

export async function verifyIwmStatements(root: string, signals: Signal[], cutoff: string) {
  const rows = signals.filter(s => s.id === iwmStatementId);
  if (rows.length && (rows.length !== 1 || !isDeepStrictEqual(rows,await loadIwmStatements(root,cutoff))))
    throw Error("IWM statutory income differs from the original holdings and SEC statements");
}
