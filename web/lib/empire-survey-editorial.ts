import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gzipSync, gunzipSync } from "node:zlib";
import type { EditorialEvidence, EditorialSource } from "../scripts/collect-editorial-evidence.ts";
import { newYorkDate, newYorkTimestamp } from "./consensus/time.ts";
import { publicBytes, type Fetcher } from "./consensus/public-source.ts";
import { publicDate } from "./public-normalization.ts";
import { immutableSourceReceipt } from "./publication-storage.ts";

export const EMPIRE_ID = "NYFED_EMPIRE_STATE";
const host = "https://www.newyorkfed.org";
const overview = host + "/survey/empire/empiresurvey_overview";
const base = "/medialibrary/media/survey/empire/";
const csv = host + base + "data/esms_seasonallyadjusted_diffusion.csv";
const pdf = (month: string) => host + base + "empire" + month.slice(0,4) + "/" +
  month.replace("-","_") + "_empire-state-manufacturing-survey.pdf";
const title = (month: string) => "Empire State Manufacturing Survey · " + month +
  ". © " + month.slice(0,4) + " Federal Reserve Bank of New York. Content from the New York Fed subject to the Terms of Use at newyorkfed.org.";
const monthNames = "January February March April May June July August September October November December".split(" ");
const fields = ["General Business Conditions","New Orders","Shipments","Unfilled Orders","Delivery Time",
  "Inventories","Prices Paid","Prices Received","Number of Employees","Average Employee Workweek","Supply Availability"];
const columns = "surveyDate,GACDISA,NOCDISA,SHCDISA,UOCDISA,DTCDISA,IVCDISA,PPCDISA,PRCDISA,NECDISA,AWCDISA,ASCDISA,GAFDISA,NOFDISA,SHFDISA,UOFDISA,DTFDISA,IVFDISA,PPFDISA,PRFDISA,NEFDISA,AWFDISA,CEFDISA,ASFDISA";
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const iso = (value: string) => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const mismatch = (part: string) => new Error("Empire State survey could not verify " + part);
const archive = (root: string) => join(root, ".editorial", "empire-state");
const day = (month: string, n: string) => month + "-" + n.padStart(2,"0");
const one = (s: string, re: RegExp, label: string) => {
  const matches = [...s.matchAll(re)];
  if (matches.length !== 1) throw mismatch(label);
  return matches[0];
};
type Dates = { start: string; end: string; released: string };
type Proof = Dates & { sha256: string };
type Receipt = { url: string; retrievedAt: string; gzip: string };

export function empireURL(value: string) {
  const m = /\/(\d{4})_(0[1-9]|1[0-2])_empire-state-manufacturing-survey\.pdf$/.exec(value);
  return value === overview || value === csv || Boolean(m && value === pdf(m[1]+"-"+m[2]));
}

function checkDates(d: Dates, receipt: string) {
  const dates = [d.start, d.end, d.released];
  const month = d.released.slice(0,7);
  const earliest = newYorkTimestamp(d.released.replaceAll("-","") + "T083000");
  // The site says "at or shortly after". Never backdate availability to that time.
  if (!iso(receipt) || dates.some(x => !x || publicDate(x) !== x || !x.startsWith(month+"-")) ||
      d.start > d.end || d.end > d.released || !earliest || earliest > receipt ||
      Date.parse(newYorkDate(receipt))-Date.parse(d.released) > 7*86_400_000) throw mismatch("release or field dates");
}

function fieldDates(text: string, month: string) {
  const [,a,b,c,d] = one(text, /Survey responses were collected between (\w+) (\d{1,2}) and (\w+) (\d{1,2})\./gi,"response dates");
  if (a !== monthNames[+month.slice(5)-1] || c !== a) throw mismatch("survey month");
  return { start: day(month,b), end: day(month,d) };
}

/** The current tab links the issue. Its archive tab gives the actual release day.
 * The month-end in the data file is a period identifier, never a collection date. */
export function empireDates(html: string) {
  const cleaned = html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi," ");
  const current = one(cleaned, /id="tabs-1">([\s\S]*?)<div id="tabs-2">/g,"active tab")[1];
  const [,link,y,m] = one(current, /href="([^"]*\/(\d{4})_(\d\d)_empire-state-manufacturing-survey\.pdf)">Download the full report/g,"active issue");
  const month = y+"-"+m;
  if (host+link !== pdf(month) || !cleaned.includes('href="'+csv.slice(host.length)+'"')) throw mismatch("official links");
  const archiveTab = cleaned.split('id="tabs-2">')[1].split('id="tabs-3">')[0];
  const matches = [...archiveTab.matchAll(/<div>\s*(\d\d?)\s+<a href="([^"]+)">\s*report\b/gi)].filter(r=>r[2]===link);
  if (matches.length !== 1) throw mismatch("release calendar");
  return { ...fieldDates(current.replace(/<[^>]+>/g," ").replace(/\s+/g," "),month), released:day(month,matches[0][1]) };
}

/** Only pages 2 and 3 measure the current month. The following pages repeat
 * the names for a different horizon. Compare both months in index points. */
export function empireRows(layout: string, table: string, dates: Dates) {
  const month = dates.released.slice(0,7);
  const pages = layout.split("\f").map(page=>page.replace(/\s+/g," ").trim());
  const [year,m] = month.split("-").map(Number);
  const label = monthNames[m-1];
  const window = fieldDates(pages[0],month);
  if (window.start !== dates.start || window.end !== dates.end || pages.length < 4) throw mismatch("printed sample window");
  const lines = table.trim().split(/\r?\n/);
  const headers = lines.shift();
  const periods = [new Date(Date.UTC(year,m-1,0)),new Date(Date.UTC(year,m,0))].map(d=>d.toISOString().slice(0,10));
  const rows = lines.slice(-2).map(line=>line.split(","));
  if (headers !== columns || rows.length !== 2 || rows.some((row,i) => row[0] !== periods[i] ||
      row.length !== columns.split(",").length || lines.filter(l=>l.startsWith(periods[i]+",")).length !== 1 ||
      row.slice(1,12).some(n=>!/^-?\d{1,3}\.\d$/.test(n) || Math.abs(Number(n)) > 100))) throw mismatch("current data columns");
  return fields.map((field, i) => {
    const page = i<6 ? 1 : 2, text = pages[page];
    if (!text.startsWith("Empire State Manufacturing Survey Current Indicators"+(page===2?", continued":"")+" Change from Preceding Month ") ||
        !text.endsWith("Federal Reserve Bank of New York "+label+" "+year+" "+(page+1))) throw mismatch("current pages");
    const section = field+" Percent Reporting ";
    if (text.split(section).length!==2) throw mismatch(field);
    const values = text.split(section)[1].split(" Percent Reporting ")[0];
    const [previous,current] = rows.map((row,j)=>{
      const name = monthNames[(m+j+10)%12].slice(0,3);
      const [,index] = one(values,new RegExp("\\b"+name+"\\s+\\d+\\.\\d\\s+\\d+\\.\\d\\s+(-?\\d+\\.\\d)\\b","g"),field);
      if (Number(index)!==Number(row[i+1])) throw mismatch(field+" in "+periods[j]);
      return Number(index);
    });
    return { field, previous, current, change:Math.round((current-previous)*10)/10 };
  });
}

function sourceOf(d: Proof, retrievedAt: string): EditorialSource {
  checkDates(d,retrievedAt);
  if (!/^[0-9a-f]{64}$/.test(d.sha256)) throw mismatch("receipt hash");
  const month = d.released.slice(0,7);
  return {id:EMPIRE_ID,kind:"empire_state",status:"ok",title:title(month),url:pdf(month),
    retrievalUrl:overview,retrievedAt,observationDates:[d.end],
    data:{ start:d.start, end:d.end, released:d.released, sha256:d.sha256, series:csv }};
}

export function validateEmpireSource(source: EditorialSource) {
  if (source.kind!=="empire_state" && source.id!==EMPIRE_ID &&
      ![source.url,source.retrievalUrl].some(url=>new URL(url).hostname === "www.newyorkfed.org")) return;
  if (!source.data || !isDeepStrictEqual(source,sourceOf(source.data as Proof,source.retrievedAt))) throw mismatch("attribution or evidence");
}

function unpack(r: Receipt, expected: string) {
  if (r.url !== expected || !iso(r.retrievedAt)) throw mismatch("original receipt");
  return gunzipSync(Buffer.from(r.gzip,"base64"), {maxOutputLength:2_000_000});
}

function replay(receipts: Receipt[]) {
  if (!Array.isArray(receipts) || receipts.length!==3) throw mismatch("three originals");
  const [page,issue,data] = receipts;
  const dates = empireDates(unpack(page,overview).toString("utf8"));
  checkDates(dates,page.retrievedAt);
  const report = unpack(issue,pdf(dates.released.slice(0,7)));
  const table = unpack(data,csv);
  if (page.retrievedAt>issue.retrievedAt || issue.retrievedAt>data.retrievedAt ||
      Date.parse(data.retrievedAt)-Date.parse(page.retrievedAt)>60_000 || report.subarray(0,5).toString()!=="%PDF-") throw mismatch("capture sequence");
  const layout = execFileSync("pdftotext",["-layout","-","-"],{input:report,encoding:"utf8",timeout:10_000,maxBuffer:500_000,stdio:["pipe","pipe","pipe"]});
  const rows = empireRows(layout,table.toString("utf8"),dates);
  const source = sourceOf({...dates,sha256:digest(JSON.stringify(receipts))},data.retrievedAt);
  return {source,rows};
}

export async function verifyEmpireSurvey(root: string, evidence: EditorialEvidence) {
  const surveys = evidence.sources.filter(s=>s.kind==="empire_state" || s.id===EMPIRE_ID ||
    [s.url,s.retrievalUrl].some(u=>new URL(u).hostname==="www.newyorkfed.org"));
  if (!surveys.length) return null;
  const source = surveys[0];
  validateEmpireSource(source);
  const receipt = (source.data as Proof).sha256;
  const bytes = await readFile(join(archive(root),receipt+".json"));
  if (bytes.length>9_000_000) throw mismatch("receipt size");
  const result = replay(JSON.parse(bytes.toString("utf8")));
  if (surveys.length!==1 || evidence.collectedAt < source.retrievedAt || !isDeepStrictEqual(result.source,source)) throw mismatch("saved originals");
  checkDates(source.data as Proof,evidence.collectedAt);
  return result.rows;
}

export async function collectEmpireSurvey(root: string, fetcher: Fetcher = fetch) {
  const budget = AbortSignal.timeout(25_000);
  async function get(url: string,accept: string): Promise<Receipt> {
    const r = await publicBytes(url,(u,init)=>fetcher(u,{...init,signal:budget}),2_000_000,accept);
    return { url, retrievedAt:r.retrievedAt, gzip:gzipSync(r.bytes).toString("base64") };
  }
  const page = await get(overview,"text/html");
  const dates = empireDates(unpack(page,overview).toString("utf8"));
  if (Date.parse(newYorkDate(page.retrievedAt))-Date.parse(dates.released)>7*86_400_000) return null;
  checkDates(dates,page.retrievedAt);
  const issue = await get(pdf(dates.released.slice(0,7)),"application/pdf");
  const receipts = [page,issue,await get(csv,"text/csv")];
  const result = replay(receipts);
  const id = (result.source.data as Proof).sha256;
  await immutableSourceReceipt(archive(root),id+".json",async()=>receipts,stored=>{
    if (!isDeepStrictEqual(receipts,stored)) throw mismatch("saved content");
  });
  return result;
}

export function includeEmpireSurvey(evidence: EditorialEvidence, result: Awaited<ReturnType<typeof collectEmpireSurvey>>) {
  if (!result || evidence.sources.length>=30 || evidence.limitations.length>=20) return evidence;
  const {source} = result;
  validateEmpireSource(source);
  if (evidence.sources.some(s=>s.kind===source.kind || s.id===source.id)) throw mismatch("unique source");
  const collectedAt = evidence.collectedAt>source.retrievedAt ? evidence.collectedAt : source.retrievedAt;
  checkDates(source.data as Proof,collectedAt);
  return {...evidence,collectedAt,sources:[...evidence.sources,source],limitations:[...evidence.limitations,
    "The Empire State Manufacturing Survey covers New York manufacturers. Its diffusion indexes measure breadth, not national growth rates. The observation date is the last response day."]};
}
