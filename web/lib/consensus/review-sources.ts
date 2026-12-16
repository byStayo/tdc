import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { durableDirectory, durableJSON } from "../publication-storage.ts";
import { publicBytes, type Fetcher } from "./public-source.ts";
import { readResearchReceipt } from "./research-price-capture.ts";
import { sourceFailureKind } from "./source-failure.ts";
import { newYorkDate, newYorkTimestamp } from "./time.ts";
import { collectCompanyReleases, replayResultsSource, resultsIndexReader } from "./sec-results-review.ts";
import type { ReviewedSource } from "./reviewed.ts";

const federalReserve = "https://www.federalreserve.gov";
const labor = "https://www.bls.gov";
const week = 7 * 86_400_000;
const archive = ".editorial/release-review";
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const iso = (s: string) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
const dateFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year:"numeric" });
const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" });
const now = () => new Date().toISOString();
const bls = {
  cpi: ["Consumer Price Index", /CONSUMER PRICE INDEX [-–]/i],
  ppi: ["Producer Price Index", /PRODUCER PRICE INDEX(?:ES)?(?: FOR FINAL DEMAND)? [-–]/i],
  prod2: ["Productivity and Costs", /PRODUCTIVITY AND COSTS (First|Second|Third|Fourth) Quarter/i],
  empsit: ["Employment Situation", /THE EMPLOYMENT SITUATION [-–]/i],
  jolts: ["Job Openings and Labor Turnover Survey", /JOB OPENINGS AND LABOR TURNOVER [-–]/i],
} as const;
type Code = keyof typeof bls;
type Candidate = { kind: Code | "fed"; day: string; url: string; scheduled?: string };
type Document = Awaited<ReturnType<typeof publicBytes>>;
type Saved = { schema: 1; candidate: Candidate; source: ReviewedSource; base64: string };
type Item = { status: "needs_review" | "reviewed" | "source_changed"; source: ReviewedSource; original: string };
const normalized = (s: string) => s.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, " ")
  .replace(/<[^>]+>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/&(?:n|m)dash;|&#(?:8211|8212);/gi,"-")
  .replace(/[–—]/g,"-").replace(/\s+/g, " ").trim();
/** Monthly series sometimes lag a month. Read the reference month in the
 * archived heading, independently of the release and collection clocks. */
export function laborPeriodEnd(kind: string, bytes: Buffer): string {
  if (!["cpi","ppi","empsit","jolts"].includes(kind)) throw Error("Unsupported monthly labor release");
  const text = normalized(bytes.toString("utf8"));
  const heading = bls[kind as Code][1].source;
  const matches = [...text.matchAll(new RegExp(heading + " ([a-z]+) (\\d{4})\\b", "gi"))];
  const month = "JANUARY FEBRUARY MARCH APRIL MAY JUNE JULY AUGUST SEPTEMBER OCTOBER NOVEMBER DECEMBER"
    .split(" ").indexOf(matches[0]?.[1]?.toUpperCase());
  if (matches.length !== 1 || month === -1) throw Error("Unclear labor observation month");
  return new Date(Date.UTC(Number(matches[0][2]),month+1,0)).toISOString().slice(0,10);
}

const formatDay = (day: string) => dateFormat.format(Date.parse(day));
const compact = (day: string) => day.replaceAll("-","");
const blsURL = (kind: Code, day: string) => labor + "/news.release/archives/" + kind + "_" +
  day.slice(5,7) + day.slice(8,10) + day.slice(0,4) + ".htm";
const fedURL = (day: string) => federalReserve + "/newsevents/pressreleases/monetary" + compact(day) + "a.htm";
const within = (when: string, asOf: string) => iso(when) && when <= asOf && Date.parse(asOf) - Date.parse(when) <= week;

export function laborCandidates(html: string, month: string, asOf: string): Candidate[] {
  const releases = new Map<string, Candidate>();
  let recognized = 0;
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = Array.from(row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), cell => normalized(cell[1]));
    if (cells.length !== 3) continue;
    const kind = (Object.keys(bls) as Code[]).find(key => cells[2].startsWith(bls[key][0] + " "));
    if (!kind) continue;
    const date = /^(\w+), (\w+) (\d{1,2}), (\d{4})$/.exec(cells[0]);
    const time = /^(\d{1,2}):(\d{2}) AM$/.exec(cells[1]);
    if (!date || !time || +time[1] > 11 || +time[1] < 1) continue;
    const day = month + "-" + date[3].padStart(2,"0");
    const at = newYorkTimestamp(compact(day) + "T" + time[1].padStart(2,"0") + time[2] + "00");
    if (!at || weekday.format(Date.parse(day)) !== date[1] || formatDay(day) !== date[2] + " " + Number(date[3]) + ", " + date[4])
      throw Error("Inconsistent BLS release date");
    recognized++;
    if (!within(at, asOf)) continue;
    const url = blsURL(kind, day);
    if (releases.has(url)) throw Error("Ambiguous BLS release");
    releases.set(url, { kind, day, url, scheduled: at });
  }
  if (!recognized) throw Error("No recognizable BLS calendar entries");
  return [...releases.values()];
}

export function monetaryCandidates(html: string, asOf: string): Candidate[] {
  const dates = new Set<string>();
  for (const match of html.matchAll(/href=["']\/newsevents\/pressreleases\/monetary(\d{4})(\d\d)(\d\d)a\.htm["']/gi))
    dates.add(match[1] + "-" + match[2] + "-" + match[3]);
  if (!dates.size) throw Error("No published statements in the Fed calendar");
  const from = newYorkDate(new Date(Date.parse(asOf) - week).toISOString());
  return [...dates].filter(day => day >= from && day <= newYorkDate(asOf))
    .map(day => ({ kind:"fed", day, url:fedURL(day) }));
}

/** The archive document itself must identify the release and its public clock.
 * A scheduled time never substitutes for an embargo or statement timestamp. */
export function verifyDevelopmentSource(c: Candidate, doc: Document): ReviewedSource {
  const { day, kind } = c;
  if (!iso(doc.retrievedAt) || sha(doc.bytes) !== doc.sha256 || doc.bytes.length > 2_000_000 ||
    !/^\d{4}-\d\d-\d\d$/.test(day) || !newYorkTimestamp(compact(day) + "T000000")) throw Error("Invalid release receipt");
  const text = normalized(doc.bytes.toString("utf8")).replace(/\b0(\d), (\d{4})\b/g,"$1, $2");
  let publishedAt: string | null, name: string;
  if (kind === "fed") {
    const match = /(\w+ \d{1,2}, \d{4}) Federal Reserve issues FOMC statement For release at (\d{1,2}):(\d\d) p\.m\. (EST|EDT)\b/i.exec(text);
    if (c.url !== fedURL(day) || !match || match[1] !== formatDay(day) || +match[2] > 12 || +match[2] < 1 ||
        !/target range for the federal funds rate/i.test(text)) throw Error("Unconfirmed FOMC statement");
    const hour = +match[2] % 12 + 12;
    publishedAt = newYorkTimestamp(compact(day) + "T" + hour + match[3] + "00");
    if (!publishedAt || new Date(publishedAt).getUTCHours() !== (hour + (match[4] === "EST" ? 5 : 4)) % 24)
      throw Error("FOMC release time zone changed");
    name = "Federal Reserve · FOMC statement";
  } else {
    const release = /embargoed until (?:USDL[- ]\d{2}-\d{4} )?(\d{1,2}):(\d\d) a\.m\. \(ET\) (\w+), (\w+ \d{1,2}, \d{4})/i.exec(text);
    if (!Object.hasOwn(bls,kind) || c.url !== blsURL(kind,day) || !release ||
        release[3] !== weekday.format(Date.parse(day)) || release[4] !== formatDay(day) ||
        !bls[kind][1].test(text.slice(release.index, release.index+1200)))
      throw Error("Unconfirmed BLS release");
    publishedAt = newYorkTimestamp(compact(day) + "T" + release[1].padStart(2,"0") + release[2] + "00");
    if (publishedAt !== c.scheduled) throw Error("BLS calendar and release differ");
    name = "Bureau of Labor Statistics · " + bls[kind][0];
  }
  if (!publishedAt || !within(publishedAt,doc.retrievedAt)) throw Error("Release is outside the review window");
  return { id:"release-" + kind + "-" + day, name, url:c.url, publishedAt, retrievedAt:doc.retrievedAt, sha256:doc.sha256 };
}

const relative = (source: ReviewedSource) => join(archive, source.id + "-" + source.sha256 + ".json");
const details = (s: ReviewedSource) => [s.id, s.url, s.name, s.publishedAt, s.retrievedAt, s.sha256].join("\n");

export async function loadReviewedOriginal(root: string, source: ReviewedSource) {
  if (source.id.startsWith("release-sec-")) return replayResultsSource(root, source);
  if (!/^release-(?:fed|prod2|cpi|ppi|empsit|jolts)-\d{4}-\d\d-\d\d$/.test(source.id) ||
    !/^[a-f0-9]{64}$/.test(source.sha256)) throw Error("Unexpected development identity");
  const stored = await readResearchReceipt<Saved>(join(root,relative(source)));
  if (!stored || stored.schema !== 1 || typeof stored.base64 !== "string") throw Error("No private release original");
  const doc = { bytes:Buffer.from(stored.base64,"base64"), sha256:source.sha256, retrievedAt:stored.source.retrievedAt };
  const replay = verifyDevelopmentSource(stored.candidate, doc);
  if (details(replay) !== details(stored.source) || details(replay) !== details(source) ||
      doc.bytes.toString("base64") !== stored.base64 || replay.retrievedAt > now())
    throw Error("Reviewed release provenance changed");
  return { source: replay, bytes: doc.bytes };
}

export async function replayDevelopmentSource(root: string, source: ReviewedSource) {
  return (await loadReviewedOriginal(root, source)).source;
}

export async function checkReviewSources(root: string, sources: ReviewedSource[], through = now()) {
  const required = sources.filter(s => s.id.startsWith("release-"));
  const index = resultsIndexReader(root);
  await Promise.all(required.map(s => s.id.startsWith("release-sec-")
    ? replayResultsSource(root, s, through, index) : replayDevelopmentSource(root,s)));
  return required.length;
}

/** Private intake for the subscription review. The reader never writes a public
 * signal, forecast, review packet or article. A failed publisher is isolated. */
export async function prepareReviewSources(root: string, fetcher: Fetcher = fetch, includeCompanies = true) {
  const asOf = now();
  const packet: {sources: ReviewedSource[]} = JSON.parse(await readFile(join(root,"lib/consensus/reviewed-developments.json"),"utf8"));
  const from = newYorkDate(new Date(Date.parse(asOf) - week).toISOString());
  const months = new Set([from.slice(0,7),newYorkDate(asOf).slice(0,7)]);
  const issues: { url: string; reason: string }[] = [], releases: Item[] = [];
  const candidates: Candidate[] = [];
  const deadline = AbortSignal.timeout(40_000);
  const read = (url: string) => publicBytes(url, async (input, init) => fetcher(input, {
    ...init, signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
  }));
  for (const month of months) {
    const url = labor + "/schedule/" + month.slice(0,4) + "/" + month.slice(5) + "_sched_list.htm";
    try { candidates.push(...laborCandidates((await read(url)).bytes.toString("utf8"),month,asOf)); }
    catch (error) { issues.push({ url, reason:sourceFailureKind(error) }); }
  }
  const calendar = federalReserve + "/monetarypolicy/fomccalendars.htm";
  try { candidates.push(...monetaryCandidates((await read(calendar)).bytes.toString("utf8"),asOf)); }
  catch (error) { issues.push({ url:calendar, reason:sourceFailureKind(error) }); }
  if (candidates.length > 10) throw Error("Unexpected number of government releases");
  await durableDirectory(join(root,archive),0o700);
  for (const c of candidates) {
    try {
      const doc = await read(c.url);
      const fetched = verifyDevelopmentSource(c,doc);
      if (fetched.publishedAt > asOf) throw Error("The study cutoff predates this release");
      const previous = packet.sources.find(s => s.url === fetched.url);
      // The Fed changes script attributes and protected contact links on each
      // load. Keep the verified original only for byte-identical visible text.
      // A changed number or release clock must return to editorial review.
      if (previous?.id === fetched.id && previous.publishedAt === fetched.publishedAt) {
        const { source, bytes } = await loadReviewedOriginal(root,previous);
        if (source.sha256 === fetched.sha256 || (c.kind === "fed" &&
          normalized(bytes.toString("utf8")) === normalized(doc.bytes.toString("utf8")))) {
          releases.push({source, original:relative(source), status:"reviewed"});
          continue;
        }
      }
      const original = relative(fetched), path = join(root,original);
      const saved = await readResearchReceipt<Saved>(path);
      if (!saved) await durableJSON(path,{ schema:1, candidate:c, source:fetched, base64:doc.bytes.toString("base64") },true);
      const source = await replayDevelopmentSource(root,{...fetched, retrievedAt:saved?.source.retrievedAt ?? fetched.retrievedAt});
      releases.push({ source, original, status:previous ? "source_changed" : "needs_review" });
    } catch (error) { issues.push({url:c.url,reason:sourceFailureKind(error)}); }
  }
  let companies: Awaited<ReturnType<typeof collectCompanyReleases>>["companies"] | undefined;
  if (includeCompanies) {
    try {
      const entries = await collectCompanyReleases(root, asOf, packet.sources, fetcher);
      releases.push(...entries.releases);
      issues.push(...entries.issues);
      companies = entries.companies;
    } catch (error) {
      issues.push({ url:"https://www.sec.gov/Archives/edgar/daily-index/", reason:sourceFailureKind(error) });
    }
  }
  releases.sort((a,b) => b.source.publishedAt.localeCompare(a.source.publishedAt));
  const result = { asOf, releases, issues, ...(companies ? { companies } : {}) };
  await durableJSON(join(root,archive,"latest.json"),result);
  return result;
}
