import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { disclosureCountSignal, disclosureFunds, disclosureWindow, nightlyIndexAfter, type DisclosureFund } from "./fund-current-reports.ts";
import { iwmIndexUrl } from "./iwm-earnings-point.ts";
import { rangeInstant } from "./regular-session-range.ts";
import { countReports, filingUrl } from "./sec-filing-counts.ts";

export const disclosureMethod = "disclosed-equity-8k-v1";
export const digest = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
export type Cohort = {
  version: string; bundle: string; proof: string; lookupDate: string; verifiedAt: string; sources: number;
  funds: {fund: DisclosureFund; date: string; companies: number[]; weightBps: number; receipt: string}[];
};
export type IndexFile = {
  url: string; sha256: string; modifiedAt: string; receivedAt: string; original: string;
};
export type IndexDay = {day: string; master: IndexFile; index: IndexFile};
export type ReportListing = {day: string; cik: number; company: string; accession: string};
export type CheckedDay = {day: string; proof: string; releasedAt: string; issuers: Set<number>; reports?: ReportListing[]};

export function indexFile(url: string, bytes: Buffer, modifiedAt: string, receivedAt: string): IndexFile {
  return {url, modifiedAt, receivedAt, sha256: digest(bytes), original: gzipSync(bytes).toString("base64")};
}

function unpack(item: IndexFile, path: string, day: string, at: string, limit: number) {
  if (item.modifiedAt < nightlyIndexAfter(day)) throw Error("Missing nightly SEC release or wrong index delivery");
  return unpackReceipt(item,path,at,limit);
}

export function unpackReceipt(item:IndexFile,path:string,at:string,limit:number){
  if (item.url !== path || !rangeInstant(item.receivedAt) || !rangeInstant(at) || item.receivedAt > at ||
      !rangeInstant(item.modifiedAt) || item.modifiedAt > item.receivedAt)
    throw Error("Invalid SEC delivery clock or URL");
  const buf = Buffer.from(item.original, "base64");
  const bytes = gunzipSync(buf, {maxOutputLength: limit});
  if (!bytes.length || digest(bytes) !== item.sha256 || buf.toString("base64") !== item.original)
    throw Error("SEC index integrity failure");
  return bytes;
}

// Compare every original same-day 8-K across both full-day formats. EDGAR
// can later add unrelated forms to index.json. Validate every row first.
// Only after the two 8-K sets match do we join the resulting issuers to our
// holdings. Cofilers may share accession numbers. Keep the filing path,
// including the reporting CIK, in the key until both sets have matched.
export function checkedDay(item: IndexDay, day: string, at: string): CheckedDay {
  if (item.day !== day || !rangeInstant(at)) throw Error("Wrong SEC index day");
  const master = unpack(item.master, filingUrl(day), day, at, 4_000_000);
  const json = unpack(item.index, iwmIndexUrl(day), day, at, 12_000_000);
  countReports(day, master); // Validates the date in the EDGAR header and every row.
  const rows: {cik:string; companyName:string; formType:string; dateFiled:string; fileName:string}[] =
    JSON.parse(json.toString("utf8"));
  if (!Array.isArray(rows) || !rows.length || rows.length > 80_000) throw Error("Incomplete SEC index");
  const target = day.replaceAll("-", "");
  const left = new Set<string>(), right = new Set<string>();
  const issuers = new Set<number>();
  function add(set: Set<string>, cik: string, form: string, date: string, path: string) {
    if (typeof cik !== "string" || !/^[1-9]\d{0,9}$/.test(cik) || typeof form !== "string" || !form ||
        typeof date !== "string" || !/^\d{8}$/.test(date) || date > target || typeof path !== "string" ||
        !path.startsWith("edgar/data/" + cik + "/") || !/^edgar\/data\/\d+\/\d{10}-\d\d-\d{6}\.txt$/.test(path))
      throw Error("Invalid EDGAR issuer, form, date or filename");
    if (date !== target || form !== "8-K") return;
    set.add(path);
    if (set === right) issuers.add(Number(cik));
  }
  const lines = master.toString("latin1").split(/(?:^|\n)CIK\|Company Name\|Form Type\|Date Filed\|File Name\r?\n-{10,}\r?\n/)[1];
  for (const line of lines.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const fields = line.split("|");
    add(left, fields[0], fields.at(-3)!, fields.at(-2)!, fields.at(-1)!);
  }
  for (const row of rows) {
    if (!row || typeof row.companyName !== "string") throw Error("Missing SEC issuer");
    add(right, row.cik, row.formType, row.dateFiled, row.fileName);
  }
  if (!left.size || left.size !== right.size || [...left].some(key => !right.has(key)))
    throw Error("Missing or conflicting SEC 8-K index on " + day);
  const releasedAt = [item.index.modifiedAt, item.master.modifiedAt].sort()[1];
  const proof = digest(JSON.stringify([day, ...[item.master,item.index].map(d => [d.url,d.sha256,d.modifiedAt,d.receivedAt])]));
  const reports = rows.filter(r => r.formType === "8-K" && r.dateFiled === target)
    .map(r => ({day, cik:Number(r.cik), company:r.companyName, accession:r.fileName.split("/").at(-1)!.slice(0,-4)}));
  return {day, proof, releasedAt, issuers, reports};
}

export function buildDisclosureCounts(cohort: Cohort, days: CheckedDay[], verifiedAt: string) {
  const window = disclosureWindow(verifiedAt);
  if (!window || cohort.version !== disclosureMethod || !rangeInstant(cohort.verifiedAt) || cohort.verifiedAt > verifiedAt ||
      !/^[a-f0-9]{64}$/.test(cohort.proof) || !/^[a-f0-9]{64}$/.test(cohort.bundle) ||
      !cohort.funds.length || new Set(cohort.funds.map(f => f.fund)).size !== cohort.funds.length ||
      days.length !== 10 || days.some((d,i) => d.day !== window.days[i] || !rangeInstant(d.releasedAt) ||
        d.releasedAt < nightlyIndexAfter(d.day) || d.releasedAt > verifiedAt || !/^[a-f0-9]{64}$/.test(d.proof)))
    throw Error("Missing or inconsistent disclosure evidence");
  const proof = digest(JSON.stringify([cohort, days.map(d => d.proof), verifiedAt]));
  const signals = cohort.funds.flatMap(f => {
    if (!disclosureFunds.includes(f.fund) || f.companies.length > 30 ||
        f.companies.some((c,i) => !Number.isSafeInteger(c) || c <= (f.companies[i-1] ?? 0)))
      throw Error("Ambiguous company disclosure roster");
    if (f.companies.length < 20) return [];
    const count = (start: number) => f.companies.filter(c => days.slice(start,start+5).some(d => d.issuers.has(c))).length;
    const older = count(0), recent = count(5);
    if (!older && !recent) return [];
    return [disclosureCountSignal({fund: f.fund, holdings: f.date, eligible: f.companies.length,
      weightBps: f.weightBps, older, recent, releasedAt: days.map(d => d.releasedAt).sort()[9], verifiedAt, proof})];
  });
  return {proof, signals};
}
