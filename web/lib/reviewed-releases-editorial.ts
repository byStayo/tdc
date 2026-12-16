import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { EditorialEvidence, EditorialSource } from "../scripts/collect-editorial-evidence.ts";
import { laborPeriodEnd, loadReviewedOriginal } from "./consensus/review-sources.ts";
import { validateReview, type ReviewedSource, type ReviewPacket } from "./consensus/reviewed.ts";
import { newYorkDate } from "./consensus/time.ts";

const day = 86_400_000;
const iso = (s: string) => typeof s === "string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
const sourceId = (id: string) => id.toLowerCase().replaceAll("_","-");
type Queue = {asOf: string; releases: {status: string; source: ReviewedSource}[]};

export function isRelease(source: Pick<EditorialSource,"id"|"kind">) {
  return source.kind === "sec_results" || source.id.startsWith("RELEASE_");
}

/** An 8-K exhibit is an event on the filing date, not a new issuer history.
 * A monthly labor release describes the period in the archived heading.
 * Only attribution and the receipt hash enter the public report. */
export function releaseCitation(source: ReviewedSource, bytes: Buffer): EditorialSource {
  const { id, name, url, retrievedAt, publishedAt, sha256 } = source;
  const company = id.startsWith("release-sec-");
  const observed = company ? newYorkDate(publishedAt) : laborPeriodEnd(id.split("-")[1],bytes);
  const entry: EditorialSource = {
    id: id.replaceAll("-","_").toUpperCase(), kind: company ? "sec_results" : "bls",
    title: name, url, retrievalUrl: url, retrievedAt, observationDates: [observed], status: "ok",
    data: { publishedAt, sha256, ...(company ? { filingDate:observed } : { periodEnd:observed }) },
  };
  validateReleaseCitation(entry);
  return entry;
}

export function validateReleaseCitation(entry: EditorialSource) {
  if (!isRelease(entry)) return;
  const {id, kind, title, url, data, observationDates: dates} = entry;
  const {publishedAt,sha256,periodEnd} = (data ?? {}) as Record<string,string>;
  const sec = /^RELEASE_SEC_(\d{4}_\d\d_\d\d)_(\d{1,10})_(\d{10}_\d{2}_\d{6})$/.exec(id);
  const labor = /^RELEASE_(CPI|PPI|EMPSIT|JOLTS)_(\d{4})_(\d\d)_(\d\d)$/.exec(id);
  if (!iso(publishedAt) || !iso(entry.retrievedAt) || publishedAt > entry.retrievedAt ||
      !/^[a-f0-9]{64}$/.test(sha256) || entry.status !== "ok" || entry.retrievalUrl !== url ||
      !Array.isArray(dates) || dates.length !== 1 || entry.error !== undefined)
    throw Error("Invalid reviewed release citation");
  const date = newYorkDate(publishedAt);
  if (sec) {
    const prefix = `https://www.sec.gov/Archives/edgar/data/${sec[2]}/${sec[3].replaceAll("_","")}/`;
    if (kind !== "sec_results" || !/^SEC EDGAR · [A-Z0-9.-]+ results, Form 8-K accepted$/.test(title) ||
        !url.startsWith(prefix) || /-index\.html?$/i.test(url) || !/^[\w.-]+\.html?$/i.test(url.slice(prefix.length)) ||
        sec[1].replaceAll("_","-") !== date || dates[0] !== date ||
        !isDeepStrictEqual(data,{publishedAt,sha256,filingDate:date}))
      throw Error("Invalid EDGAR results attribution or filing date");
  } else if (!labor || kind !== "bls" || !title.startsWith("Bureau of Labor Statistics · ") ||
      date !== labor.slice(2).join("-") ||
      url !== `https://www.bls.gov/news.release/archives/${labor[1].toLowerCase()}_${labor[3]}${labor[4]}${labor[2]}.htm` ||
      !isDeepStrictEqual(data,{publishedAt,sha256,periodEnd}) || dates[0] !== periodEnd ||
      !/^\d{4}-\d\d-\d\d$/.test(periodEnd) || periodEnd >= date ||
      new Date(Date.parse(periodEnd)+day).getUTCDate() !== 1) throw Error("Invalid BLS release attribution or reference month");
}

async function replay(root: string, ids: string[], collectedAt: string, at: number) {
  const [packet,queue]: [ReviewPacket,Queue] = await Promise.all([
    readFile(join(root,"lib/consensus/reviewed-developments.json"),"utf8").then(JSON.parse),
    readFile(join(root,".editorial/release-review/latest.json"),"utf8").then(JSON.parse),
  ]);
  if (packet.reviewedAt > collectedAt) throw Error("The reviewed packet postdates this evidence cutoff. Use a later preparation.");
  validateReview(packet,collectedAt);
  if (!iso(queue.asOf) || Date.parse(queue.asOf) > at || at - Date.parse(queue.asOf) > day ||
      Date.parse(collectedAt) > at || !Array.isArray(queue.releases)) throw Error("Refresh the primary release queue");
  const entries: EditorialSource[] = [];
  for (const id of ids) {
    const matches = queue.releases.filter(row => row.source.id === id);
    const source = packet.sources.find(s => s.id === id);
    if (!source || !packet.developments.some(d => d.sourceIds.includes(id)) ||
        matches.length !== 1 || matches[0].status !== "reviewed" || !isDeepStrictEqual(matches[0].source,source) ||
        source.retrievedAt > collectedAt || at - Date.parse(source.publishedAt) > 7 * day)
      throw Error("Select a current, reviewed release collected before the manifest cutoff");
    // Replays the original bytes, release clock and, for companies, every
    // completed SEC index in the amendment window as of actual publication.
    const original = await loadReviewedOriginal(root,source);
    entries.push(releaseCitation(original.source,original.bytes));
  }
  return entries;
}

export async function attachReviewedReleases(root: string, evidence: EditorialEvidence, ids: string[], at = Date.now()) {
  if (!ids.length || new Set(ids).size !== ids.length || evidence.sources.length + ids.length > 30 ||
      evidence.sources.some(s => isRelease(s) || ids.includes(sourceId(s.id)))) throw Error("Invalid release selection or full manifest");
  const additions = await replay(root,ids,evidence.collectedAt,at);
  if (additions.some(a => evidence.sources.some(s => s.url === a.url))) throw Error("Duplicate release URL");
  return { ...evidence, sources:[...evidence.sources,...additions] };
}

export async function verifyReleaseCitations(root: string, evidence: EditorialEvidence, at = Date.now()) {
  const attached = evidence.sources.filter(isRelease);
  if (!attached.length) return;
  const expected = await replay(root,attached.map(s => sourceId(s.id)),evidence.collectedAt,at);
  if (!isDeepStrictEqual(attached,expected)) throw Error("Editorial releases differ from reviewed originals");
}
